import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { fmt, lineAmounts, money, totalsOf, ZERO, type LineAmounts } from '../../common/money.js';
import { BookingStatus, ItemSource, PartsUsageStatus, QuotationItemType, QuotationKind, type Booking, type JobRecord } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { BookingNotifier } from '../bookings/booking-notifier.service.js';
import { BookingStatusService, actorOf } from '../bookings/booking-status.service.js';
import { BookingViewService } from '../bookings/booking-view.service.js';
import { SettingsService } from '../platform-settings/settings.service.js';
import { ProfilesService } from '../people/profiles.service.js';
import type { InspectionDto, SubmitEstimateDto } from './dto/jobs.dto.js';

/** The quotations a mechanic writes during a job (the booking's own priced quotation is a different kind). */
const ESTIMATE_KINDS = [QuotationKind.CUSTOM, QuotationKind.ADDITIONAL_WORK];
/** The kinds that can be the agreed base price of a booking. */
const BASE_KINDS = [QuotationKind.STANDARD, QuotationKind.CUSTOM];

const TYPE_OF = { LABOUR: QuotationItemType.LABOUR, PART: QuotationItemType.PART, OTHER: QuotationItemType.OTHER } as const;

/**
 * Inspection, estimates and progress notes: the part of a job between "the mechanic reached the tractor" and "work is
 * finished".
 *
 *   inspect  ->  estimate sent  ->  customer approves  ->  work (or declines: the mechanic revises it)
 *
 * An estimate is a quotation, so it inherits everything the platform already guarantees about quotations: once sent its
 * content is frozen by the database, the customer's answer is recorded (who, when, from where), a declined one can only
 * be replaced by a new revision, and what the customer approved is exactly what is invoiced.
 *   kind CUSTOM          the booking had no agreed price (a repair to be priced after inspection): this IS the price
 *   kind ADDITIONAL_WORK the booking already has an agreed price: this is extra, on top of it
 */
