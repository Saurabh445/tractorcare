import { Injectable, Logger } from '@nestjs/common';
import { haversineKm } from '../../common/geo.js';
import { BookingStatus, MechanicApprovalStatus, UserStatus, type Booking } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { SettingsService } from '../platform-settings/settings.service.js';
import { BookingStatusService, SYSTEM_ACTOR, type StatusActor } from './booking-status.service.js';

/** manual: an admin picks every mechanic. automatic: nearby mechanics are offered the job. */
export type DispatchMode = 'manual' | 'automatic';

export interface Candidate {
  mechanicId: string;
  distanceKm: number;
}

export interface DispatchResult {
  /** Offers created by this call. */
  offered: number;
  /** Offers that were already open. */
  alreadyOpen: number;
  status: BookingStatus;
}

@Injectable()
export class DispatchService {
  private readonly logger = new Logger(DispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly statuses: BookingStatusService,
  ) {}

  /**
   * How mechanics get assigned right now (the `dispatch.mode` setting, changed in the dashboard). Anything other than
   * an explicit "automatic", including a missing row, means manual: the safe default is that nothing is offered to a
   * mechanic unless the owner switched automation on.
   */
  async mode(db?: DbClient): Promise<DispatchMode> {
    return (await this.settings.getOptionalString('dispatch.mode', db)) === 'automatic' ? 'automatic' : 'manual';
  }

  /**
   * Mechanics who could take this booking, nearest first. A mechanic qualifies when they are approved, on duty, not
   * suspended, hold a skill for EVERY category being booked (for the tractor's brand, or all brands), cover the
   * job's location with one of their service areas, are free in the time window, and were not already offered
   * (or did not already turn down / let lapse) this job.
   */
  async candidates(db: DbClient, booking: Booking, limit: number, retryPrevious = false): Promise<Candidate[]> {
    if (booking.serviceLat === null || booking.serviceLng === null || !booking.scheduledStart || !booking.scheduledEnd) return [];
    const { serviceLat: lat, serviceLng: lng } = booking;

    const [services, tractor, previous] = await Promise.all([
      db.bookingService.findMany({ where: { bookingId: booking.id }, select: { service: { select: { categoryId: true } } } }),
      db.tractor.findUnique({ where: { id: booking.tractorId }, select: { tractorModel: { select: { brandId: true } } } }),
      db.bookingAssignment.findMany({
        where: { bookingId: booking.id, ...(retryPrevious ? { status: { in: ['OFFERED', 'ACCEPTED'] } } : {}) },
        select: { mechanicId: true },
      }),
    ]);
    const categoryIds = [...new Set(services.map((s) => s.service.categoryId))];
    const brandId = tractor?.tractorModel?.brandId ?? null;
    const already = new Set(previous.map((p) => p.mechanicId));

    const mechanics = await db.mechanic.findMany({
      where: {
        deletedAt: null,
        approvalStatus: MechanicApprovalStatus.APPROVED,
        isAvailable: true,
        user: { status: UserStatus.ACTIVE, deletedAt: null },
        id: { notIn: [...already] },
      },
      select: {
        id: true,
        mechanicServiceAreas: { where: { isActive: true }, select: { centerLat: true, centerLng: true, radiusKm: true } },
        mechanicSkills: { select: { serviceCategoryId: true, tractorBrandId: true } },
      },
    });

    const nearby: Candidate[] = [];
    for (const m of mechanics) {
      const skilled = categoryIds.every((c) =>
        m.mechanicSkills.some((s) => s.serviceCategoryId === c && (s.tractorBrandId === null || s.tractorBrandId === brandId)),
      );
      if (!skilled) continue;
      const distances = m.mechanicServiceAreas
        .map((a) => ({ d: haversineKm(lat, lng, a.centerLat, a.centerLng), radius: a.radiusKm }))
        .filter((x) => x.d <= x.radius)
        .map((x) => x.d);
      if (distances.length === 0) continue;
      nearby.push({ mechanicId: m.id, distanceKm: Math.min(...distances) });
    }
    if (nearby.length === 0) return [];

    // Free in the window? (The database also refuses overlapping accepted jobs: this just avoids pointless offers.)
    const busy = await db.bookingAssignment.findMany({
      where: {
        mechanicId: { in: nearby.map((n) => n.mechanicId) },
        status: 'ACCEPTED',
        windowStart: { lt: booking.scheduledEnd },
        windowEnd: { gt: booking.scheduledStart },
      },
      select: { mechanicId: true },
    });
    const busyIds = new Set(busy.map((b) => b.mechanicId));
    return nearby
      .filter((n) => !busyIds.has(n.mechanicId))
      .sort((a, b) => a.distanceKm - b.distanceKm || a.mechanicId.localeCompare(b.mechanicId))
      .slice(0, Math.max(0, limit));
  }

