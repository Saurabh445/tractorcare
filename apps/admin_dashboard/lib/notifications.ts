import type { Tone } from '@/lib/format';

/** One notification as the API sends it (`GET /me/notifications`). */
export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  data: { bookingId?: string; bookingNo?: string } | null;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationFeed {
  unreadCount: number;
  items: AppNotification[];
}

/**
 * How serious a notification looks in the list. Only the kinds an admin can receive are listed; any other type (a newer
 * server, or a kind meant for the apps) is simply neutral, never an error.
 */
export function notificationTone(type: string): Tone {
  switch (type) {
    case 'NEW_BOOKING':
      return 'info';
    case 'PAYMENT_RECEIVED':
      return 'success';
    case 'JOB_REJECTED':
    case 'CASH_RECORDED':
    case 'BOOKING_CANCELLED':
      return 'warning';
    default:
      return 'neutral';
  }
}

/** A short label for the kind, shown beside the title so a long list can be scanned. */
export function notificationKind(type: string): string {
  switch (type) {
    case 'NEW_BOOKING':
      return 'New request';
    case 'PAYMENT_RECEIVED':
      return 'Payment';
    case 'JOB_REJECTED':
      return 'Mechanic declined';
    case 'CASH_RECORDED':
      return 'Cash to confirm';
    case 'BOOKING_CANCELLED':
      return 'Cancelled';
    default:
      return 'Update';
  }
}

/** The page a notification leads to, or null when it is not about a booking. */
export function notificationLink(n: Pick<AppNotification, 'data'>): string | null {
  const id = n.data?.bookingId;
  return id ? `/bookings/${id}` : null;
}
