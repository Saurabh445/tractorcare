import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { localDate, pad, slotWindow } from '../../common/business-time.js';
import { fmt, lineAmounts, totalsOf, type DecimalInput, type LineAmounts } from '../../common/money.js';
import { SequenceService } from '../../common/sequence.service.js';
import { BookingStatus, BookingType, QuotationItemType, QuotationKind, RequestKind, type Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { CatalogueService } from '../catalogue/catalogue.service.js';
import { ProfilesService } from '../people/profiles.service.js';
import { SettingsService } from '../platform-settings/settings.service.js';
import { BookingNotifier } from './booking-notifier.service.js';
import { BookingStatusService, actorOf } from './booking-status.service.js';
import { BookingViewService, type Viewer } from './booking-view.service.js';
import { CANCELLABLE } from './booking-state.js';
import { DispatchService } from './dispatch.service.js';
import type { BookingListQueryDto, CreateBookingDto } from './dto/bookings.dto.js';
import { CAN_HAVE_PRICED_SERVICES, REQUEST_KIND_LABEL } from './request-kind.js';

const FINISHED: BookingStatus[] = [BookingStatus.COMPLETED, BookingStatus.CANCELLED];

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly catalogue: CatalogueService,
    private readonly profiles: ProfilesService,
    private readonly settings: SettingsService,
    private readonly sequences: SequenceService,
    private readonly statuses: BookingStatusService,
    private readonly dispatch: DispatchService,
    private readonly views: BookingViewService,
    private readonly notifier: BookingNotifier,
  ) {}

  /**
   * A customer raises a request. Two shapes:
   *  - priced services chosen from the catalogue (servicing / repair): in ONE transaction this prices every service
   *    for this exact tractor, pins that price as an already-approved quotation (so the price cannot drift before
   *    the job is done), numbers and creates the booking and writes its first history rows;
   *  - a direct request with no catalogue services (any kind, and the only option for spare parts, lubricants and
   *    other needs): the customer describes what they need, no quotation is created, and the team prices it by hand.
   * Either way the request then waits in the admin's queue, or, only if `dispatch.mode` is "automatic", is offered
   * to nearby mechanics.
   */
  async create(auth: AuthContext, dto: CreateBookingDto, meta: RequestMeta) {
    const customer = await this.profiles.customerOf(auth.userId);
    if ((dto.serviceLat === undefined) !== (dto.serviceLng === undefined)) {
      throw new UnprocessableEntityException({ code: 'LOCATION_INCOMPLETE', message: 'Send both latitude and longitude, or neither.' });
    }

    const kind = dto.requestKind ?? RequestKind.SERVICING;
    const serviceIds = dto.serviceIds ?? [];
    const direct = serviceIds.length === 0;
    const notes = dto.customerNotes?.trim() || undefined;
    if (!direct && !CAN_HAVE_PRICED_SERVICES.includes(kind)) {
      throw new UnprocessableEntityException({ code: 'SERVICES_NOT_FOR_KIND', message: `Priced services can only be booked for servicing or repair, not for "${REQUEST_KIND_LABEL[kind]}". Describe what you need instead.` });
    }
    if (direct && !notes) {
      throw new UnprocessableEntityException({ code: 'DESCRIPTION_REQUIRED', message: 'Tell us what you need, or choose one or more services.' });
    }

    const now = new Date();
    const tractorContext = await this.catalogue.tractorContext(this.prisma, customer.id, dto.tractorId);
    const slot = await this.prisma.timeSlot.findFirst({ where: { id: dto.timeSlotId, isActive: true } });
    if (!slot) throw new UnprocessableEntityException({ code: 'TIME_SLOT_NOT_FOUND', message: 'That time slot is not available.' });
    const offset = await this.settings.getInteger('business.utc_offset_minutes');
    let window: { start: Date; end: Date };
    try {
      window = slotWindow(dto.date, slot.startTime, slot.endTime, offset);
    } catch {
      throw new UnprocessableEntityException({ code: 'INVALID_DATE', message: 'That is not a real calendar date.' });
    }
    if (window.start <= now) {
      throw new UnprocessableEntityException({ code: 'SLOT_IN_PAST', message: 'That time has already started or passed. Choose a later slot.' });
    }

    const chosen = direct ? [] : await this.catalogue.forBooking(this.prisma, serviceIds, tractorContext, now);
    const tractor = await this.prisma.tractor.findUniqueOrThrow({ where: { id: dto.tractorId }, select: { lat: true, lng: true } });
    const lat = dto.serviceLat ?? tractor.lat ?? customer.lat;
    const lng = dto.serviceLng ?? tractor.lng ?? customer.lng;

    // Quote lines: for each service, the service price, plus a labour line when the price has one.
    const lines = chosen.flatMap(({ service, pricing }) => {
      const taxRate = service.taxRate?.rate ?? 0;
      const rows: { itemType: QuotationItemType; serviceId: string; description: string; unitPrice: Prisma.Decimal; taxRatePercent: DecimalInput; amounts: LineAmounts }[] = [
        {
          itemType: QuotationItemType.SERVICE,
          serviceId: service.id,
          description: service.name,
          unitPrice: pricing.basePrice,
          taxRatePercent: taxRate,
          amounts: lineAmounts({ unitPrice: pricing.basePrice, quantity: 1, taxRatePercent: taxRate }),
        },
      ];
      if (pricing.labourCharge.gt(0)) {
        rows.push({
          itemType: QuotationItemType.LABOUR,
          serviceId: service.id,
          description: `${service.name} - labour`,
          unitPrice: pricing.labourCharge,
          taxRatePercent: taxRate,
          amounts: lineAmounts({ unitPrice: pricing.labourCharge, quantity: 1, taxRatePercent: taxRate }),
        });
      }
      return rows;
    });
    const totals = totalsOf(lines.map((l) => l.amounts));
    const contentHash = createHash('sha256')
      .update(JSON.stringify(lines.map((l) => [l.itemType, l.serviceId, l.description, fmt(l.unitPrice), String(l.taxRatePercent), fmt(l.amounts.lineTotal)])))
      .digest('hex');

    const bookingId = await this.prisma.$transaction(async (tx) => {
      // One live booking per tractor per slot: serialise on the tractor so two taps cannot both pass the check.
      await tx.$queryRaw`SELECT id FROM tractors WHERE id = ${dto.tractorId}::uuid FOR UPDATE`;
      const duplicate = await tx.booking.findFirst({
        where: { tractorId: dto.tractorId, scheduledStart: window.start, status: { notIn: FINISHED } },
        select: { bookingNo: true },
      });
      if (duplicate) {
        throw new ConflictException({ code: 'DUPLICATE_BOOKING', message: `This tractor already has booking ${duplicate.bookingNo} for that time.` });
      }

      const year = localDate(now, offset).slice(0, 4);
      const bookingNo = `BK-${year}-${pad(await this.sequences.next(tx, `BOOKING:${year}`))}`;
      const booking = await tx.booking.create({
        data: {
          bookingNo,
          customerId: customer.id,
          tractorId: dto.tractorId,
          type: direct ? BookingType.CUSTOM : BookingType.STANDARD,
          requestKind: kind,
          customerNotes: notes,
          customDescription: direct ? notes : undefined,
          scheduledStart: window.start,
          scheduledEnd: window.end,
          timeSlotId: slot.id,
          serviceAddress: dto.serviceAddress,
          serviceLat: lat,
          serviceLng: lng,
          bookingServices: {
            create: chosen.map(({ service }) => ({ serviceId: service.id, serviceNameSnapshot: service.name })),
          },
        },
      });
      await this.statuses.record(tx, booking.id, null, BookingStatus.REQUESTED, actorOf(auth), 'Booking placed');
      await this.notifier.placed(tx, booking.id); // the admin team must pick a mechanic; the customer is told it arrived

      // The approved quotation. Items go in while it is a DRAFT (the database freezes items once it is sent), then it
      // is sealed with its content hash and marked approved by the customer who is placing the booking. A direct
      // request has none: there is nothing priced yet.
      if (!direct) {
      const quotation = await tx.quotation.create({
        data: { bookingId: booking.id, kind: QuotationKind.STANDARD, threadId: randomUUID(), preparedById: null },
      });
      await tx.quotationItem.createMany({
        data: lines.map((l, i) => ({
          quotationId: quotation.id,
          lineNo: i + 1,
          itemType: l.itemType,
          serviceId: l.serviceId,
          description: l.description,
          quantity: 1,
          unitPrice: l.unitPrice,
          taxRate: l.taxRatePercent,
          taxAmount: l.amounts.taxAmount,
          lineTotal: l.amounts.lineTotal,
          discount: l.amounts.discount,
        })),
      });
      await tx.quotation.update({
        where: { id: quotation.id },
        data: {
          status: 'APPROVED',
          subtotal: totals.subtotal,
          discountTotal: totals.discountTotal,
          taxTotal: totals.taxTotal,
          grandTotal: totals.grandTotal,
          contentHash,
          sentAt: now,
          decidedAt: now,
          decidedById: auth.userId,
        },
      });
      }

      const current = await tx.booking.findUniqueOrThrow({ where: { id: booking.id } });
      await this.dispatch.offer(tx, current, actorOf(auth), now);
      await this.audit.record(tx, {
        actor: auth,
        meta,
        action: 'booking.create',
        entityType: 'booking',
        entityId: booking.id,
        after: { bookingNo, requestKind: kind, services: chosen.map((c) => c.service.name), quotedTotal: direct ? null : fmt(totals.grandTotal) },
      });
      return booking.id;
    });

    return this.views.detail(bookingId, { kind: 'customer', customerId: customer.id });
  }

  async listForCustomer(auth: AuthContext, query: BookingListQueryDto) {
    const customer = await this.profiles.customerOf(auth.userId);
    const where: Prisma.BookingWhereInput = {
      customerId: customer.id,
      ...(query.scope === 'active' ? { status: { notIn: FINISHED } } : query.scope === 'history' ? { status: { in: FINISHED } } : {}),
    };
    return this.views.list(where, { cursor: query.cursor, limit: query.limit ?? 25, viewer: 'customer' });
  }

  async customerViewer(auth: AuthContext): Promise<Viewer> {
    const customer = await this.profiles.customerOf(auth.userId);
    return { kind: 'customer', customerId: customer.id };
  }

  /** Cancels a booking that has not started work. `by` decides who may: a customer only their own. */
  async cancel(bookingId: string, actor: AuthContext, reason: string | undefined, meta: RequestMeta) {
    let viewer: Viewer = { kind: 'admin' };
    if (actor.role === 'CUSTOMER') {
      viewer = await this.customerViewer(actor);
      await this.views.detail(bookingId, viewer); // 404 unless it is theirs
    }
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, bookingId);
      if (!CANCELLABLE.includes(booking.status)) {
        throw new ConflictException({
          code: 'BOOKING_NOT_CANCELLABLE',
          message:
            booking.status === BookingStatus.CANCELLED
              ? 'This booking is already cancelled.'
              : 'Work has already started or finished, so this booking can no longer be cancelled here.',
        });
      }
      if (booking.status === BookingStatus.AWAITING_APPROVAL) {
        // Waiting on an answer is only cancellable before any work: a pending extra-work estimate on a running job is not a way out.
        const job = await tx.jobRecord.findUnique({ where: { bookingId }, select: { startedAt: true } });
        if (job?.startedAt) {
          throw new ConflictException({ code: 'BOOKING_NOT_CANCELLABLE', message: 'Work has already started, so this booking can no longer be cancelled here.' });
        }
      }
      const now = new Date();
      // An estimate still waiting for an answer is retired with the booking, so nobody is left looking at a live quote.
      await tx.quotation.updateMany({ where: { bookingId, status: 'SENT', kind: { in: ['CUSTOM', 'ADDITIONAL_WORK'] } }, data: { status: 'EXPIRED', decidedAt: now, decisionNote: 'The booking was cancelled' } });
      await this.statuses.transition(tx, booking, BookingStatus.CANCELLED, actorOf(actor), {
        reason,
        data: { cancelledBy: actorOf(actor).role, cancelReason: reason, cancelledAt: now },
      });
      // Free the mechanic: withdraw open offers and release an accepted slot, and tell the one who had the job.
      const holder = await tx.bookingAssignment.findFirst({ where: { bookingId, status: 'ACCEPTED' }, select: { mechanic: { select: { userId: true } } } });
      await tx.bookingAssignment.updateMany({ where: { bookingId, status: { in: ['OFFERED', 'ACCEPTED'] } }, data: { status: 'CANCELLED', respondedAt: now } });
      await this.notifier.cancelled(tx, bookingId, {
        by: actor.role === 'CUSTOMER' ? 'CUSTOMER' : 'ADMIN', // only a customer or an admin can cancel
        mechanicUserId: holder?.mechanic.userId,
        reason,
        exceptUserId: actor.userId,
      });
      await this.audit.record(tx, { actor, meta, action: 'booking.cancel', entityType: 'booking', entityId: bookingId, before: { status: booking.status }, after: { status: 'CANCELLED', reason: reason ?? null } });
    });
    return this.views.detail(bookingId, viewer);
  }
}
