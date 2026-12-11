import { BookingStatus as S } from '../../generated/prisma/client.js';
import { CANCELLABLE, canTransition, MECHANIC_ACTIVE, NEEDS_MECHANIC, TRANSITIONS } from './booking-state.js';

describe('booking state machine', () => {
  it('has a rule for every status', () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual(Object.values(S).sort());
  });

  it('allows the happy path, step by step', () => {
    const path = [S.REQUESTED, S.SEARCHING, S.ASSIGNED, S.EN_ROUTE, S.ARRIVED, S.IN_PROGRESS, S.COMPLETION_PENDING, S.COMPLETED];
    for (let i = 0; i < path.length - 1; i++) expect(canTransition(path[i]!, path[i + 1]!)).toBe(true);
  });

  it('never skips a step', () => {
    expect(canTransition(S.SEARCHING, S.IN_PROGRESS)).toBe(false);
    expect(canTransition(S.ASSIGNED, S.ARRIVED)).toBe(false);
    expect(canTransition(S.IN_PROGRESS, S.COMPLETED)).toBe(false);
    expect(canTransition(S.REQUESTED, S.EN_ROUTE)).toBe(false);
    expect(canTransition(S.UNASSIGNED, S.ASSIGNED)).toBe(false);
  });

  it('lets an admin assign a mechanic straight from a new request (the manual path)', () => {
    expect(canTransition(S.REQUESTED, S.ASSIGNED)).toBe(true);
    expect([...NEEDS_MECHANIC].sort()).toEqual([S.REQUESTED, S.SEARCHING, S.UNASSIGNED].sort());
    for (const s of NEEDS_MECHANIC) expect(MECHANIC_ACTIVE).not.toContain(s);
  });

  it('has an inspection path: look first, send an estimate, and go back if the customer declines it', () => {
    const path = [S.ARRIVED, S.INSPECTING, S.AWAITING_APPROVAL, S.IN_PROGRESS, S.COMPLETION_PENDING, S.COMPLETED];
    for (let i = 0; i < path.length - 1; i++) expect(canTransition(path[i]!, path[i + 1]!)).toBe(true);
    expect(canTransition(S.AWAITING_APPROVAL, S.INSPECTING)).toBe(true); // first estimate declined: no work has started
    expect(canTransition(S.INSPECTING, S.IN_PROGRESS)).toBe(true); // a priced service that needs nothing extra
    expect(canTransition(S.INSPECTING, S.COMPLETION_PENDING)).toBe(false);
    // Waiting on the customer's first estimate must not trap the booking; the service refuses it once work has started.
    expect(canTransition(S.AWAITING_APPROVAL, S.CANCELLED)).toBe(true);
    expect(MECHANIC_ACTIVE).toContain(S.INSPECTING);
  });

  it('treats COMPLETED and CANCELLED as final', () => {
    expect(TRANSITIONS[S.COMPLETED]).toEqual([]);
    expect(TRANSITIONS[S.CANCELLED]).toEqual([]);
  });

  it('allows cancelling only before work starts (AWAITING_APPROVAL is further limited by the service: no start time)', () => {
    expect([...CANCELLABLE].sort()).toEqual(
      [S.REQUESTED, S.UNDER_REVIEW, S.QUOTE_SENT, S.SEARCHING, S.UNASSIGNED, S.ASSIGNED, S.EN_ROUTE, S.ARRIVED, S.INSPECTING, S.AWAITING_APPROVAL].sort(),
    );
    for (const s of [S.IN_PROGRESS, S.COMPLETION_PENDING, S.COMPLETED]) {
      expect(canTransition(s, S.CANCELLED)).toBe(false);
    }
  });

  it('lets a job be taken back to the pool before work starts, and approvals return to work', () => {
    expect(canTransition(S.ASSIGNED, S.SEARCHING)).toBe(true);
    expect(canTransition(S.AWAITING_APPROVAL, S.IN_PROGRESS)).toBe(true);
    expect(canTransition(S.IN_PROGRESS, S.SEARCHING)).toBe(false);
  });

  it('releases customer details to the mechanic only while the job is theirs and live', () => {
    expect(MECHANIC_ACTIVE).toContain(S.ASSIGNED);
    expect(MECHANIC_ACTIVE).not.toContain(S.SEARCHING);
    expect(MECHANIC_ACTIVE).not.toContain(S.COMPLETED);
    expect(MECHANIC_ACTIVE).not.toContain(S.CANCELLED);
  });
});
