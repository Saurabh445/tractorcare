/**
 * Who is told what when something happens to a booking. Pure on purpose: no database, no clock, so the rules about who
 * may learn what are one readable table of cases, and a test can check every one of them.
 *
 * Text is plain and short because it is read on a phone lock screen. Two things are never put in a message:
 *   - the completion code (a lock screen is not private enough for it: the customer opens the booking to read it), and
 *   - the reason a mechanic turned a job down (that stays between the mechanic and the admin team).
 */

export type Audience = 'CUSTOMER' | 'MECHANIC' | 'ADMIN';

/** The admin permission someone needs to be told (an admin without it is not a recipient). Super admins hold every one. */
export type AdminPermission = 'bookings.manage' | 'payments.read' | 'payments.manage';

export interface Message {
  audience: Audience;
  /** Only for the ADMIN audience. */
  permission?: AdminPermission;
  type: string;
  title: string;
  body: string;
}

export interface Facts {
  bookingNo: string;
  /** "Engine oil change · Mahindra 575 DI · 2026-12-10 Morning · Home farm" */
  summary: string;
  /** The mechanic on the job, when there is one. */
  mechanicName: string | null;
}

export type NotificationEvent =
  | { kind: 'BOOKING_PLACED' }
  | { kind: 'MECHANIC_ASSIGNED'; replaced: boolean; notifyMechanic: boolean }
  | { kind: 'MECHANIC_REMOVED' }
  | { kind: 'VISIT_CONFIRMED' }
  | { kind: 'JOB_REJECTED'; reason: string }
  | { kind: 'EN_ROUTE' }
  | { kind: 'ARRIVED' }
  | { kind: 'INSPECTION_STARTED' }
  | { kind: 'WORK_STARTED' }
  | { kind: 'WORK_FINISHED' }
  | { kind: 'PROGRESS_NOTE'; note: string }
  | { kind: 'ESTIMATE_SENT'; total: string; extra: boolean; revision: number }
  | { kind: 'ESTIMATE_ANSWERED'; approved: boolean; total: string; extra: boolean; reason?: string }
  | { kind: 'PART_PROPOSED'; name: string; total: string }
  | { kind: 'PART_ANSWERED'; approved: boolean; name: string }
  | { kind: 'COMPLETED'; invoiceTotal: string | null }
  | { kind: 'PAYMENT_RECEIVED'; amount: string; method: 'ONLINE' | 'CASH' }
  | { kind: 'CASH_RECORDED'; amount: string }
  | { kind: 'CASH_REJECTED'; amount: string; reason: string }
  | { kind: 'CANCELLED'; by: 'CUSTOMER' | 'ADMIN' | 'SYSTEM'; reason?: string; hadMechanic: boolean };

/** Every type a notification can have, so the apps can choose an icon and the tests can prove none is forgotten. */
export const NOTIFICATION_TYPES = [
  'NEW_BOOKING',
  'BOOKING_RECEIVED',
  'JOB_ASSIGNED',
  'MECHANIC_ASSIGNED',
  'JOB_REMOVED',
  'VISIT_CONFIRMED',
  'JOB_REJECTED',
  'JOB_EN_ROUTE',
  'JOB_ARRIVED',
  'INSPECTION_STARTED',
  'WORK_STARTED',
  'WORK_FINISHED',
  'PROGRESS_UPDATE',
  'ESTIMATE_SENT',
  'ESTIMATE_APPROVED',
  'ESTIMATE_DECLINED',
  'PART_PROPOSED',
  'PART_APPROVED',
  'PART_DECLINED',
  'JOB_COMPLETED',
  'PAYMENT_RECEIVED',
  'CASH_RECORDED',
  'CASH_REJECTED',
  'JOB_CANCELLED',
  'BOOKING_CANCELLED',
] as const;

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const rupees = (amount: string): string => `₹${amount}`;

