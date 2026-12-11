import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ActorRole, type Booking, type BookingStatus, type Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../prisma/prisma.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { canTransition } from './booking-state.js';

/** Who moved a booking: a signed-in person, or the platform itself (the offer sweeper). */
export interface StatusActor {
  userId: string | null;
  role: ActorRole;
}

export const SYSTEM_ACTOR: StatusActor = { userId: null, role: ActorRole.SYSTEM };
export const actorOf = (auth: AuthContext): StatusActor => ({ userId: auth.userId, role: ActorRole[auth.role] });

export interface TransitionOptions {
  /** Extra columns to change in the same statement (assigned mechanic, cancellation details...). */
  data?: Prisma.BookingUncheckedUpdateManyInput;
  reason?: string;
  metadata?: Prisma.InputJsonValue;
}

/**
 * The only code allowed to change `bookings.status`. Every move is checked against the state machine, guarded by
 * the booking's version (so a stale writer loses instead of overwriting), and recorded in the append-only history.
 */
@Injectable()
export class BookingStatusService {
  /** Takes the row lock for the rest of the transaction: concurrent accepts, cancels and assigns queue up here. */
  async lock(tx: DbClient, bookingId: string): Promise<Booking> {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'That booking was not found.' });
    return tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
  }

  async record(tx: DbClient, bookingId: string, from: BookingStatus | null, to: BookingStatus, actor: StatusActor, reason?: string, metadata?: Prisma.InputJsonValue): Promise<void> {
    await tx.jobStatusHistory.create({
      data: { bookingId, fromStatus: from, toStatus: to, actorUserId: actor.userId, actorRole: actor.role, reason, metadata },
    });
  }

  async transition(tx: DbClient, booking: Pick<Booking, 'id' | 'status' | 'version'>, to: BookingStatus, actor: StatusActor, options: TransitionOptions = {}): Promise<Pick<Booking, 'id' | 'status' | 'version'>> {
    if (!canTransition(booking.status, to)) {
      throw new ConflictException({
        code: 'ILLEGAL_TRANSITION',
        message: `A booking that is ${booking.status.toLowerCase().replace(/_/g, ' ')} cannot become ${to.toLowerCase().replace(/_/g, ' ')}.`,
        context: { from: booking.status, to },
      });
    }
    const changed = await tx.booking.updateMany({
      where: { id: booking.id, version: booking.version, status: booking.status },
      data: { ...options.data, status: to, version: { increment: 1 } },
    });
    if (changed.count === 0) {
      throw new ConflictException({ code: 'BOOKING_CHANGED', message: 'This booking was just changed by someone else. Reload and try again.' });
    }
    await this.record(tx, booking.id, booking.status, to, actor, options.reason, options.metadata);
    return { id: booking.id, status: to, version: booking.version + 1 };
  }
}
