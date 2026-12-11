import { BookingStatus as S } from '../../generated/prisma/client.js';

/**
 * The customer-facing progress of a booking as 14 fixed stages (the product brief's list). It is DERIVED, never stored:
 * the facts that already exist (status history, job timestamps, estimates, invoice, payment) decide every stage, so the
 * customer, the mechanic and the admin always see the same picture and it can never disagree with the booking.
 *
 * A stage is
 *   done      it happened (`at` says when, if known)
 *   current   it is the one thing happening now
 *   upcoming  not yet
 *   skipped   it was optional and the job went past it (for example no inspection on a simple priced service)
 */
export type StageState = 'done' | 'current' | 'upcoming' | 'skipped';

export interface TrackerStage {
  key: string;
  label: string;
  state: StageState;
  at: string | null;
}

export interface Tracker {
  stages: TrackerStage[];
  /** Key of the stage in progress; null when the booking is finished or cancelled. */
  currentKey: string | null;
  cancelled: boolean;
}

export interface TrackerFacts {
  status: S;
  createdAt: Date;
  hasMechanic: boolean;
  /** Every status change, oldest first. */
  history: readonly { status: S; at: Date }[];
  mechanicConfirmedAt: Date | null;
  enRouteAt: Date | null;
  arrivedAt: Date | null;
  inspectionStartedAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  /** Status of the newest estimate the mechanic sent (null when none), and when the first was sent / the newest approved. */
  latestEstimateStatus: 'SENT' | 'APPROVED' | 'REJECTED' | null;
  firstEstimateSentAt: Date | null;
  firstEstimateApprovedAt: Date | null;
  hasInvoice: boolean;
  invoiceIssuedAt: Date | null;
  paid: boolean;
  paidAt: Date | null;
}

const STAGES: readonly { key: string; label: string; optional: boolean }[] = [
  { key: 'submitted', label: 'Request submitted', optional: false },
  { key: 'review', label: 'Under admin review', optional: false },
  { key: 'assigned', label: 'Mechanic assigned', optional: false },
  { key: 'confirmed', label: 'Mechanic confirmed', optional: true },
  { key: 'on_the_way', label: 'Mechanic on the way', optional: true },
  { key: 'reached', label: 'Mechanic reached', optional: false },
  { key: 'inspection', label: 'Inspection started', optional: true },
  { key: 'estimate', label: 'Estimate shared', optional: true },
  { key: 'approval', label: 'Customer approval pending', optional: true },
  { key: 'in_progress', label: 'Repair or service in progress', optional: false },
  { key: 'completed', label: 'Work completed', optional: false },
  { key: 'payment_pending', label: 'Payment pending', optional: true },
  { key: 'paid', label: 'Payment completed', optional: true },
  { key: 'closed', label: 'Booking closed', optional: false },
];

export const TRACKER_KEYS: readonly string[] = STAGES.map((s) => s.key);

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export function buildTracker(f: TrackerFacts): Tracker {
  const cancelled = f.status === S.CANCELLED;
  const reached = (status: S) => f.history.some((h) => h.status === status);
  const lastAt = (status: S): Date | null => [...f.history].reverse().find((h) => h.status === status)?.at ?? null;

  const finished = f.status === S.COMPLETED;
  const workStarted = f.startedAt !== null || reached(S.IN_PROGRESS);
  const workFinished = finished || reached(S.COMPLETION_PENDING);
  const arrived = f.arrivedAt !== null || reached(S.ARRIVED);
  const awaitingFinalCode = f.status === S.COMPLETION_PENDING;
  const noInvoiceAtEnd = finished && !f.hasInvoice;

  // Pass 1: what demonstrably happened.
  const at: Record<string, Date | null> = {
    submitted: f.createdAt,
    review: f.hasMechanic ? lastAt(S.ASSIGNED) : null,
    assigned: f.hasMechanic ? lastAt(S.ASSIGNED) : null,
    confirmed: f.mechanicConfirmedAt,
    on_the_way: f.enRouteAt,
    reached: arrived ? f.arrivedAt ?? lastAt(S.ARRIVED) : null,
    inspection: f.inspectionStartedAt,
    estimate: f.latestEstimateStatus === 'SENT' || f.latestEstimateStatus === 'APPROVED' ? f.firstEstimateSentAt : null,
    approval: f.firstEstimateApprovedAt,
    in_progress: workStarted && workFinished ? f.startedAt ?? lastAt(S.IN_PROGRESS) : null,
    completed: finished ? f.completedAt ?? lastAt(S.COMPLETED) : null,
    payment_pending: f.hasInvoice && f.paid ? f.invoiceIssuedAt : null,
    paid: f.paid ? f.paidAt : null,
    closed: finished && (f.paid || noInvoiceAtEnd) ? f.paidAt ?? f.completedAt ?? lastAt(S.COMPLETED) : null,
  };
  const done: Record<string, boolean> = {
    submitted: true,
    review: f.hasMechanic,
    assigned: f.hasMechanic,
    confirmed: f.mechanicConfirmedAt !== null,
    on_the_way: f.enRouteAt !== null,
    reached: arrived,
    inspection: f.inspectionStartedAt !== null,
    estimate: f.latestEstimateStatus === 'SENT' || f.latestEstimateStatus === 'APPROVED',
    approval: f.firstEstimateApprovedAt !== null,
    // Done only once the work is finished: while it is under way this is the stage in progress.
    in_progress: workStarted && workFinished,
    completed: finished,
    payment_pending: f.hasInvoice && f.paid,
    paid: f.paid,
    closed: finished && (f.paid || noInvoiceAtEnd),
  };

  // Pass 2: whatever lies behind the furthest stage reached was either implied (a mandatory step) or skipped (an optional one).
  const startedIdx = STAGES.findIndex((s) => s.key === 'in_progress');
  const furthest = Math.max(STAGES.reduce((acc, s, i) => (done[s.key] ? i : acc), 0), workStarted ? startedIdx : -1);
  const states: StageState[] = STAGES.map((s, i) => {
    if (done[s.key]) return 'done';
    if (i < furthest) return s.optional ? 'skipped' : 'done';
    if (noInvoiceAtEnd && (s.key === 'payment_pending' || s.key === 'paid')) return 'skipped';
    return 'upcoming';
  });

  // The stage in progress is the first one that is neither done nor skipped, unless the booking is over.
  let currentKey: string | null = null;
  if (!cancelled && !(finished && states.every((s) => s !== 'upcoming'))) {
    const i = states.findIndex((s) => s === 'upcoming');
    if (i >= 0) {
      states[i] = 'current';
      currentKey = STAGES[i]!.key;
    }
  }
  // Two moments the plain order gets wrong: waiting for the customer's final code is "Work completed" in progress, and
  // an invoice that exists but is unpaid is "Payment pending" in progress.
  if (!cancelled && awaitingFinalCode) {
    const completedIdx = STAGES.findIndex((s) => s.key === 'completed');
    for (let i = 0; i < states.length; i++) if (states[i] === 'current') states[i] = 'upcoming';
    states[completedIdx] = 'current';
    currentKey = 'completed';
  }
  if (!cancelled && finished && f.hasInvoice && !f.paid) {
    const idx = STAGES.findIndex((s) => s.key === 'payment_pending');
    for (let i = 0; i < states.length; i++) if (states[i] === 'current') states[i] = 'upcoming';
    states[idx] = 'current';
    currentKey = 'payment_pending';
  }

  return {
    cancelled,
    currentKey,
    stages: STAGES.map((s, i) => ({ key: s.key, label: s.label, state: states[i]!, at: states[i] === 'done' ? iso(at[s.key]) : null })),
  };
}