@Injectable()
export class EstimatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly profiles: ProfilesService,
    private readonly statuses: BookingStatusService,
    private readonly views: BookingViewService,
    private readonly settings: SettingsService,
    private readonly notifier: BookingNotifier,
  ) {}

  // ---------------------------------------------------------------------------------------------- the mechanic

  /** What the mechanic found. Saving again replaces the previous text. */
  async saveInspection(auth: AuthContext, bookingId: string, dto: InspectionDto, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const { booking, job } = await this.myJob(tx, auth, bookingId);
      this.requireStatus(booking, [BookingStatus.INSPECTING, BookingStatus.AWAITING_APPROVAL, BookingStatus.IN_PROGRESS], 'INSPECTION_NOT_ALLOWED_NOW', 'Findings can be recorded once you have started the inspection.');
      await tx.jobRecord.update({
        where: { id: job.id },
        data: {
          inspectionSummary: dto.summary ?? null,
          faultyComponents: (dto.faultyComponents ?? []).map((c) => ({ component: c.component, note: c.note ?? null })),
          // Saving without a checklist (an older app) keeps the one already recorded.
          ...(dto.checklist ? { inspectionChecklist: dto.checklist.map((c) => ({ item: c.item, result: c.result, note: c.note ?? null })) } : {}),
        },
      });
      await this.audit.record(tx, { actor: auth, meta, action: 'job.inspection_save', entityType: 'booking', entityId: bookingId, after: { faulty: dto.faultyComponents?.length ?? 0, checklist: dto.checklist?.length ?? null } });
    });
    return this.mechanicView(auth, bookingId);
  }

  /** A short update the customer and the admin can read while the work goes on. */
  async addProgress(auth: AuthContext, bookingId: string, note: string, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const { booking, job } = await this.myJob(tx, auth, bookingId);
      this.requireStatus(booking, [BookingStatus.INSPECTING, BookingStatus.AWAITING_APPROVAL, BookingStatus.IN_PROGRESS], 'PROGRESS_NOT_ALLOWED_NOW', 'Progress can be reported while you are inspecting or working.');
      await tx.jobActivity.create({ data: { jobRecordId: job.id, description: note } });
      await this.notifier.progress(tx, bookingId, note);
      await this.audit.record(tx, { actor: auth, meta, action: 'job.progress_note', entityType: 'booking', entityId: bookingId });
    });
    return this.mechanicView(auth, bookingId);
  }

  /**
   * Sends the customer an estimate and pauses the job until they answer. Works while inspecting (the first estimate of an
   * unpriced repair, or extra work on a priced one) and while working (extra work found on the way).
   */
  async submit(auth: AuthContext, bookingId: string, dto: SubmitEstimateDto, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const { booking } = await this.myJob(tx, auth, bookingId);
      this.requireStatus(booking, [BookingStatus.INSPECTING, BookingStatus.IN_PROGRESS], 'ESTIMATE_NOT_ALLOWED_NOW', 'An estimate can be sent while you are inspecting the tractor or working on it.');
      const waiting = await tx.quotation.count({ where: { bookingId, kind: { in: ESTIMATE_KINDS }, status: 'SENT' } });
      if (waiting > 0) throw new ConflictException({ code: 'ESTIMATE_ALREADY_WAITING', message: 'The customer has not answered your last estimate yet.' });

      const partIds = [...new Set(dto.items.map((i) => i.sparePartId).filter((x): x is string => Boolean(x)))];
      if (dto.items.some((i) => i.sparePartId && i.type !== 'PART')) {
        throw new UnprocessableEntityException({ code: 'ESTIMATE_BAD_LINE', message: 'Only a part line can point at a catalogue part.' });
      }
      if (partIds.length > 0 && (await tx.sparePart.count({ where: { id: { in: partIds } } })) !== partIds.length) {
        throw new UnprocessableEntityException({ code: 'ESTIMATE_BAD_LINE', message: 'One of the catalogue parts was not found.' });
      }

      // Labour may carry a tax rate the owner has set; parts and other charges carry none (approved default D3).
      const labourTax = (await this.settings.getOptionalInteger('estimate.labour_tax_percent', tx)) ?? 0;
      const lines = dto.items.map((i, n) => {
        const taxRatePercent = i.type === 'LABOUR' ? labourTax : 0;
        let amounts: LineAmounts;
        try {
          amounts = lineAmounts({ unitPrice: money(i.unitPrice), quantity: i.quantity, discount: ZERO, taxRatePercent });
        } catch {
          throw new UnprocessableEntityException({ code: 'ESTIMATE_BAD_LINE', message: `Line ${n + 1} has an amount that cannot be priced.` });
        }
        return { ...i, taxRatePercent, amounts };
      });
      const totals = totalsOf(lines.map((l) => l.amounts));
      if (totals.grandTotal.lte(0)) throw new UnprocessableEntityException({ code: 'ESTIMATE_EMPTY', message: 'An estimate must add up to more than zero.' });

      const base = await tx.quotation.findFirst({ where: { bookingId, status: 'APPROVED', kind: { in: BASE_KINDS } }, select: { id: true } });
      const kind = base ? QuotationKind.ADDITIONAL_WORK : QuotationKind.CUSTOM;
      // A declined estimate is not edited: the new one is its next revision, and the old one is retired.
      const previous = await tx.quotation.findFirst({ where: { bookingId, kind, status: 'REJECTED' }, orderBy: { revisionNo: 'desc' } });
      const now = new Date();
      const quotation = await tx.quotation.create({
        data: {
          bookingId,
          kind,
          threadId: previous?.threadId ?? randomUUID(),
          revisionNo: previous ? previous.revisionNo + 1 : 1,
          parentId: previous?.id,
          preparedById: auth.userId,
          notes: dto.notes,
        },
      });
      await tx.quotationItem.createMany({
        data: lines.map((l, n) => ({
          quotationId: quotation.id,
          lineNo: n + 1,
          itemType: TYPE_OF[l.type],
          sparePartId: l.sparePartId,
          description: l.description,
          quantity: l.quantity,
          unitPrice: money(l.unitPrice),
          taxRate: l.taxRatePercent,
          taxAmount: l.amounts.taxAmount,
          lineTotal: l.amounts.lineTotal,
          discount: ZERO,
          source: ItemSource.MECHANIC,
        })),
      });
      const contentHash = createHash('sha256')
        .update(JSON.stringify([kind, lines.map((l) => [l.type, l.sparePartId ?? null, l.description, String(l.quantity), fmt(l.unitPrice), String(l.taxRatePercent), fmt(l.amounts.lineTotal)])]))
        .digest('hex');
      await tx.quotation.update({
        where: { id: quotation.id },
        data: { status: 'SENT', subtotal: totals.subtotal, discountTotal: totals.discountTotal, taxTotal: totals.taxTotal, grandTotal: totals.grandTotal, contentHash, sentAt: now },
      });
      if (previous) await tx.quotation.update({ where: { id: previous.id }, data: { status: 'SUPERSEDED' } });

      await this.statuses.transition(tx, booking, BookingStatus.AWAITING_APPROVAL, actorOf(auth), {
        reason: `Estimate sent to the customer: ₹${fmt(totals.grandTotal)}`,
        metadata: { quotationId: quotation.id, kind },
      });
      await this.notifier.estimateSent(tx, bookingId, { total: fmt(totals.grandTotal), extra: kind === QuotationKind.ADDITIONAL_WORK, revision: quotation.revisionNo });
      await this.audit.record(tx, { actor: auth, meta, action: 'job.estimate_send', entityType: 'quotation', entityId: quotation.id, after: { bookingId, kind, revision: quotation.revisionNo, total: fmt(totals.grandTotal), lines: lines.length } });
    });
    return this.mechanicView(auth, bookingId);
  }

  // ---------------------------------------------------------------------------------------------- the customer

  /** The customer's answer. Approving starts (or resumes) the work; declining sends the job back to the mechanic. */
  async decide(auth: AuthContext, bookingId: string, quotationId: string, approve: boolean, reason: string | undefined, meta: RequestMeta) {
    const customer = await this.profiles.customerOf(auth.userId);
    await this.views.detail(bookingId, { kind: 'customer', customerId: customer.id }); // 404 unless it is theirs
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, bookingId);
      const estimate = await tx.quotation.findFirst({ where: { id: quotationId, bookingId, kind: { in: ESTIMATE_KINDS } } });
      if (!estimate) throw new NotFoundException({ code: 'ESTIMATE_NOT_FOUND', message: 'That estimate was not found.' });
      if (estimate.status !== 'SENT') throw new ConflictException({ code: 'ESTIMATE_ALREADY_DECIDED', message: 'This estimate was already answered or replaced.' });
      if (booking.status !== BookingStatus.AWAITING_APPROVAL) throw new ConflictException({ code: 'ESTIMATE_NOT_WAITING', message: 'This booking is not waiting for an answer.' });

      const now = new Date();
      await tx.quotation.update({
        where: { id: estimate.id },
        data: {
          status: approve ? 'APPROVED' : 'REJECTED',
          decidedAt: now,
          decidedById: auth.userId,
          decisionDevice: meta.userAgent?.slice(0, 200),
          decisionIp: meta.ip,
          decisionNote: reason ?? null,
        },
      });

      const job = await tx.jobRecord.findUnique({ where: { bookingId } });
      if (!job) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'That job has not started.' });
      const worked = job.startedAt !== null;
      if (approve && !worked) await tx.jobRecord.update({ where: { id: job.id }, data: { startedAt: now } });

      // A part waiting for an answer keeps the job paused; the job moves on when the last question is answered.
      const partsWaiting = await tx.partsUsage.count({ where: { jobRecordId: job.id, status: PartsUsageStatus.PROPOSED } });
      if (partsWaiting === 0) {
        const next = approve || worked ? BookingStatus.IN_PROGRESS : BookingStatus.INSPECTING;
        await this.statuses.transition(tx, booking, next, actorOf(auth), {
          reason: approve ? 'Customer approved the estimate; work starts' : worked ? 'Customer declined the extra work; the agreed work continues' : 'Customer declined the estimate',
          metadata: { quotationId: estimate.id },
        });
      }
      await this.notifier.estimateAnswered(tx, bookingId, { approved: approve, total: fmt(estimate.grandTotal), extra: estimate.kind === QuotationKind.ADDITIONAL_WORK, reason });
      await this.audit.record(tx, { actor: auth, meta, action: approve ? 'job.estimate_approve' : 'job.estimate_reject', entityType: 'quotation', entityId: estimate.id, after: { bookingId, total: fmt(estimate.grandTotal), reason: reason ?? null } });
    });
    return this.views.detail(bookingId, { kind: 'customer', customerId: customer.id });
  }

  // ---------------------------------------------------------------------------------------------- helpers

  private requireStatus(booking: Booking, allowed: BookingStatus[], code: string, message: string): void {
    if (!allowed.includes(booking.status)) throw new ConflictException({ code, message });
  }

  private async myJob(tx: DbClient, auth: AuthContext, bookingId: string): Promise<{ booking: Booking; job: JobRecord }> {
    const mechanic = await this.profiles.mechanicOf(auth.userId, tx);
    const booking = await this.statuses.lock(tx, bookingId);
    const job = await tx.jobRecord.findUnique({ where: { bookingId } });
    if (booking.currentMechanicId !== mechanic.id || !job) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'That job was not found.' });
    return { booking, job };
  }

  private async mechanicView(auth: AuthContext, bookingId: string) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    return this.views.detail(bookingId, { kind: 'mechanic', mechanicId: mechanic.id });
  }
}
