import { BookingStatus as S } from '../../generated/prisma/client.js';

/**
 * Every legal booking transition, in one place (docs/ARCHITECTURE.md §7.1). An illegal move is a 409 and a test,
 * never a silent update. Cancellation is allowed from any state before work starts (IN_PROGRESS).
 */
export const TRANSITIONS: Readonly<Record<S, readonly S[]>> = {
  // REQUESTED -> ASSIGNED is the manual path: an admin picks the mechanic straight from the new-request queue.
  [S.REQUESTED]: [S.SEARCHING, S.UNDER_REVIEW, S.ASSIGNED, S.CANCELLED],
  [S.UNDER_REVIEW]: [S.QUOTE_SENT, S.CANCELLED],
  [S.QUOTE_SENT]: [S.SEARCHING, S.CANCELLED],
  [S.SEARCHING]: [S.ASSIGNED, S.UNASSIGNED, S.CANCELLED],
  [S.UNASSIGNED]: [S.SEARCHING, S.CANCELLED],
  [S.ASSIGNED]: [S.SEARCHING, S.EN_ROUTE, S.CANCELLED],
  [S.EN_ROUTE]: [S.ARRIVED, S.SEARCHING, S.CANCELLED],
  // ARRIVED -> IN_PROGRESS is the shortcut for a priced service the mechanic can simply start; INSPECTING is the careful
  // path: look at the tractor, then send an estimate. INSPECTING -> IN_PROGRESS is only for a priced service that needs
  // nothing extra; every other way out of INSPECTING goes through the customer's answer (AWAITING_APPROVAL).
  [S.ARRIVED]: [S.IN_PROGRESS, S.INSPECTING, S.CANCELLED],
  [S.INSPECTING]: [S.AWAITING_APPROVAL, S.IN_PROGRESS, S.CANCELLED],
  [S.IN_PROGRESS]: [S.AWAITING_APPROVAL, S.COMPLETION_PENDING],
  // A declined first estimate goes back to INSPECTING (no work has started); a declined extra goes back to IN_PROGRESS.
  // CANCELLED is only legal here while no work has started (an unanswered first estimate must not trap the booking and
  // the mechanic): BookingsService.cancel refuses it once the job has a start time.
  [S.AWAITING_APPROVAL]: [S.IN_PROGRESS, S.INSPECTING, S.CANCELLED],
  [S.COMPLETION_PENDING]: [S.COMPLETED, S.IN_PROGRESS],
  [S.COMPLETED]: [],
  [S.CANCELLED]: [],
};

export const canTransition = (from: S, to: S): boolean => TRANSITIONS[from].includes(to);

/** States in which a customer or admin may still cancel. */
export const CANCELLABLE: readonly S[] = Object.values(S).filter((s) => canTransition(s, S.CANCELLED));

/** States in which a booking is still waiting for a mechanic: the admin's "needs a mechanic" queue. */
export const NEEDS_MECHANIC: readonly S[] = [S.REQUESTED, S.SEARCHING, S.UNASSIGNED];

/** States in which a mechanic is on the job and the customer's contact details are released to them. */
export const MECHANIC_ACTIVE: readonly S[] = [
  S.ASSIGNED,
  S.EN_ROUTE,
  S.ARRIVED,
  S.INSPECTING,
  S.IN_PROGRESS,
  S.AWAITING_APPROVAL,
  S.COMPLETION_PENDING,
];