  /**
   * Makes sure a searching booking has up to `dispatch.max_offers` live offers. Call inside the transaction that
   * holds the booking's row lock. Moves REQUESTED/UNASSIGNED to SEARCHING, and to UNASSIGNED when nobody can be offered.
   */
  async offer(tx: DbClient, booking: Booking, actor: StatusActor = SYSTEM_ACTOR, now = new Date(), retryPrevious = false): Promise<DispatchResult> {
    // Manual mode: no offers, no status change. The booking waits in the admin's queue until someone assigns it.
    if ((await this.mode(tx)) === 'manual') return { offered: 0, alreadyOpen: 0, status: booking.status };

    let current: Pick<Booking, 'id' | 'status' | 'version'> = booking;
    if (current.status === BookingStatus.REQUESTED || current.status === BookingStatus.UNASSIGNED) {
      current = await this.statuses.transition(tx, current, BookingStatus.SEARCHING, actor, { reason: 'Looking for a mechanic' });
    }
    if (current.status !== BookingStatus.SEARCHING) return { offered: 0, alreadyOpen: 0, status: current.status };

    const [maxOffers, ttlSeconds, open] = await Promise.all([
      this.settings.getInteger('dispatch.max_offers', tx),
      this.settings.getInteger('dispatch.offer_ttl_seconds', tx),
      tx.bookingAssignment.count({ where: { bookingId: booking.id, status: 'OFFERED', expiresAt: { gt: now } } }),
    ]);

    const wanted = await this.candidates(tx, booking, maxOffers - open, retryPrevious);
    if (wanted.length > 0 && booking.scheduledStart && booking.scheduledEnd) {
      await tx.bookingAssignment.createMany({
        data: wanted.map((c) => ({
          bookingId: booking.id,
          mechanicId: c.mechanicId,
          status: 'OFFERED' as const,
          offeredAt: now,
          expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
          windowStart: booking.scheduledStart!,
          windowEnd: booking.scheduledEnd!,
        })),
      });
    }
    if (wanted.length + open === 0) {
      current = await this.statuses.transition(tx, current, BookingStatus.UNASSIGNED, actor, {
        reason: 'No available mechanic nearby. An admin can assign one manually.',
      });
    }
    return { offered: wanted.length, alreadyOpen: open, status: current.status };
  }

  /**
   * Expires offers nobody answered and offers the job to the next mechanics. Safe to run any time and from several
   * places at once: each booking is handled in its own transaction under its row lock. Returns the bookings touched.
   */
  async sweep(now = new Date()): Promise<{ expiredOffers: number; bookings: number }> {
    const stale = await this.prisma.bookingAssignment.findMany({
      where: { status: 'OFFERED', expiresAt: { lte: now } },
      select: { bookingId: true },
    });
    const bookingIds = [...new Set(stale.map((s) => s.bookingId))];
    let expired = 0;
    for (const bookingId of bookingIds) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const booking = await this.statuses.lock(tx, bookingId);
          const result = await tx.bookingAssignment.updateMany({
            where: { bookingId, status: 'OFFERED', expiresAt: { lte: now } },
            data: { status: 'EXPIRED', respondedAt: now },
          });
          expired += result.count;
          if (booking.status === BookingStatus.SEARCHING) await this.offer(tx, booking, SYSTEM_ACTOR, now);
        });
      } catch (error) {
        // One bad booking must not stop the others; it will be retried on the next sweep.
        this.logger.error(`Sweep failed for booking ${bookingId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { expiredOffers: expired, bookings: bookingIds.length };
  }
}
