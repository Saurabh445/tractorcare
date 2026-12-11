import { Injectable } from '@nestjs/common';
import { localDate } from '../../common/business-time.js';
import { BookingStatus, UserRole, UserStatus } from '../../generated/prisma/client.js';
import type { DbClient } from '../../prisma/prisma.service.js';
import { compose, type AdminPermission, type Facts, type Message, type NotificationEvent } from '../notifications/notification-events.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../platform-settings/settings.service.js';
import { REQUEST_KIND_LABEL } from './request-kind.js';

interface Recipients {
  customerUserId: string;
  mechanicUserId: string | null;
}

interface EmitOptions {
  /** The mechanic to tell when it is not the booking's current one (they were just removed, or just replaced). */
  mechanicUserId?: string | null;
  /** The mechanic's name when the booking no longer carries it (they just turned the job down). */
  mechanicName?: string | null;
  /** Never tell this person: they are the one who just did it. */
  exceptUserId?: string | null;
}

/**
 * Tells people what happened to a booking: the customer, the mechanic on the job, and the admin team. WHO hears WHAT is
 * decided in `compose` (pure, unit-tested); this class finds the people and writes the rows.
 *
 * Every method takes the transaction client of the change it announces, so the notification exists if and only if the
 * change does. A notification can therefore never announce something that rolled back.
 */
