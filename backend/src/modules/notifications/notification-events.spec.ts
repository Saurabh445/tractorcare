import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES, compose, type Audience, type NotificationEvent } from './notification-events.js';

const facts = { bookingNo: 'BK-2026-000042', summary: 'Engine oil change · Mahindra 575 DI · 2026-12-10 Morning · Home farm', mechanicName: 'Suresh Meena' };
const audiences = (event: NotificationEvent, f = facts): Audience[] => compose(event, f).map((m) => m.audience).sort();

const EVERY_EVENT: NotificationEvent[] = [
  { kind: 'BOOKING_PLACED' },
  { kind: 'MECHANIC_ASSIGNED', replaced: false, notifyMechanic: true },
  { kind: 'MECHANIC_ASSIGNED', replaced: true, notifyMechanic: true },
  { kind: 'MECHANIC_REMOVED' },
  { kind: 'VISIT_CONFIRMED' },
  { kind: 'JOB_REJECTED', reason: 'My tractor broke down' },
  { kind: 'EN_ROUTE' },
  { kind: 'ARRIVED' },
  { kind: 'INSPECTION_STARTED' },
  { kind: 'WORK_STARTED' },
  { kind: 'WORK_FINISHED' },
  { kind: 'PROGRESS_NOTE', note: 'Drained the old oil.' },
  { kind: 'ESTIMATE_SENT', total: '2450.00', extra: false, revision: 1 },
  { kind: 'ESTIMATE_ANSWERED', approved: true, total: '2450.00', extra: false },
  { kind: 'ESTIMATE_ANSWERED', approved: false, total: '2450.00', extra: false, reason: 'Too expensive' },
  { kind: 'PART_PROPOSED', name: 'Air filter', total: '350.00' },
  { kind: 'PART_ANSWERED', approved: true, name: 'Air filter' },
  { kind: 'PART_ANSWERED', approved: false, name: 'Air filter' },
  { kind: 'COMPLETED', invoiceTotal: '1800.00' },
  { kind: 'PAYMENT_RECEIVED', amount: '1800.00', method: 'ONLINE' },
  { kind: 'CASH_RECORDED', amount: '1800.00' },
  { kind: 'CASH_REJECTED', amount: '1800.00', reason: 'Amount does not match' },
  { kind: 'CANCELLED', by: 'CUSTOMER', hadMechanic: true },
  { kind: 'CANCELLED', by: 'ADMIN', hadMechanic: true },
];

