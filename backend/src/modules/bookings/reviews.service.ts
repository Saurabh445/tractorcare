import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BookingStatus, Prisma, ReviewStatus } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { ProfilesService } from '../people/profiles.service.js';
import { BookingStatusService } from './booking-status.service.js';
import { BookingViewService } from './booking-view.service.js';
import type { ReviewTag } from './review-tags.js';

export { REVIEW_TAGS, type ReviewTag } from './review-tags.js';


export interface ReviewInput {
  rating: number;
  tags?: ReviewTag[];
  comment?: string;
}

/**
 * Owner feedback after a job: one rating (1-5) per completed booking, with quick tags and an optional comment. The
 * mechanic's average (`mechanics.rating_avg` / `rating_count`) is worked out again from every visible review each time
 * one is added or an admin hides or shows one, so it can never drift from the reviews themselves.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly statuses: BookingStatusService,
    private readonly views: BookingViewService,
    private readonly profiles: ProfilesService,
    private readonly audit: AuditService,
  ) {}

  async submit(auth: AuthContext, bookingId: string, input: ReviewInput, meta: RequestMeta) {
    const customer = await this.profiles.customerOf(auth.userId);
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, bookingId);
      if (booking.customerId !== customer.id) throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'That booking was not found.' });
      if (booking.status !== BookingStatus.COMPLETED || !booking.currentMechanicId) {
        throw new ConflictException({ code: 'REVIEW_NOT_ALLOWED_NOW', message: 'You can rate the work once the job is completed.' });
      }
      const existing = await tx.review.findUnique({ where: { bookingId }, select: { id: true } });
      if (existing) throw new ConflictException({ code: 'REVIEW_EXISTS', message: 'You have already rated this job. Thank you.' });
      const tags = [...new Set(input.tags ?? [])];
      const review = await tx.review.create({
        data: { bookingId, customerId: customer.id, mechanicId: booking.currentMechanicId, rating: input.rating, tags, comment: input.comment?.trim() || null },
      });
      await this.recompute(tx, booking.currentMechanicId);
      await this.audit.record(tx, { actor: auth, meta, action: 'booking.review_add', entityType: 'booking', entityId: bookingId, after: { reviewId: review.id, rating: input.rating, tags } });
    });
    return this.views.detail(bookingId, { kind: 'customer', customerId: customer.id });
  }

  /** An admin hides a review (abusive or about the wrong job) or shows it again. Hidden reviews do not count. */
  async setStatus(auth: AuthContext, bookingId: string, status: ReviewStatus, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const review = await tx.review.findUnique({ where: { bookingId } });
      if (!review) throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'This booking has no rating.' });
      if (review.status === status) return;
      await tx.review.update({ where: { id: review.id }, data: { status } });
      await this.recompute(tx, review.mechanicId);
      await this.audit.record(tx, { actor: auth, meta, action: 'booking.review_status', entityType: 'booking', entityId: bookingId, before: { status: review.status }, after: { status } });
    });
    return this.views.detail(bookingId, { kind: 'admin' });
  }

  private async recompute(tx: DbClient, mechanicId: string) {
    const agg = await tx.review.aggregate({ where: { mechanicId, status: ReviewStatus.VISIBLE }, _avg: { rating: true }, _count: { _all: true } });
    const avg = agg._avg.rating ?? 0;
    await tx.mechanic.update({
      where: { id: mechanicId },
      data: { ratingAvg: new Prisma.Decimal(avg).toDecimalPlaces(4), ratingCount: agg._count._all },
    });
  }
}