export function compose(event: NotificationEvent, f: Facts): Message[] {
  const no = f.bookingNo;
  const who = f.mechanicName ?? 'Your mechanic';
  const customer = (type: string, title: string, body: string): Message => ({ audience: 'CUSTOMER', type, title, body });
  const mechanic = (type: string, title: string, body: string): Message => ({ audience: 'MECHANIC', type, title, body });
  const admin = (permission: AdminPermission, type: string, title: string, body: string): Message => ({ audience: 'ADMIN', permission, type, title, body });

  switch (event.kind) {
    case 'BOOKING_PLACED':
      return [
        admin('bookings.manage', 'NEW_BOOKING', `New request ${no}`, `${f.summary}. It needs a mechanic.`),
        customer('BOOKING_RECEIVED', `Request ${no} received`, `${f.summary}. Our team is choosing a mechanic and you will be told as soon as one is assigned.`),
      ];

    case 'MECHANIC_ASSIGNED': {
      const messages: Message[] = [];
      if (event.notifyMechanic) {
        messages.push(
          mechanic('JOB_ASSIGNED', event.replaced ? `Job ${no} is now yours` : `New job assigned: ${no}`, `${f.summary}. Open it, call the customer and confirm the visit.`),
        );
      }
      messages.push(
        event.replaced
          ? customer('MECHANIC_ASSIGNED', `Your mechanic for ${no} has changed`, `${who} will attend instead. ${f.summary}.`)
          : customer('MECHANIC_ASSIGNED', `${who} will attend ${no}`, `${f.summary}. They will call you to confirm the visit.`),
      );
      return messages;
    }

    case 'MECHANIC_REMOVED':
      return [mechanic('JOB_REMOVED', `Job ${no} was given to another mechanic`, `${f.summary}. You no longer need to attend it.`)];

    case 'VISIT_CONFIRMED':
      return [customer('VISIT_CONFIRMED', `${who} confirmed the visit for ${no}`, `${who} has accepted the job and will come as planned. ${f.summary}.`)];

    case 'JOB_REJECTED':
      // The reason is for the admin team only: the customer's timeline says just that the mechanic declined.
      return [admin('bookings.manage', 'JOB_REJECTED', `${who} turned down ${no}`, `Reason: ${clip(event.reason, 200)}. The job is back in the queue: choose another mechanic. ${f.summary}.`)];

    case 'EN_ROUTE':
      return [customer('JOB_EN_ROUTE', `${who} is on the way`, `${who} has set off for ${no}.`)];
    case 'ARRIVED':
      return [customer('JOB_ARRIVED', `${who} has arrived`, `${who} reached your tractor for ${no}.`)];
    case 'INSPECTION_STARTED':
      return [customer('INSPECTION_STARTED', `Inspection started for ${no}`, `${who} is looking at your tractor. If more work is needed you will get an estimate to approve.`)];
    case 'WORK_STARTED':
      return [customer('WORK_STARTED', `Work has started on ${no}`, `${who} has started the work.`)];
    case 'WORK_FINISHED':
      return [customer('WORK_FINISHED', `The work on ${no} is finished`, `Open the booking to see your 6-digit code. Give it to ${who} only when you are happy with the work.`)];
    case 'PROGRESS_NOTE':
      return [customer('PROGRESS_UPDATE', `Update on ${no}`, clip(event.note, 240))];

    case 'ESTIMATE_SENT':
      return [
        customer(
          'ESTIMATE_SENT',
          `Estimate ${rupees(event.total)} for ${no}`,
          `${!event.extra && event.revision <= 1 ? 'Inspection complete. ' : ''}${who} sent ${event.extra ? 'extra work' : event.revision > 1 ? 'a revised estimate' : 'an estimate'} for you to approve or decline.`,
        ),
      ];

    case 'ESTIMATE_ANSWERED':
      return event.approved
        ? [mechanic('ESTIMATE_APPROVED', `Estimate approved for ${no}`, `The customer approved ${rupees(event.total)}. ${event.extra ? 'Continue the work.' : 'You can start the work.'}`)]
        : [
            mechanic(
              'ESTIMATE_DECLINED',
              `Estimate declined for ${no}`,
              `The customer declined ${rupees(event.total)}${event.reason ? `: "${clip(event.reason, 160)}"` : ''}. ${event.extra ? 'Continue the agreed work.' : 'You can send a revised estimate.'}`,
            ),
          ];

    case 'PART_PROPOSED':
      return [customer('PART_PROPOSED', `${who} suggests an extra part`, `${clip(event.name, 80)} (${rupees(event.total)}) for ${no}. Approve or decline it.`)];
    case 'PART_ANSWERED':
      return [mechanic(event.approved ? 'PART_APPROVED' : 'PART_DECLINED', `Part ${event.approved ? 'approved' : 'declined'} for ${no}`, `The customer ${event.approved ? 'approved' : 'declined'} ${clip(event.name, 80)}.`)];

    case 'COMPLETED':
      return [
        customer(
          'JOB_COMPLETED',
          `${no} is complete`,
          event.invoiceTotal ? `Your invoice is ${rupees(event.invoiceTotal)}. Open the booking to pay.` : 'Thank you. Our team will contact you about the bill.',
        ),
      ];

    case 'PAYMENT_RECEIVED': {
      const how = event.method === 'CASH' ? 'in cash' : 'online';
      return [
        customer('PAYMENT_RECEIVED', `Payment received for ${no}`, `${rupees(event.amount)} received ${how}. Thank you.`),
        mechanic('PAYMENT_RECEIVED', `Payment received for ${no}`, `The customer's ${rupees(event.amount)} payment (${how}) is confirmed.`),
        admin('payments.read', 'PAYMENT_RECEIVED', `Payment received for ${no}`, `${rupees(event.amount)} ${how}.`),
      ];
    }
    case 'CASH_RECORDED':
      return [admin('payments.manage', 'CASH_RECORDED', `Cash payment waiting for you: ${no}`, `${who} says ${rupees(event.amount)} was paid in cash. Confirm or reject it.`)];
    case 'CASH_REJECTED':
      return [mechanic('CASH_REJECTED', `Cash payment not accepted for ${no}`, `The ${rupees(event.amount)} cash payment was rejected: ${clip(event.reason, 200)}. Contact the admin team.`)];

    case 'CANCELLED': {
      const messages: Message[] = [];
      const why = event.reason ? ` Reason: ${clip(event.reason, 200)}` : '';
      // Whoever cancelled already knows, so they are not told. The mechanic is told when they had the job.
      if (event.by !== 'CUSTOMER') messages.push(customer('BOOKING_CANCELLED', `${no} was cancelled`, `${event.by === 'ADMIN' ? 'Our team cancelled this booking.' : 'This booking was cancelled.'}${why}`));
      if (event.hadMechanic) messages.push(mechanic('JOB_CANCELLED', `Job ${no} was cancelled`, `${f.summary}.${why}`));
      if (event.by !== 'ADMIN') messages.push(admin('bookings.manage', 'BOOKING_CANCELLED', `${no} was cancelled`, `${event.by === 'CUSTOMER' ? 'The customer cancelled' : 'It was cancelled'}. ${f.summary}.${why}`));
      return messages;
    }
  }
}