describe('who is told when something happens to a booking', () => {
  it('every event tells somebody, with a known type and text short enough for a lock screen', () => {
    for (const event of EVERY_EVENT) {
      const messages = compose(event, facts);
      expect(messages.length, JSON.stringify(event)).toBeGreaterThan(0);
      for (const m of messages) {
        expect(NOTIFICATION_TYPES, `${m.type} is not in the list the apps use for icons`).toContain(m.type);
        expect(m.title.length, m.title).toBeLessThanOrEqual(90);
        expect(m.body.length, m.body).toBeLessThanOrEqual(420);
        expect(m.title.trim()).not.toBe('');
        expect(m.body.trim()).not.toBe('');
      }
    }
  });

  it('every type in the list is produced by some event, so none is dead', () => {
    const produced = new Set(
      [
        ...EVERY_EVENT,
        { kind: 'CANCELLED', by: 'SYSTEM', hadMechanic: true } satisfies NotificationEvent,
      ].flatMap((e) => compose(e, facts).map((m) => m.type)),
    );
    expect([...NOTIFICATION_TYPES].filter((t) => !produced.has(t))).toEqual([]);
  });

  it('the ten events in the brief reach the right people', () => {
    // new booking and booking confirmation
    expect(audiences({ kind: 'BOOKING_PLACED' })).toEqual(['ADMIN', 'CUSTOMER']);
    // mechanic assignment: the mechanic and the customer
    expect(audiences({ kind: 'MECHANIC_ASSIGNED', replaced: false, notifyMechanic: true })).toEqual(['CUSTOMER', 'MECHANIC']);
    // acceptance (the mechanic confirms the visit) is for the customer; rejection is for the admin team
    expect(audiences({ kind: 'VISIT_CONFIRMED' })).toEqual(['CUSTOMER']);
    expect(audiences({ kind: 'JOB_REJECTED', reason: 'x' })).toEqual(['ADMIN']);
    // estimate submission goes to the customer, their answer to the mechanic
    expect(audiences({ kind: 'ESTIMATE_SENT', total: '1.00', extra: false, revision: 1 })).toEqual(['CUSTOMER']);
    expect(audiences({ kind: 'ESTIMATE_ANSWERED', approved: true, total: '1.00', extra: false })).toEqual(['MECHANIC']);
    // service progress goes to the customer
    for (const kind of ['EN_ROUTE', 'ARRIVED', 'INSPECTION_STARTED', 'WORK_STARTED', 'WORK_FINISHED'] as const) expect(audiences({ kind })).toEqual(['CUSTOMER']);
    expect(audiences({ kind: 'PROGRESS_NOTE', note: 'x' })).toEqual(['CUSTOMER']);
    // payment confirmation: all three; completion: the customer
    expect(audiences({ kind: 'PAYMENT_RECEIVED', amount: '1.00', method: 'CASH' })).toEqual(['ADMIN', 'CUSTOMER', 'MECHANIC']);
    expect(audiences({ kind: 'COMPLETED', invoiceTotal: '1.00' })).toEqual(['CUSTOMER']);
  });

  it('the reason a mechanic turned a job down reaches the admin team and nobody else', () => {
    const reason = 'My tractor broke down';
    const messages = compose({ kind: 'JOB_REJECTED', reason }, facts);
    expect(messages.map((m) => m.audience)).toEqual(['ADMIN']);
    expect(messages[0]!.body).toContain(reason);
    // and nothing the customer is told for the same job mentions it
    for (const event of EVERY_EVENT) {
      for (const m of compose(event, facts).filter((x) => x.audience === 'CUSTOMER')) expect(`${m.title} ${m.body}`).not.toContain(reason);
    }
  });

  it('the finished-work message points the customer to the app for the code and never contains one', () => {
    const [m] = compose({ kind: 'WORK_FINISHED' }, facts);
    expect(m!.audience).toBe('CUSTOMER');
    expect(m!.body).toContain('Open the booking');
    const withoutBookingNumber = `${m!.title} ${m!.body}`.replaceAll(facts.bookingNo, '');
    expect(withoutBookingNumber).not.toMatch(/\b\d{6}\b/); // "6-digit" is a description, not a code
  });

  it('whoever cancelled is not told, and a mechanic is told only when they had the job', () => {
    expect(audiences({ kind: 'CANCELLED', by: 'CUSTOMER', hadMechanic: true })).toEqual(['ADMIN', 'MECHANIC']);
    expect(audiences({ kind: 'CANCELLED', by: 'CUSTOMER', hadMechanic: false })).toEqual(['ADMIN']);
    expect(audiences({ kind: 'CANCELLED', by: 'ADMIN', hadMechanic: true })).toEqual(['CUSTOMER', 'MECHANIC']);
    expect(audiences({ kind: 'CANCELLED', by: 'ADMIN', hadMechanic: false })).toEqual(['CUSTOMER']);
    expect(audiences({ kind: 'CANCELLED', by: 'SYSTEM', hadMechanic: false })).toEqual(['ADMIN', 'CUSTOMER']);
  });

  it('a replaced mechanic is told by its own message; a re-assignment tells the customer who is coming instead', () => {
    const [swap] = compose({ kind: 'MECHANIC_ASSIGNED', replaced: true, notifyMechanic: false }, facts);
    expect(swap!.audience).toBe('CUSTOMER');
    expect(swap!.title).toBe('Your mechanic for BK-2026-000042 has changed');
    expect(swap!.body).toContain('Suresh Meena will attend instead');
    expect(compose({ kind: 'MECHANIC_REMOVED' }, facts).map((m) => [m.audience, m.type])).toEqual([['MECHANIC', 'JOB_REMOVED']]);
  });

  it('keeps the wording the mechanic app and its tests already rely on', () => {
    const assigned = compose({ kind: 'MECHANIC_ASSIGNED', replaced: false, notifyMechanic: true }, facts).find((m) => m.audience === 'MECHANIC')!;
    expect(assigned.type).toBe('JOB_ASSIGNED');
    expect(assigned.title).toBe('New job assigned: BK-2026-000042');
    const cancelled = compose({ kind: 'CANCELLED', by: 'ADMIN', reason: 'Customer called', hadMechanic: true }, facts).find((m) => m.audience === 'MECHANIC')!;
    expect(cancelled.type).toBe('JOB_CANCELLED');
    expect(cancelled.title).toBe('Job BK-2026-000042 was cancelled');
    expect(cancelled.body).toBe(`${facts.summary}. Reason: Customer called`);
  });

  it('only admin messages name a permission, and every one names one', () => {
    for (const event of EVERY_EVENT) {
      for (const m of compose(event, facts)) {
        if (m.audience === 'ADMIN') expect(m.permission, `${m.type} for admins needs a permission`).toBeDefined();
        else expect(m.permission).toBeUndefined();
      }
    }
  });

  it('long free text is cut, not allowed to flood a notification', () => {
    const long = 'word '.repeat(200);
    const [m] = compose({ kind: 'PROGRESS_NOTE', note: long }, facts);
    expect(m!.body.length).toBeLessThanOrEqual(240);
    expect(m!.body.endsWith('…')).toBe(true);
    const [short] = compose({ kind: 'PROGRESS_NOTE', note: 'Done.' }, facts);
    expect(short!.body).toBe('Done.');
  });

  it('says "Your mechanic" when no name is known, instead of "null"', () => {
    for (const event of EVERY_EVENT) {
      for (const m of compose(event, { ...facts, mechanicName: null })) expect(`${m.title} ${m.body}`).not.toMatch(/null|undefined/);
    }
    expect(compose({ kind: 'EN_ROUTE' }, { ...facts, mechanicName: null })[0]!.title).toBe('Your mechanic is on the way');
  });

  it('an estimate message says whether it is the first, a revision, or extra work, and what it totals', () => {
    const first = compose({ kind: 'ESTIMATE_SENT', total: '2450.00', extra: false, revision: 1 }, facts)[0]!;
    expect(first.title).toBe('Estimate ₹2450.00 for BK-2026-000042');
    expect(first.body).toContain('an estimate');
    expect(compose({ kind: 'ESTIMATE_SENT', total: '1800.00', extra: false, revision: 2 }, facts)[0]!.body).toContain('a revised estimate');
    expect(compose({ kind: 'ESTIMATE_SENT', total: '300.00', extra: true, revision: 1 }, facts)[0]!.body).toContain('extra work');
    const declined = compose({ kind: 'ESTIMATE_ANSWERED', approved: false, total: '2450.00', extra: false, reason: 'Too expensive' }, facts)[0]!;
    expect(declined.body).toContain('"Too expensive"');
    expect(declined.body).toContain('revised estimate');
    expect(compose({ kind: 'ESTIMATE_ANSWERED', approved: false, total: '300.00', extra: true }, facts)[0]!.body).toContain('Continue the agreed work');
  });
});
