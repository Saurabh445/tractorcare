import { BookingStatus as S } from '../../generated/prisma/client.js';
import { buildTracker, TRACKER_KEYS, type TrackerFacts } from './booking-tracker.js';

const t = (n: number) => new Date(Date.UTC(2026, 11, 10, 8, n));

function facts(over: Partial<TrackerFacts> & { path?: S[] } = {}): TrackerFacts {
  const { path, ...rest } = over;
  const status = rest.status ?? S.REQUESTED;
  return {
    status,
    createdAt: t(0),
    hasMechanic: false,
    history: (path ?? [S.REQUESTED]).map((s, i) => ({ status: s, at: t(i) })),
    mechanicConfirmedAt: null,
    enRouteAt: null,
    arrivedAt: null,
    inspectionStartedAt: null,
    startedAt: null,
    completedAt: null,
    latestEstimateStatus: null,
    firstEstimateSentAt: null,
    firstEstimateApprovedAt: null,
    hasInvoice: false,
    invoiceIssuedAt: null,
    paid: false,
    paidAt: null,
    ...rest,
  };
}

const states = (f: TrackerFacts) => Object.fromEntries(buildTracker(f).stages.map((s) => [s.key, s.state]));

describe('booking tracker', () => {
  it('always has the 14 stages of the brief, in order', () => {
    expect(TRACKER_KEYS).toEqual([
      'submitted', 'review', 'assigned', 'confirmed', 'on_the_way', 'reached', 'inspection', 'estimate',
      'approval', 'in_progress', 'completed', 'payment_pending', 'paid', 'closed',
    ]);
    expect(buildTracker(facts()).stages.map((s) => s.label)).toEqual([
      'Request submitted', 'Under admin review', 'Mechanic assigned', 'Mechanic confirmed', 'Mechanic on the way', 'Mechanic reached',
      'Inspection started', 'Estimate shared', 'Customer approval pending', 'Repair or service in progress', 'Work completed',
      'Payment pending', 'Payment completed', 'Booking closed',
    ]);
  });

  it('a new request is waiting for the admin', () => {
    const tr = buildTracker(facts());
    expect(tr.currentKey).toBe('review');
    expect(tr.stages[0]).toMatchObject({ key: 'submitted', state: 'done', at: t(0).toISOString() });
    expect(tr.stages.slice(2).every((s) => s.state === 'upcoming')).toBe(true);
  });

  it('once a mechanic is assigned, the next thing is their confirmation', () => {
    const f = facts({ status: S.ASSIGNED, hasMechanic: true, path: [S.REQUESTED, S.ASSIGNED] });
    const tr = buildTracker(f);
    expect(states(f)).toMatchObject({ review: 'done', assigned: 'done', confirmed: 'current' });
    expect(tr.currentKey).toBe('confirmed');
    expect(tr.stages.find((s) => s.key === 'assigned')!.at).toBe(t(1).toISOString());
  });

  it('goes back to "under admin review" when the mechanic turns the job down', () => {
    const f = facts({ status: S.SEARCHING, hasMechanic: false, path: [S.REQUESTED, S.ASSIGNED, S.SEARCHING] });
    expect(buildTracker(f).currentKey).toBe('review');
    expect(states(f).assigned).toBe('upcoming');
  });

  it('shows the inspection path with an estimate waiting for the customer', () => {
    const f = facts({
      status: S.AWAITING_APPROVAL,
      hasMechanic: true,
      path: [S.REQUESTED, S.ASSIGNED, S.EN_ROUTE, S.ARRIVED, S.INSPECTING, S.AWAITING_APPROVAL],
      mechanicConfirmedAt: t(2),
      enRouteAt: t(3),
      arrivedAt: t(4),
      inspectionStartedAt: t(5),
      latestEstimateStatus: 'SENT',
      firstEstimateSentAt: t(6),
    });
    expect(states(f)).toMatchObject({ confirmed: 'done', on_the_way: 'done', reached: 'done', inspection: 'done', estimate: 'done', approval: 'current', in_progress: 'upcoming' });
    expect(buildTracker(f).currentKey).toBe('approval');
  });

  it('a declined estimate sends the job back to "estimate shared" until the mechanic revises it', () => {
    const f = facts({
      status: S.INSPECTING,
      hasMechanic: true,
      path: [S.REQUESTED, S.ASSIGNED, S.ARRIVED, S.INSPECTING, S.AWAITING_APPROVAL, S.INSPECTING],
      arrivedAt: t(3),
      inspectionStartedAt: t(4),
      latestEstimateStatus: 'REJECTED',
      firstEstimateSentAt: t(5),
    });
    expect(buildTracker(f).currentKey).toBe('estimate');
    expect(states(f).approval).toBe('upcoming');
  });

  it('while approved work is under way, "in progress" is the stage in progress', () => {
    const f = facts({
      status: S.IN_PROGRESS,
      hasMechanic: true,
      path: [S.REQUESTED, S.ASSIGNED, S.ARRIVED, S.INSPECTING, S.AWAITING_APPROVAL, S.IN_PROGRESS],
      arrivedAt: t(3),
      inspectionStartedAt: t(4),
      latestEstimateStatus: 'APPROVED',
      firstEstimateSentAt: t(5),
      firstEstimateApprovedAt: t(6),
      startedAt: t(6),
    });
    expect(states(f)).toMatchObject({ inspection: 'done', estimate: 'done', approval: 'done', in_progress: 'current', completed: 'upcoming' });
  });

  it('marks what a simple priced service never needed as skipped, not done', () => {
    const f = facts({ status: S.IN_PROGRESS, hasMechanic: true, path: [S.REQUESTED, S.ASSIGNED, S.ARRIVED, S.IN_PROGRESS], arrivedAt: t(2), startedAt: t(3) });
    const s = states(f);
    expect(s).toMatchObject({ confirmed: 'skipped', on_the_way: 'skipped', inspection: 'skipped', estimate: 'skipped', approval: 'skipped', reached: 'done', in_progress: 'current' });
    expect(buildTracker(f).currentKey).toBe('in_progress');
  });

  it('waiting for the customer\'s completion code is "work completed" in progress', () => {
    const f = facts({ status: S.COMPLETION_PENDING, hasMechanic: true, path: [S.REQUESTED, S.ASSIGNED, S.ARRIVED, S.IN_PROGRESS, S.COMPLETION_PENDING], arrivedAt: t(2), startedAt: t(3) });
    expect(states(f)).toMatchObject({ in_progress: 'done', completed: 'current' });
  });

  it('after the work, an unpaid invoice is "payment pending", and paying closes the booking', () => {
    const base = { status: S.COMPLETED, hasMechanic: true, path: [S.REQUESTED, S.ASSIGNED, S.ARRIVED, S.IN_PROGRESS, S.COMPLETION_PENDING, S.COMPLETED], arrivedAt: t(2), startedAt: t(3), completedAt: t(5), hasInvoice: true, invoiceIssuedAt: t(5) };
    const unpaid = facts(base);
    expect(buildTracker(unpaid).currentKey).toBe('payment_pending');
    expect(states(unpaid)).toMatchObject({ completed: 'done', paid: 'upcoming', closed: 'upcoming' });

    const paid = facts({ ...base, paid: true, paidAt: t(7) });
    const tr = buildTracker(paid);
    expect(tr.currentKey).toBeNull();
    expect(tr.stages.filter((s) => s.state === 'skipped').map((s) => s.key)).toEqual(['confirmed', 'on_the_way', 'inspection', 'estimate', 'approval']);
    expect(states(paid)).toMatchObject({ payment_pending: 'done', paid: 'done', closed: 'done' });
    expect(tr.stages.find((s) => s.key === 'paid')!.at).toBe(t(7).toISOString());
  });

  it('a finished job with no invoice has no payment stages and is simply closed', () => {
    const f = facts({ status: S.COMPLETED, hasMechanic: true, path: [S.REQUESTED, S.ASSIGNED, S.ARRIVED, S.IN_PROGRESS, S.COMPLETION_PENDING, S.COMPLETED], arrivedAt: t(2), startedAt: t(3), completedAt: t(5) });
    expect(states(f)).toMatchObject({ payment_pending: 'skipped', paid: 'skipped', closed: 'done' });
    expect(buildTracker(f).currentKey).toBeNull();
  });

  it('a cancelled booking keeps what happened, marks nothing as current, and says so', () => {
    const f = facts({ status: S.CANCELLED, hasMechanic: true, path: [S.REQUESTED, S.ASSIGNED, S.CANCELLED], mechanicConfirmedAt: t(2) });
    const tr = buildTracker(f);
    expect(tr.cancelled).toBe(true);
    expect(tr.currentKey).toBeNull();
    expect(states(f)).toMatchObject({ submitted: 'done', assigned: 'done', confirmed: 'done', reached: 'upcoming' });
  });
});
