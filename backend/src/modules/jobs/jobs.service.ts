import { ConflictException, HttpException, HttpStatus, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { money } from '../../common/money.js';
import { ApprovalBasis, BookingStatus, CustomerAckMethod, PartSource, PartsUsageStatus, type Booking, type JobRecord, type Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { BookingStatusService, actorOf, type StatusActor } from '../bookings/booking-status.service.js';
import { BookingNotifier } from '../bookings/booking-notifier.service.js';
import { BookingViewService } from '../bookings/booking-view.service.js';
import type { BookingListQueryDto } from '../bookings/dto/bookings.dto.js';
import { COMPLETION_CODE_MAX_ATTEMPTS, CompletionCodeService } from '../bookings/completion-code.service.js';
import { CommissionService } from '../money/commission.service.js';
import { InvoiceService } from '../money/invoice.service.js';
import { ProfilesService } from '../people/profiles.service.js';
import { IntelligenceService } from '../tractor-intelligence/intelligence.service.js';
import { SuggestionsService } from '../messaging/suggestions.service.js';
import type { AddPartDto, ArrivedDto, WorkDoneDto } from './dto/jobs.dto.js';

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly profiles: ProfilesService,
    private readonly statuses: BookingStatusService,
    private readonly views: BookingViewService,
    private readonly codes: CompletionCodeService,
    private readonly invoices: InvoiceService,
    private readonly commissions: CommissionService,
    private readonly notifier: BookingNotifier,
    private readonly intelligence: IntelligenceService,
    private readonly suggestions: SuggestionsService,
  ) {}

  // ---------------------------------------------------------------------------------------------- reads

  async list(auth: AuthContext, query: BookingListQueryDto) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    const finished: BookingStatus[] = [BookingStatus.COMPLETED, BookingStatus.CANCELLED];
    const where: Prisma.BookingWhereInput = {
      currentMechanicId: mechanic.id,
      ...(query.scope === 'history' ? { status: { in: finished } } : { status: { notIn: finished } }),
    };
    return this.views.list(where, { cursor: query.cursor, limit: query.limit ?? 25, viewer: 'mechanic' });
  }

  async detail(auth: AuthContext, bookingId: string) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    return this.views.detail(bookingId, { kind: 'mechanic', mechanicId: mechanic.id });
  }

  // ---------------------------------------------------------------------------------------------- the mechanic's steps

  /**
   * "I have spoken to the customer and the visit is confirmed." Records the time and an optional note (for example a
   * changed arrival time or a landmark) on the job so the admin and the customer can see it. Allowed while the job is
   * assigned or on the way; saying it again just updates the note.
   */
  async confirmWithCustomer(auth: AuthContext, bookingId: string, note: string | undefined, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const { booking, job } = await this.myJob(tx, auth, bookingId);
      if (booking.status !== BookingStatus.ASSIGNED && booking.status !== BookingStatus.EN_ROUTE) {
        throw new ConflictException({ code: 'CANNOT_CONFIRM_NOW', message: 'The visit can only be confirmed with the customer before the work starts.' });
      }
      await tx.jobRecord.update({ where: { id: job.id }, data: { mechanicConfirmedAt: job.mechanicConfirmedAt ?? new Date(), mechanicConfirmNote: note ?? job.mechanicConfirmNote } });
      if (!job.mechanicConfirmedAt) await this.notifier.visitConfirmed(tx, bookingId); // saying it again only updates the note
      await this.audit.record(tx, { actor: auth, meta, action: 'job.confirm_with_customer', entityType: 'booking', entityId: bookingId, after: { note: note ?? null, firstTime: job.mechanicConfirmedAt === null } });
    });
    return this.detail(auth, bookingId);
  }

  /**
   * "I cannot take this job." Allowed only while the job is merely assigned: once the mechanic has set off they have
   * accepted it, and backing out is a cancellation the admin must handle. The assignment is closed as REJECTED with the
   * reason, the booking goes back to the admin's "needs a mechanic" queue (SEARCHING; nothing is offered to anyone,
   * because assignment is manual), and the mechanic loses the job.
   *
   * The reason is kept on the assignment, which only admins can read. The booking timeline, which the customer also
   * sees, says only that the mechanic declined.
   */
  async rejectAssignment(auth: AuthContext, bookingId: string, reason: string, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const { booking, job, mechanicId } = await this.myJob(tx, auth, bookingId);
      if (booking.status !== BookingStatus.ASSIGNED) {
        throw new ConflictException({
          code: 'CANNOT_REJECT_NOW',
          message: 'A job can only be turned down before you set off. Ask the admin team if you can no longer do it.',
        });
      }
      const assignment = await tx.bookingAssignment.findFirst({ where: { bookingId, mechanicId, status: 'ACCEPTED' } });
      if (!assignment) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'That job was not found.' });
      await tx.bookingAssignment.update({ where: { id: assignment.id }, data: { status: 'REJECTED', respondedAt: new Date(), rejectReason: reason } });
      await this.statuses.transition(tx, booking, BookingStatus.SEARCHING, actorOf(auth), {
        reason: 'The mechanic declined the job',
        data: { currentMechanicId: null },
      });
      // Whatever the mechanic did while the job was theirs (confirming with the customer) does not carry over to the next one.
      await tx.jobRecord.update({ where: { id: job.id }, data: { enRouteAt: null, mechanicConfirmedAt: null, mechanicConfirmNote: null } });
      await this.notifier.rejected(tx, bookingId, mechanicId, reason); // the admin team only: the customer is never told why
      await this.audit.record(tx, { actor: auth, meta, action: 'job.reject', entityType: 'booking', entityId: bookingId, after: { reason } });
    });
    return { rejected: true, bookingId };
  }

  /** Locks the booking and proves it is this mechanic's live job. Anything else looks like "not found". */
  private async myJob(tx: DbClient, auth: AuthContext, bookingId: string): Promise<{ booking: Booking; job: JobRecord; mechanicId: string }> {
    const mechanic = await this.profiles.mechanicOf(auth.userId, tx);
    const booking = await this.statuses.lock(tx, bookingId);
    const job = await tx.jobRecord.findUnique({ where: { bookingId } });
    if (booking.currentMechanicId !== mechanic.id || !job) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'That job was not found.' });
    }
    return { booking, job, mechanicId: mechanic.id };
  }

  private async step(
    auth: AuthContext,
    bookingId: string,
    to: BookingStatus,
    meta: RequestMeta,
    apply: (tx: DbClient, ctx: { booking: Booking; job: JobRecord }) => Promise<{ jobData?: Prisma.JobRecordUncheckedUpdateInput; reason?: string; audit?: Prisma.InputJsonValue }>,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const ctx = await this.myJob(tx, auth, bookingId);
      const outcome = await apply(tx, ctx);
      await this.statuses.transition(tx, ctx.booking, to, actorOf(auth), { reason: outcome.reason });
      if (outcome.jobData) await tx.jobRecord.update({ where: { id: ctx.job.id }, data: outcome.jobData });
      await this.notifier.stepped(tx, bookingId, to);
      await this.audit.record(tx, { actor: auth, meta, action: `job.${to.toLowerCase()}`, entityType: 'booking', entityId: bookingId, before: { status: ctx.booking.status }, after: outcome.audit ?? { status: to } });
    });
    return this.detail(auth, bookingId);
  }

  enRoute(auth: AuthContext, bookingId: string, meta: RequestMeta) {
    return this.step(auth, bookingId, BookingStatus.EN_ROUTE, meta, async () => ({ jobData: { enRouteAt: new Date() }, reason: 'On the way' }));
  }

  /**
   * The mechanic's phone reports where it is while they are on the way, so the customer can watch them come on a map.
   * Only the latest point is kept (no trail), only while the booking is EN_ROUTE, and it is cleared on arrival. Not
   * audited point by point: it is not a decision, and an audit row every 30 seconds would drown the log.
   */
  async liveLocation(auth: AuthContext, bookingId: string, dto: { lat: number; lng: number; accuracyM?: number }) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    const booking = await this.prisma.booking.findFirst({ where: { id: bookingId, currentMechanicId: mechanic.id }, select: { status: true } });
    if (!booking) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'That job was not found.' });
    if (booking.status !== BookingStatus.EN_ROUTE) {
      throw new ConflictException({ code: 'LOCATION_NOT_NEEDED', message: 'Your location is shared only while you are on the way.' });
    }
    const at = new Date();
    await this.prisma.jobRecord.update({ where: { bookingId }, data: { liveLat: dto.lat, liveLng: dto.lng, liveAccuracyM: dto.accuracyM ?? null, liveAt: at } });
    return { sharedAt: at.toISOString() };
  }

  arrived(auth: AuthContext, bookingId: string, dto: ArrivedDto, meta: RequestMeta) {
    return this.step(auth, bookingId, BookingStatus.ARRIVED, meta, async () => ({
      jobData: { arrivedAt: new Date(), arrivalLat: dto.lat, arrivalLng: dto.lng, liveLat: null, liveLng: null, liveAccuracyM: null, liveAt: null },
      reason: 'Arrived at the tractor',
    }));
  }

  /**
   * Opens the inspection: the mechanic looks at the tractor before anything is priced or started. Always available once
   * they have arrived; for a repair that has no price yet it is the only way forward.
   */
  startInspection(auth: AuthContext, bookingId: string, meta: RequestMeta) {
    return this.step(auth, bookingId, BookingStatus.INSPECTING, meta, async () => ({ jobData: { inspectionStartedAt: new Date() }, reason: 'Inspection started' }));
  }

  /**
   * Starts the work. That needs an agreed price: a priced service has one from the moment it was booked; a repair or
   * request with no price needs an estimate the customer approved (approving it starts the work by itself).
   */
  start(auth: AuthContext, bookingId: string, meta: RequestMeta) {
    return this.step(auth, bookingId, BookingStatus.IN_PROGRESS, meta, async (tx) => {
      const agreed = await tx.quotation.count({ where: { bookingId, status: 'APPROVED', kind: { in: ['STANDARD', 'CUSTOM'] } } });
      if (agreed === 0) {
        throw new ConflictException({ code: 'ESTIMATE_REQUIRED', message: 'This job has no agreed price yet. Inspect the tractor and send the customer an estimate; work starts when they approve it.' });
      }
      return { jobData: { startedAt: new Date() }, reason: 'Work started' };
    });
  }

  /**
   * Work is finished: the mechanic describes it, and a code is issued to the CUSTOMER. Nobody can mark the job
   * complete without that code (or an admin's recorded override), which is what stops "completed" jobs nobody did.
   */
  async workDone(auth: AuthContext, bookingId: string, dto: WorkDoneDto, meta: RequestMeta) {
    return this.step(auth, bookingId, BookingStatus.COMPLETION_PENDING, meta, async (tx, { booking, job }) => {
      if (dto.engineHours !== undefined) {
        const tractor = await tx.tractor.findUniqueOrThrow({ where: { id: booking.tractorId }, select: { engineHours: true } });
        if (money(dto.engineHours).lt(tractor.engineHours)) {
          throw new UnprocessableEntityException({ code: 'ENGINE_HOURS_LOWER', message: `The meter cannot read less than the last recorded ${tractor.engineHours.toString()} hours.` });
        }
      }
      const issued = this.codes.issue(job.id, new Date());
      return {
        jobData: {
          workSummary: dto.workSummary,
          engineHoursAtService: dto.engineHours === undefined ? undefined : money(dto.engineHours),
          completionCodeHash: issued.hash,
          completionCodeExpiresAt: issued.expiresAt,
          completionCodeAttempts: 0,
        },
        reason: 'Work finished; waiting for the customer code',
      };
    });
  }

  /** The customer lost or let the code lapse: issue a new one without moving the booking. */
  async reissueCode(auth: AuthContext, bookingId: string, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const { booking, job } = await this.myJob(tx, auth, bookingId);
      if (booking.status !== BookingStatus.COMPLETION_PENDING) throw new ConflictException({ code: 'NOT_AWAITING_CODE', message: 'There is no code to re-issue for this job.' });
      const issued = this.codes.issue(job.id, new Date());
      await tx.jobRecord.update({ where: { id: job.id }, data: { completionCodeHash: issued.hash, completionCodeExpiresAt: issued.expiresAt, completionCodeAttempts: 0 } });
      await this.audit.record(tx, { actor: auth, meta, action: 'job.reissue_code', entityType: 'booking', entityId: bookingId });
    });
    return this.detail(auth, bookingId);
  }

  // ---------------------------------------------------------------------------------------------- parts

  /** The mechanic proposes a part that was not in the quote. The customer must approve it before it is billed. */
  async addPart(auth: AuthContext, bookingId: string, dto: AddPartDto, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const { booking, job } = await this.myJob(tx, auth, bookingId);
      if (booking.status !== BookingStatus.IN_PROGRESS && booking.status !== BookingStatus.AWAITING_APPROVAL) {
        throw new ConflictException({ code: 'PARTS_NOT_ALLOWED_NOW', message: 'Parts can be added while the work is in progress.' });
      }
      const part = await tx.partsUsage.create({
        data: {
          jobRecordId: job.id,
          nameSnapshot: dto.name,
          brand: dto.brand,
          quantity: money(dto.quantity),
          unitPrice: money(dto.unitPrice),
          source: PartSource.MECHANIC_SOURCED,
          status: PartsUsageStatus.PROPOSED,
          addedById: auth.userId,
        },
      });
      if (booking.status === BookingStatus.IN_PROGRESS) {
        await this.statuses.transition(tx, booking, BookingStatus.AWAITING_APPROVAL, actorOf(auth), { reason: `Waiting for the customer to approve: ${dto.name}` });
      }
      await this.notifier.partProposed(tx, bookingId, dto.name, money(dto.quantity).mul(money(dto.unitPrice)).toFixed(2));
      await this.audit.record(tx, { actor: auth, meta, action: 'job.part_propose', entityType: 'parts_usage', entityId: part.id, after: { bookingId, name: dto.name, quantity: dto.quantity, unitPrice: dto.unitPrice } });
    });
    return this.detail(auth, bookingId);
  }

  /** The customer approves or declines one proposed part. When none are left waiting, work resumes. */
  async decidePart(auth: AuthContext, bookingId: string, partId: string, approve: boolean, meta: RequestMeta) {
    const customer = await this.profiles.customerOf(auth.userId);
    await this.views.detail(bookingId, { kind: 'customer', customerId: customer.id }); // 404 unless it is theirs
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, bookingId);
      const job = await tx.jobRecord.findUnique({ where: { bookingId } });
      const part = job ? await tx.partsUsage.findFirst({ where: { id: partId, jobRecordId: job.id } }) : null;
      if (!part) throw new NotFoundException({ code: 'PART_NOT_FOUND', message: 'That part was not found.' });
      const changed = await tx.partsUsage.updateMany({
        where: { id: partId, status: PartsUsageStatus.PROPOSED },
        data: approve ? { status: PartsUsageStatus.APPROVED, approvalBasis: ApprovalBasis.ADDITIONAL_APPROVAL } : { status: PartsUsageStatus.REJECTED },
      });
      if (changed.count === 0) throw new ConflictException({ code: 'PART_ALREADY_DECIDED', message: 'This part was already decided.' });
      const waiting = await tx.partsUsage.count({ where: { jobRecordId: job!.id, status: PartsUsageStatus.PROPOSED } });
      const estimateWaiting = await tx.quotation.count({ where: { bookingId, status: 'SENT', kind: { in: ['CUSTOM', 'ADDITIONAL_WORK'] } } });
      if (waiting === 0 && estimateWaiting === 0 && booking.status === BookingStatus.AWAITING_APPROVAL) {
        await this.statuses.transition(tx, booking, BookingStatus.IN_PROGRESS, actorOf(auth), { reason: 'Customer answered; work continues' });
      }
      await this.notifier.partAnswered(tx, bookingId, approve, part.nameSnapshot);
      await this.audit.record(tx, { actor: auth, meta, action: approve ? 'job.part_approve' : 'job.part_reject', entityType: 'parts_usage', entityId: partId, after: { bookingId, name: part.nameSnapshot } });
    });
    return this.views.detail(bookingId, { kind: 'customer', customerId: customer.id });
  }

  // ---------------------------------------------------------------------------------------------- completion

  /** The mechanic types the code the customer read out. Wrong guesses are counted and capped. */
  async complete(auth: AuthContext, bookingId: string, code: string, meta: RequestMeta) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    const preview = await this.prisma.booking.findUnique({ where: { id: bookingId }, include: { jobRecord: true } });
    const job = preview?.jobRecord;
    if (!preview || !job || preview.currentMechanicId !== mechanic.id) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'That job was not found.' });
    if (preview.status !== BookingStatus.COMPLETION_PENDING || !job.completionCodeHash || !job.completionCodeExpiresAt) {
      throw new ConflictException({ code: 'NOT_AWAITING_CODE', message: 'Finish the work first so the customer receives a code.' });
    }
    if (job.completionCodeExpiresAt <= new Date()) {
      throw new ConflictException({ code: 'COMPLETION_CODE_EXPIRED', message: 'That code has expired. Ask for a new one.' });
    }

    // Count the attempt BEFORE comparing and outside the completion transaction, so a wrong guess is never rolled
    // back and concurrent guesses cannot exceed the limit.
    const counted = await this.prisma.jobRecord.updateMany({
      where: { id: job.id, completionCodeAttempts: { lt: COMPLETION_CODE_MAX_ATTEMPTS } },
      data: { completionCodeAttempts: { increment: 1 } },
    });
    if (counted.count === 0) {
      throw new HttpException(
        { code: 'COMPLETION_CODE_LOCKED', message: 'Too many wrong codes. Ask the customer for a new code, or contact support.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (!this.codes.matches(job.completionCodeHash, code)) {
      const left = COMPLETION_CODE_MAX_ATTEMPTS - (job.completionCodeAttempts + 1);
      throw new UnprocessableEntityException({ code: 'INVALID_COMPLETION_CODE', message: left > 0 ? `That code is wrong. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code is wrong. No tries left.', context: { attemptsLeft: Math.max(0, left) } });
    }

    await this.prisma.$transaction(async (tx) => {
      const { booking, job: lockedJob } = await this.myJob(tx, auth, bookingId);
      await this.finish(tx, booking, lockedJob, CustomerAckMethod.COMPLETION_CODE, actorOf(auth), auth, meta, undefined);
    });
    return this.detail(auth, bookingId);
  }

  /** An admin completes a job whose customer code cannot be used (lost phone, customer unreachable). Always audited. */
  async overrideComplete(auth: AuthContext, bookingId: string, reason: string, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, bookingId);
      if (booking.status !== BookingStatus.COMPLETION_PENDING) {
        throw new ConflictException({ code: 'NOT_AWAITING_CODE', message: 'Only a job whose work is finished and waiting for the customer code can be completed this way.' });
      }
      const job = await tx.jobRecord.findUnique({ where: { bookingId } });
      if (!job) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'That job has not started.' });
      await this.finish(tx, booking, job, CustomerAckMethod.ADMIN_OVERRIDE, actorOf(auth), auth, meta, reason);
    });
    return this.views.detail(bookingId, { kind: 'admin' });
  }

  /** Everything that happens when a job completes, in one transaction: status, invoice, commission, counters. */
  private async finish(tx: DbClient, booking: Booking, job: JobRecord, method: CustomerAckMethod, actor: StatusActor, auth: AuthContext, meta: RequestMeta, overrideReason: string | undefined) {
    const now = new Date();
    await this.statuses.transition(tx, booking, BookingStatus.COMPLETED, actor, {
      reason: method === CustomerAckMethod.ADMIN_OVERRIDE ? `Completed by an admin: ${overrideReason}` : 'Customer confirmed with the completion code',
    });
    await tx.jobRecord.update({ where: { id: job.id }, data: { completedAt: now, customerAckAt: now, customerAckMethod: method } });

    // A direct request (spare parts, lubricants, other, or a repair the team prices by hand) has no approved quotation,
    // so there is nothing for the platform to invoice or take commission on: the visit is simply closed and the
    // team bills it outside the platform. Only a booking with a pinned quotation is invoiced.
    const quoted = await tx.quotation.count({ where: { bookingId: booking.id, status: 'APPROVED' } });
    if (quoted === 0) {
      await tx.mechanic.update({ where: { id: job.mechanicId }, data: { jobsCompleted: { increment: 1 } } });
      await this.intelligence.recordCompletion(tx, booking, job, auth.userId);
      await this.notifier.completed(tx, booking.id, null);
      await this.suggestions.afterServiceCompleted(tx, booking);
      await this.audit.record(tx, {
        actor: auth,
        meta,
        action: 'booking.complete',
        entityType: 'booking',
        entityId: booking.id,
        after: { ack: method, invoiced: false, ...(overrideReason ? { overrideReason } : {}) },
      });
      return;
    }

    const issued = await this.invoices.issue(tx, booking.id, now);
    const firstService = await tx.bookingService.findFirst({ where: { bookingId: booking.id }, orderBy: { createdAt: 'asc' }, select: { service: { select: { categoryId: true } } } });
    const commission = await this.commissions.calculate(tx, {
      bookingId: booking.id,
      mechanicId: job.mechanicId,
      categoryId: firstService?.service.categoryId ?? null,
      base: { serviceAndLabourBase: issued.serviceAndLabourBase, partsBase: issued.partsBase },
      invoiceTotal: issued.grandTotal,
      at: now,
    });

    await tx.mechanic.update({ where: { id: job.mechanicId }, data: { jobsCompleted: { increment: 1 } } });
    await this.intelligence.recordCompletion(tx, booking, job, auth.userId);
    await this.notifier.completed(tx, booking.id, issued.grandTotal.toFixed(2));
    // What was due and is now done stops being shown; the customer hears when the next routine job falls due.
    await this.suggestions.afterServiceCompleted(tx, booking);
    await this.audit.record(tx, {
      actor: auth,
      meta,
      action: 'booking.complete',
      entityType: 'booking',
      entityId: booking.id,
      after: { ack: method, invoiceNo: issued.invoice.invoiceNo, total: issued.grandTotal.toFixed(2), commission: commission.commissionAmount.toFixed(2), ...(overrideReason ? { overrideReason } : {}) },
    });
  }
}

