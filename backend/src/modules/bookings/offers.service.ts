import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { haversineKm } from '../../common/geo.js';
import { BookingStatus, MechanicApprovalStatus, UserStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { ProfilesService } from '../people/profiles.service.js';
import { BookingNotifier } from './booking-notifier.service.js';
import { BookingStatusService, actorOf } from './booking-status.service.js';
import { BookingViewService } from './booking-view.service.js';
import { DispatchService } from './dispatch.service.js';

const OVERLAP_CONSTRAINT = 'booking_assignments_no_overlapping_accepted';
const ONE_ACCEPTED_INDEX = 'booking_assignments_one_accepted_key';

/** Both of the database's double-booking guards, however the driver chooses to report them. */
function isDoubleBooking(error: unknown): boolean {
  const text = error instanceof Error ? `${error.message} ${JSON.stringify((error as { meta?: unknown }).meta ?? '')}` : String(error);
  return text.includes(OVERLAP_CONSTRAINT) || text.includes(ONE_ACCEPTED_INDEX) || text.includes('23P01');
}

const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

@Injectable()
export class OffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly profiles: ProfilesService,
    private readonly statuses: BookingStatusService,
    private readonly dispatch: DispatchService,
    private readonly views: BookingViewService,
    private readonly notifier: BookingNotifier,
  ) {}

  /** Open offers addressed to this mechanic that have not lapsed. */
  async inbox(auth: AuthContext) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    const now = new Date();
    const offers = await this.prisma.bookingAssignment.findMany({
      where: { mechanicId: mechanic.id, status: 'OFFERED', expiresAt: { gt: now } },
      orderBy: { expiresAt: 'asc' },
      include: {
        booking: {
          include: {
            tractor: { include: { tractorModel: { include: { brand: true } } } },
            timeSlot: { select: { label: true } },
            bookingServices: { select: { serviceNameSnapshot: true } },
            quotations: { where: { status: 'APPROVED', kind: { in: ['STANDARD', 'CUSTOM'] } }, take: 1, select: { grandTotal: true } },
          },
        },
      },
    });
    const home = await this.prisma.mechanicServiceArea.findFirst({ where: { mechanicId: mechanic.id, isActive: true }, orderBy: { createdAt: 'asc' } });
    return offers.map((o) => {
      const b = o.booking;
      const t = b.tractor;
      return {
        id: o.id,
        bookingId: b.id,
        bookingNo: b.bookingNo,
        expiresAt: o.expiresAt.toISOString(),
        scheduledStart: iso(b.scheduledStart),
        scheduledEnd: iso(b.scheduledEnd),
        slotLabel: b.timeSlot?.label ?? null,
        services: b.bookingServices.map((s) => s.serviceNameSnapshot),
        tractorName: `${t.tractorModel?.brand.name ?? t.brandOther ?? 'Tractor'} ${t.tractorModel?.name ?? t.modelOther ?? ''}`.trim(),
        serviceAddress: b.serviceAddress,
        serviceLat: b.serviceLat,
        serviceLng: b.serviceLng,
        distanceKm:
          home && b.serviceLat !== null && b.serviceLng !== null ? Math.round(haversineKm(home.centerLat, home.centerLng, b.serviceLat, b.serviceLng) * 10) / 10 : null,
        jobValue: b.quotations[0] ? b.quotations[0].grandTotal.toFixed(2) : null,
      };
    });
  }

  /**
   * First accept wins. The booking row is locked, so two mechanics accepting at once are served one after the other:
   * the second finds the job already assigned. The database independently refuses a second accepted mechanic on a
   * booking and any overlap with the mechanic's other accepted jobs.
   */
  async accept(auth: AuthContext, assignmentId: string, meta: RequestMeta) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    const first = await this.prisma.bookingAssignment.findFirst({ where: { id: assignmentId, mechanicId: mechanic.id }, select: { bookingId: true } });
    if (!first) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'That offer was not found.' });

    try {
      await this.prisma.$transaction(async (tx) => {
        const booking = await this.statuses.lock(tx, first.bookingId);
        const offer = await tx.bookingAssignment.findUniqueOrThrow({ where: { id: assignmentId } });
        const fresh = await tx.mechanic.findUniqueOrThrow({ where: { id: mechanic.id } });
        if (fresh.approvalStatus !== MechanicApprovalStatus.APPROVED) {
          throw new ConflictException({ code: 'MECHANIC_NOT_APPROVED', message: 'Your profile is not approved, so you cannot take jobs.' });
        }
        if (offer.status !== 'OFFERED' || booking.status !== BookingStatus.SEARCHING) {
          throw new ConflictException({ code: 'OFFER_NO_LONGER_AVAILABLE', message: 'This job was taken by someone else or is no longer open.' });
        }
        const now = new Date();
        if (offer.expiresAt <= now) {
          throw new ConflictException({ code: 'OFFER_EXPIRED', message: 'This offer ran out of time.' });
        }

        await tx.bookingAssignment.update({ where: { id: assignmentId }, data: { status: 'ACCEPTED', respondedAt: now } });
        await tx.bookingAssignment.updateMany({ where: { bookingId: booking.id, status: 'OFFERED', id: { not: assignmentId } }, data: { status: 'CANCELLED', respondedAt: now } });
        await this.statuses.transition(tx, booking, BookingStatus.ASSIGNED, actorOf(auth), {
          reason: `Accepted by ${mechanic.fullName}`,
          data: { currentMechanicId: mechanic.id },
        });
        await tx.jobRecord.create({ data: { bookingId: booking.id, mechanicId: mechanic.id } });
        await this.notifier.assigned(tx, booking.id, auth.userId, false, { notifyMechanic: false }); // they accepted it themselves; the customer learns who is coming
        await this.audit.record(tx, { actor: auth, meta, action: 'booking.accept', entityType: 'booking', entityId: booking.id, after: { mechanicId: mechanic.id } });
      });
    } catch (error) {
      if (isDoubleBooking(error)) {
        throw new ConflictException({ code: 'SCHEDULE_CONFLICT', message: 'You already have a job at that time.' });
      }
      throw error;
    }
    return this.views.detail(first.bookingId, { kind: 'mechanic', mechanicId: mechanic.id });
  }

  async reject(auth: AuthContext, assignmentId: string, reason: string | undefined, meta: RequestMeta) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    const first = await this.prisma.bookingAssignment.findFirst({ where: { id: assignmentId, mechanicId: mechanic.id }, select: { bookingId: true } });
    if (!first) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'That offer was not found.' });

    await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, first.bookingId);
      const changed = await tx.bookingAssignment.updateMany({
        where: { id: assignmentId, status: 'OFFERED' },
        data: { status: 'REJECTED', respondedAt: new Date(), rejectReason: reason },
      });
      if (changed.count === 0) {
        throw new ConflictException({ code: 'OFFER_NO_LONGER_AVAILABLE', message: 'This offer is no longer open.' });
      }
      await this.audit.record(tx, { actor: auth, meta, action: 'booking.reject_offer', entityType: 'booking', entityId: booking.id, after: { mechanicId: mechanic.id, reason: reason ?? null } });
      // Do not wait for the timer: offer the job to the next mechanic straight away.
      if (booking.status === BookingStatus.SEARCHING) await this.dispatch.offer(tx, booking, actorOf(auth));
    });
    return { id: assignmentId, status: 'REJECTED' };
  }

  // ---------------------------------------------------------------------------------------------- admin

  /**
   * Who an admin could put on this booking, with everything needed to choose: whether they are on duty, how far the
   * job is from their service area, their skills, how busy they are, and anything that argues against them.
   *
   * "blocked" is a hard stop the database would refuse anyway (not approved, or already booked at that time).
   * "warnings" are soft: the admin knows things the system does not (the mechanic just phoned in), so they may still
   * assign. Mechanics who are blocked sort last.
   */
  async assignable(bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        bookingNo: true,
        status: true,
        scheduledStart: true,
        scheduledEnd: true,
        serviceLat: true,
        serviceLng: true,
        currentMechanicId: true,
        bookingServices: { select: { service: { select: { categoryId: true, category: { select: { name: true } } } } } },
        tractor: { select: { tractorModel: { select: { brandId: true } } } },
      },
    });
    if (!booking) throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'That booking was not found.' });

    const needed = new Map(booking.bookingServices.map((s) => [s.service.categoryId, s.service.category.name]));
    const brandId = booking.tractor.tractorModel?.brandId ?? null;
    const [mechanics, busyRows, loadRows, declinedRows] = await Promise.all([
      this.prisma.mechanic.findMany({
        where: { deletedAt: null, approvalStatus: MechanicApprovalStatus.APPROVED, user: { status: UserStatus.ACTIVE, deletedAt: null } },
        include: {
          user: { select: { phone: true } },
          mechanicServiceAreas: { where: { isActive: true }, select: { label: true, centerLat: true, centerLng: true, radiusKm: true } },
          mechanicSkills: { select: { serviceCategoryId: true, tractorBrandId: true, serviceCategory: { select: { name: true } }, tractorBrand: { select: { name: true } } } },
        },
        orderBy: { fullName: 'asc' },
      }),
      booking.scheduledStart && booking.scheduledEnd
        ? this.prisma.bookingAssignment.findMany({
            where: { status: 'ACCEPTED', bookingId: { not: bookingId }, windowStart: { lt: booking.scheduledEnd }, windowEnd: { gt: booking.scheduledStart } },
            select: { mechanicId: true, booking: { select: { bookingNo: true } } },
          })
        : Promise.resolve([]),
      this.prisma.booking.groupBy({ by: ['currentMechanicId'], where: { currentMechanicId: { not: null }, status: { in: ['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'INSPECTING', 'IN_PROGRESS', 'AWAITING_APPROVAL', 'COMPLETION_PENDING'] } }, _count: { _all: true } }),
      // Mechanics who already turned this job down (admins only see this list), so it is not handed straight back to them.
      this.prisma.bookingAssignment.findMany({ where: { bookingId, status: 'REJECTED' }, orderBy: { respondedAt: 'desc' }, select: { mechanicId: true, rejectReason: true } }),
    ]);
    const declined = new Map<string, string | null>();
    for (const d of declinedRows) if (!declined.has(d.mechanicId)) declined.set(d.mechanicId, d.rejectReason);
    const clash = new Map(busyRows.map((b) => [b.mechanicId, b.booking.bookingNo]));
    const load = new Map(loadRows.map((l) => [l.currentMechanicId, l._count._all]));
    const hasLocation = booking.serviceLat !== null && booking.serviceLng !== null;

    const rows = mechanics.map((m) => {
      const areas = hasLocation
        ? m.mechanicServiceAreas.map((a) => ({ label: a.label, km: haversineKm(booking.serviceLat!, booking.serviceLng!, a.centerLat, a.centerLng), radiusKm: a.radiusKm }))
        : [];
      const nearest = areas.length > 0 ? areas.reduce((x, y) => (y.km < x.km ? y : x)) : null;
      const distanceKm = nearest ? Math.round(nearest.km * 10) / 10 : null;
      const covers = areas.some((a) => a.km <= a.radiusKm);
      const missing = [...needed].filter(([categoryId]) => !m.mechanicSkills.some((s) => s.serviceCategoryId === categoryId && (s.tractorBrandId === null || s.tractorBrandId === brandId))).map(([, name]) => name);

      const blocked = m.id === booking.currentMechanicId ? 'Already assigned to this booking' : clash.has(m.id) ? `Already booked at that time (${clash.get(m.id)})` : null;
      const warnings: string[] = [];
      if (!m.isAvailable) warnings.push('Marked off duty');
      if (hasLocation && !nearest) warnings.push('Has not set a service area');
      else if (hasLocation && !covers) warnings.push(`Outside their service area (${distanceKm} km away)`);
      if (missing.length > 0) warnings.push(`No skill listed for ${missing.join(', ')}`);
      if (declined.has(m.id)) warnings.push(`Declined this job earlier${declined.get(m.id) ? `: "${declined.get(m.id)}"` : ''}`);

      return {
        id: m.id,
        fullName: m.fullName,
        phone: m.user.phone,
        isAvailable: m.isAvailable,
        location: [m.villageTown, m.district].filter(Boolean).join(', ') || null,
        serviceAreas: m.mechanicServiceAreas.map((a) => ({ label: a.label, radiusKm: a.radiusKm })),
        distanceKm,
        coversJobLocation: hasLocation ? covers : null,
        skills: [...new Set(m.mechanicSkills.map((s) => (s.tractorBrand ? `${s.serviceCategory.name} (${s.tractorBrand.name})` : s.serviceCategory.name)))],
        activeJobs: load.get(m.id) ?? 0,
        jobsCompleted: m.jobsCompleted,
        ratingAvg: m.ratingAvg.toString(),
        blocked,
        warnings,
      };
    });

    rows.sort(
      (a, b) =>
        Number(a.blocked !== null) - Number(b.blocked !== null) ||
        a.warnings.length - b.warnings.length ||
        (a.distanceKm ?? Number.POSITIVE_INFINITY) - (b.distanceKm ?? Number.POSITIVE_INFINITY) ||
        a.fullName.localeCompare(b.fullName),
    );
    return { bookingId, bookingNo: booking.bookingNo, hasLocation, mechanics: rows };
  }

  /**
   * An admin puts a chosen mechanic on a booking, bypassing offers. Works from the new-request queue (REQUESTED,
   * SEARCHING, UNASSIGNED) and also to replace the mechanic of a job that has not started work (ASSIGNED, EN_ROUTE).
   * The new mechanic is notified, and so is the one who was replaced.
   */
  async assign(auth: AuthContext, bookingId: string, mechanicId: string, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, bookingId);
      const mechanic = await tx.mechanic.findFirst({ where: { id: mechanicId, deletedAt: null }, include: { user: { select: { id: true, status: true } } } });
      if (!mechanic) throw new NotFoundException({ code: 'MECHANIC_NOT_FOUND', message: 'That mechanic was not found.' });
      if (mechanic.approvalStatus !== MechanicApprovalStatus.APPROVED || mechanic.user.status !== 'ACTIVE') {
        throw new ConflictException({ code: 'MECHANIC_NOT_APPROVED', message: 'Only an approved, active mechanic can be assigned.' });
      }
      if (!booking.scheduledStart || !booking.scheduledEnd) {
        throw new ConflictException({ code: 'BOOKING_HAS_NO_WINDOW', message: 'This booking has no scheduled time.' });
      }
      const assignable: BookingStatus[] = [BookingStatus.REQUESTED, BookingStatus.SEARCHING, BookingStatus.UNASSIGNED, BookingStatus.ASSIGNED, BookingStatus.EN_ROUTE];
      if (!assignable.includes(booking.status)) {
        throw new ConflictException({ code: 'BOOKING_NOT_ASSIGNABLE', message: 'A mechanic can only be assigned before work on the job has started.' });
      }
      const now = new Date();
      let current: Pick<typeof booking, 'id' | 'status' | 'version'> = booking;
      const previous = await tx.bookingAssignment.findFirst({ where: { bookingId, status: 'ACCEPTED' }, include: { mechanic: { select: { userId: true } } } });
      if (previous?.mechanicId === mechanicId) {
        throw new ConflictException({ code: 'ALREADY_ASSIGNED', message: 'This mechanic already has the job.' });
      }
      if (previous) {
        await tx.bookingAssignment.update({ where: { id: previous.id }, data: { status: 'REASSIGNED', respondedAt: now } });
        current = await this.statuses.transition(tx, current, BookingStatus.SEARCHING, actorOf(auth), { reason: 'Mechanic replaced by an admin', data: { currentMechanicId: null } });
      } else if (current.status === BookingStatus.UNASSIGNED) {
        // UNASSIGNED has no direct edge to ASSIGNED: it re-enters the search first, then the admin's pick wins it.
        current = await this.statuses.transition(tx, current, BookingStatus.SEARCHING, actorOf(auth), { reason: 'An admin is choosing a mechanic' });
      }
      await tx.bookingAssignment.updateMany({ where: { bookingId, status: 'OFFERED' }, data: { status: 'CANCELLED', respondedAt: now } });
      await tx.bookingAssignment.create({
        data: { bookingId, mechanicId, status: 'ACCEPTED', offeredAt: now, expiresAt: now, respondedAt: now, assignedById: auth.userId, windowStart: booking.scheduledStart, windowEnd: booking.scheduledEnd },
      });
      await this.statuses.transition(tx, current, BookingStatus.ASSIGNED, actorOf(auth), { reason: `Assigned to ${mechanic.fullName} by an admin`, data: { currentMechanicId: mechanicId } });
      // The new mechanic starts clean: nothing the previous one did (travelling, confirming with the customer) carries over.
      const job = await tx.jobRecord.findUnique({ where: { bookingId } });
      if (job) await tx.jobRecord.update({ where: { id: job.id }, data: { mechanicId, enRouteAt: null, mechanicConfirmedAt: null, mechanicConfirmNote: null } });
      else await tx.jobRecord.create({ data: { bookingId, mechanicId } });
      await this.audit.record(tx, { actor: auth, meta, action: 'booking.assign', entityType: 'booking', entityId: bookingId, before: { mechanicId: previous?.mechanicId ?? null }, after: { mechanicId } });
      if (previous) await this.notifier.unassigned(tx, bookingId, previous.mechanic.userId);
      await this.notifier.assigned(tx, bookingId, mechanic.user.id, previous !== null);
    }).catch((error: unknown) => {
      if (isDoubleBooking(error)) {
        throw new ConflictException({ code: 'SCHEDULE_CONFLICT', message: 'That mechanic already has a job at that time.' });
      }
      throw error;
    });
    return this.views.detail(bookingId, { kind: 'admin' });
  }

  /** Looks for mechanics again (after expiry, or after profiles/availability changed). Only meaningful in automatic mode. */
  async redispatch(auth: AuthContext, bookingId: string, meta: RequestMeta) {
    if ((await this.dispatch.mode()) === 'manual') {
      throw new ConflictException({
        code: 'AUTOMATION_OFF',
        message: 'Automatic assignment is switched off, so nothing is offered to mechanics on its own. Choose a mechanic and assign them.',
      });
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, bookingId);
      if (booking.status !== BookingStatus.UNASSIGNED && booking.status !== BookingStatus.SEARCHING) {
        throw new ConflictException({ code: 'BOOKING_NOT_SEARCHING', message: 'Only a booking that is looking for a mechanic can be re-dispatched.' });
      }
      // Mechanics who declined or let an earlier offer lapse may have changed their mind: a manual retry includes
      // them again (their old offers stay in the history).
      const outcome = await this.dispatch.offer(tx, booking, actorOf(auth), new Date(), true);
      await this.audit.record(tx, { actor: auth, meta, action: 'booking.redispatch', entityType: 'booking', entityId: bookingId, after: { offered: outcome.offered } });
      return outcome;
    });
    return { ...result, booking: await this.views.detail(bookingId, { kind: 'admin' }) };
  }
}