@Injectable()
export class BookingNotifier {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
  ) {}

  // ------------------------------------------------------------------------------------------------ the events

  /** A new request: the admin team must choose a mechanic, and the customer is told it arrived. */
  placed(db: DbClient, bookingId: string): Promise<void> {
    return this.emit(db, bookingId, { kind: 'BOOKING_PLACED' });
  }

  /** The mechanic who was given the job, and the customer who now knows who is coming. */
  assigned(db: DbClient, bookingId: string, mechanicUserId: string, replacedOther: boolean, options: { notifyMechanic?: boolean } = {}): Promise<void> {
    return this.emit(db, bookingId, { kind: 'MECHANIC_ASSIGNED', replaced: replacedOther, notifyMechanic: options.notifyMechanic ?? true }, { mechanicUserId });
  }

  /** The mechanic who lost the job to another one. */
  unassigned(db: DbClient, bookingId: string, mechanicUserId: string): Promise<void> {
    return this.emit(db, bookingId, { kind: 'MECHANIC_REMOVED' }, { mechanicUserId });
  }

  /** Cancelled. Whoever cancelled is not told; a mechanic who had the job is. */
  cancelled(db: DbClient, bookingId: string, args: { by: 'CUSTOMER' | 'ADMIN' | 'SYSTEM'; mechanicUserId?: string; reason?: string; exceptUserId?: string | null }): Promise<void> {
    return this.emit(
      db,
      bookingId,
      { kind: 'CANCELLED', by: args.by, reason: args.reason, hadMechanic: Boolean(args.mechanicUserId) },
      { mechanicUserId: args.mechanicUserId ?? null, exceptUserId: args.exceptUserId },
    );
  }

  /** The mechanic confirmed the visit with the customer (acceptance). */
  visitConfirmed(db: DbClient, bookingId: string): Promise<void> {
    return this.emit(db, bookingId, { kind: 'VISIT_CONFIRMED' });
  }

  /** The mechanic turned the job down. Only the admin team hears why. */
  async rejected(db: DbClient, bookingId: string, mechanicId: string, reason: string): Promise<void> {
    const mechanic = await db.mechanic.findUnique({ where: { id: mechanicId }, select: { fullName: true } });
    await this.emit(db, bookingId, { kind: 'JOB_REJECTED', reason }, { mechanicName: mechanic?.fullName ?? null });
  }

  /** A status move the customer follows: on the way, arrived, inspecting, working, finished. Other moves say nothing. */
  async stepped(db: DbClient, bookingId: string, to: BookingStatus): Promise<void> {
    const kind = (
      {
        [BookingStatus.EN_ROUTE]: 'EN_ROUTE',
        [BookingStatus.ARRIVED]: 'ARRIVED',
        [BookingStatus.INSPECTING]: 'INSPECTION_STARTED',
        [BookingStatus.IN_PROGRESS]: 'WORK_STARTED',
        [BookingStatus.COMPLETION_PENDING]: 'WORK_FINISHED',
      } as Partial<Record<BookingStatus, 'EN_ROUTE' | 'ARRIVED' | 'INSPECTION_STARTED' | 'WORK_STARTED' | 'WORK_FINISHED'>>
    )[to];
    if (kind) await this.emit(db, bookingId, { kind });
  }

  progress(db: DbClient, bookingId: string, note: string): Promise<void> {
    return this.emit(db, bookingId, { kind: 'PROGRESS_NOTE', note });
  }

  estimateSent(db: DbClient, bookingId: string, estimate: { total: string; extra: boolean; revision: number }): Promise<void> {
    return this.emit(db, bookingId, { kind: 'ESTIMATE_SENT', ...estimate });
  }

  estimateAnswered(db: DbClient, bookingId: string, answer: { approved: boolean; total: string; extra: boolean; reason?: string }): Promise<void> {
    return this.emit(db, bookingId, { kind: 'ESTIMATE_ANSWERED', ...answer });
  }

  partProposed(db: DbClient, bookingId: string, name: string, total: string): Promise<void> {
    return this.emit(db, bookingId, { kind: 'PART_PROPOSED', name, total });
  }

  partAnswered(db: DbClient, bookingId: string, approved: boolean, name: string): Promise<void> {
    return this.emit(db, bookingId, { kind: 'PART_ANSWERED', approved, name });
  }

  /** The job is complete: the customer is told what to pay (or that the team will be in touch about the bill). */
  completed(db: DbClient, bookingId: string, invoiceTotal: string | null): Promise<void> {
    return this.emit(db, bookingId, { kind: 'COMPLETED', invoiceTotal });
  }

  paymentReceived(db: DbClient, bookingId: string, amount: string, method: 'ONLINE' | 'CASH', exceptUserId?: string | null): Promise<void> {
    return this.emit(db, bookingId, { kind: 'PAYMENT_RECEIVED', amount, method }, { exceptUserId });
  }

  cashRecorded(db: DbClient, bookingId: string, amount: string, exceptUserId?: string | null): Promise<void> {
    return this.emit(db, bookingId, { kind: 'CASH_RECORDED', amount }, { exceptUserId });
  }

  cashRejected(db: DbClient, bookingId: string, amount: string, reason: string): Promise<void> {
    return this.emit(db, bookingId, { kind: 'CASH_REJECTED', amount, reason });
  }

  // ------------------------------------------------------------------------------------------------ plumbing

  private async emit(db: DbClient, bookingId: string, event: NotificationEvent, options: EmitOptions = {}): Promise<void> {
    const { facts, recipients } = await this.context(db, bookingId, options);
    const messages = compose(event, facts);
    if (messages.length === 0) return;

    const adminCache = new Map<AdminPermission, string[]>();
    const data = { bookingId, bookingNo: facts.bookingNo };
    const rows: { userId: string; type: string; title: string; body: string; data: typeof data }[] = [];
    const seen = new Set<string>(); // one notification per person per message type
    for (const message of messages) {
      for (const userId of await this.audience(db, message, recipients, options, adminCache)) {
        const key = `${userId} ${message.type}`;
        if (userId === options.exceptUserId || seen.has(key)) continue;
        seen.add(key);
        rows.push({ userId, type: message.type, title: message.title, body: message.body, data });
      }
    }
    await this.notifications.createMany(db, rows);
  }

  private async audience(db: DbClient, message: Message, recipients: Recipients, options: EmitOptions, adminCache: Map<AdminPermission, string[]>): Promise<string[]> {
    switch (message.audience) {
      case 'CUSTOMER':
        return [recipients.customerUserId];
      case 'MECHANIC': {
        const id = options.mechanicUserId !== undefined ? options.mechanicUserId : recipients.mechanicUserId;
        return id ? [id] : [];
      }
      case 'ADMIN': {
        const permission = message.permission ?? 'bookings.manage';
        let ids = adminCache.get(permission);
        if (!ids) {
          ids = await this.adminsWith(db, permission);
          adminCache.set(permission, ids);
        }
        return ids;
      }
    }
  }

  /** Active admins who hold the permission. A super admin holds every permission. */
  private async adminsWith(db: DbClient, permission: AdminPermission): Promise<string[]> {
    const admins = await db.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        deletedAt: null,
        OR: [
          { role: UserRole.SUPER_ADMIN },
          { role: UserRole.ADMIN, userAdminRoles: { some: { role: { adminRolePermissions: { some: { permissionKey: permission } } } } } },
        ],
      },
      select: { id: true },
    });
    return admins.map((a) => a.id);
  }

  /** The words about the booking, and the people it involves. */
  private async context(db: DbClient, bookingId: string, options: EmitOptions): Promise<{ facts: Facts; recipients: Recipients }> {
    const b = await db.booking.findUniqueOrThrow({
      where: { id: bookingId },
      select: {
        bookingNo: true,
        requestKind: true,
        scheduledStart: true,
        serviceAddress: true,
        timeSlot: { select: { label: true } },
        bookingServices: { select: { serviceNameSnapshot: true } },
        tractor: { select: { brandOther: true, modelOther: true, tractorModel: { select: { name: true, brand: { select: { name: true } } } } } },
        customer: { select: { userId: true } },
        currentMechanic: { select: { userId: true, fullName: true } },
      },
    });
    const offset = await this.settings.getInteger('business.utc_offset_minutes', db);
    const what = b.bookingServices.length > 0 ? b.bookingServices.map((s) => s.serviceNameSnapshot).join(', ') : REQUEST_KIND_LABEL[b.requestKind];
    const t = b.tractor;
    const tractor = `${t.tractorModel?.brand.name ?? t.brandOther ?? ''} ${t.tractorModel?.name ?? t.modelOther ?? ''}`.trim() || 'tractor';
    const when = b.scheduledStart ? `${localDate(b.scheduledStart, offset)}${b.timeSlot ? ` ${b.timeSlot.label}` : ''}` : null;
    return {
      facts: {
        bookingNo: b.bookingNo,
        summary: [what, tractor, when, b.serviceAddress].filter(Boolean).join(' · '),
        mechanicName: options.mechanicName !== undefined ? options.mechanicName : (b.currentMechanic?.fullName ?? null),
      },
      recipients: { customerUserId: b.customer.userId, mechanicUserId: b.currentMechanic?.userId ?? null },
    };
  }
}
