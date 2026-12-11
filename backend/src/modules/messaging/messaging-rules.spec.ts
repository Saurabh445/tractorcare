import type { Reminder } from '../tractor-intelligence/reminders.js';
import {
  campaignProblems,
  categoryOfTask,
  dedupeKey,
  dueKeyOf,
  isEmptyAudience,
  maintenanceKey,
  nextMaintenance,
  nextMaintenanceMessage,
  nextRunAfter,
  personalise,
  reminderMessage,
  tractorFilterWhere,
  type CampaignDraft,
} from './messaging-rules.js';

const reminder = (over: Partial<Reminder> = {}): Reminder => ({
  task: 'ENGINE_OIL_CHANGE',
  label: 'Engine oil change',
  intervalHoursMin: 250,
  intervalHoursMax: 300,
  intervalMonths: null,
  source: 'Oil and coolant chart',
  verified: false,
  lastServiceHours: 1000,
  lastServiceOn: '2026-06-01',
  dueAtHours: 1250,
  dueOn: null,
  hoursRemaining: -10,
  status: 'DUE',
  ...over,
});

const draft = (over: Partial<CampaignDraft> = {}): CampaignDraft => ({
  kind: 'CUSTOM',
  category: 'ANNOUNCEMENT',
  title: 'Service camp on Sunday',
  body: 'Free check-up at the mandi.',
  action: 'NONE',
  basis: 'MANUAL',
  audience: { allCustomers: true },
  ...over,
});
const now = new Date('2026-12-11T10:00:00Z');
const facts = { now, partVerified: null, scheduleVerified: null };

describe('audience', () => {
  it('an audience with nothing chosen is empty, and is refused', () => {
    expect(isEmptyAudience({})).toBe(true);
    expect(isEmptyAudience({ customerIds: [] })).toBe(true);
    expect(isEmptyAudience({ hpMin: 30 })).toBe(false);
    expect(campaignProblems(draft({ audience: {} }), facts)).toContainEqual(expect.stringContaining('Choose who receives it'));
  });

  it('filters by brand, model, variant, horsepower and year, and always only live tractors of active customers', () => {
    const where = tractorFilterWhere({ brandIds: ['b'], modelIds: ['m'], variantIds: ['v'], hpMin: 40, hpMax: 50, yearFrom: 2015, yearTo: 2020 });
    const and = (where.AND as object[]).map((x) => JSON.stringify(x));
    expect(and[0]).toBe(JSON.stringify({ deletedAt: null }));
    expect(and[1]).toContain('"status":"ACTIVE"');
    expect(and).toContain(JSON.stringify({ tractorModel: { brandId: { in: ['b'] } } }));
    expect(and).toContain(JSON.stringify({ tractorModelId: { in: ['m'] } }));
    expect(and).toContain(JSON.stringify({ tractorVariantId: { in: ['v'] } }));
    // Horsepower: the model's figure, or the variant's engine figure when the model has none.
    expect(and.find((s) => s.includes('horsepower'))).toBe(JSON.stringify({ OR: [{ tractorModel: { horsepower: { gte: 40, lte: 50 } } }, { tractorModel: { horsepower: null }, tractorVariant: { spec: { engineHp: { gte: 40, lte: 50 } } } }] }));
    // Year: manufacturing year, or the purchase year when that is all the customer gave.
    expect(and.find((s) => s.includes('manufacturingYear'))).toBe(JSON.stringify({ OR: [{ manufacturingYear: { gte: 2015, lte: 2020 } }, { manufacturingYear: null, purchaseYear: { gte: 2015, lte: 2020 } }] }));
  });
});

describe('dedupe keys: nothing is sent twice', () => {
  it('the same maintenance due point has one key, whether the scan or an admin recommendation sends it', () => {
    const fromCampaign = dedupeKey({ campaignId: 'c1', run: 3, kind: 'RECOMMENDATION', tractorId: 't1', task: 'ENGINE_OIL_CHANGE', dueKey: 'h1250' });
    expect(fromCampaign).toBe(maintenanceKey('t1', 'ENGINE_OIL_CHANGE', 'h1250'));
    expect(dedupeKey({ campaignId: 'c2', run: 1, kind: 'RECOMMENDATION', tractorId: 't1', task: 'ENGINE_OIL_CHANGE', dueKey: 'h1250' })).toBe(fromCampaign);
  });

  it('a new due point (after a service) is a new key', () => {
    expect(maintenanceKey('t1', 'ENGINE_OIL_CHANGE', 'h1250')).not.toBe(maintenanceKey('t1', 'ENGINE_OIL_CHANGE', 'h1500'));
  });

  it('a custom message is once per person per run; a recommendation once per tractor per run', () => {
    expect(dedupeKey({ campaignId: 'c', run: 1, kind: 'CUSTOM', tractorId: 't', task: null, dueKey: null })).toBe('c:c:1');
    expect(dedupeKey({ campaignId: 'c', run: 2, kind: 'CUSTOM', tractorId: null, task: null, dueKey: null })).toBe('c:c:2');
    expect(dedupeKey({ campaignId: 'c', run: 1, kind: 'RECOMMENDATION', tractorId: 't', task: null, dueKey: null })).toBe('c:c:1:t');
    // A job with no computable due point falls back to the campaign key.
    expect(dedupeKey({ campaignId: 'c', run: 1, kind: 'RECOMMENDATION', tractorId: 't', task: 'COOLANT', dueKey: null })).toBe('c:c:1:t');
  });

  it('the due key prefers hours, then the date, and is null when neither is known', () => {
    expect(dueKeyOf({ dueAtHours: 1250, dueOn: '2027-01-01' })).toBe('h1250');
    expect(dueKeyOf({ dueAtHours: null, dueOn: '2027-01-01' })).toBe('d2027-01-01');
    expect(dueKeyOf({ dueAtHours: null, dueOn: null })).toBeNull();
  });
});

describe('recurring', () => {
  it('runs again after the interval, and stops after the end date', () => {
    expect(nextRunAfter(now, 30, null)?.toISOString()).toBe('2027-01-10T10:00:00.000Z');
    expect(nextRunAfter(now, 30, new Date('2027-01-01T00:00:00Z'))).toBeNull();
    expect(nextRunAfter(now, null, null)).toBeNull();
    expect(nextRunAfter(now, 0, null)).toBeNull();
  });
});

describe('what a campaign must satisfy', () => {
  it('a plain announcement is fine', () => {
    expect(campaignProblems(draft(), facts)).toEqual([]);
  });

  it('a "verified" recommendation must rest on a verified part or interval', () => {
    const rec = draft({ kind: 'RECOMMENDATION', category: 'SPARE_PARTS', basis: 'VERIFIED_TECHNICAL' });
    expect(campaignProblems(rec, facts)).toContainEqual(expect.stringContaining('must name the part or the maintenance job'));
    expect(campaignProblems({ ...rec, sparePartId: 'p' }, { ...facts, partVerified: false })).toContainEqual(expect.stringContaining('has not been verified'));
    expect(campaignProblems({ ...rec, sparePartId: 'p' }, { ...facts, partVerified: true })).toEqual([]);
  });

  it('a custom message is always "written by our team", and cannot carry a part or a job', () => {
    expect(campaignProblems(draft({ basis: 'SUPPLIED_DATA' }), facts)).toContainEqual(expect.stringContaining('always marked as written by our team'));
    expect(campaignProblems(draft({ sparePartId: 'p' }), facts)).toContainEqual(expect.stringContaining('makes this a recommendation'));
  });

  it('refuses booking as a category, a time in the past, and impossible repeats', () => {
    expect(campaignProblems(draft({ category: 'BOOKING' }), facts)).toContainEqual(expect.stringContaining('booking workflow'));
    expect(campaignProblems(draft({ scheduledFor: new Date('2026-12-11T09:00:00Z') }), facts)).toContainEqual('The send time is in the past.');
    expect(campaignProblems(draft({ scheduledFor: new Date('2026-12-11T09:59:30Z') }), facts)).toEqual([]); // a few seconds of clock skew is fine
    expect(campaignProblems(draft({ repeatUntil: new Date('2027-01-01') }), facts)).toContainEqual('An end date needs a repeat interval.');
    expect(campaignProblems(draft({ repeatEveryDays: 400 }), facts)).toContainEqual('Repeat every 1 to 366 days.');
    expect(campaignProblems(draft({ onlyWhenDue: true }), facts)).toContainEqual('"Only when due" needs a maintenance job.');
  });
});

describe('words', () => {
  it('fills placeholders per person, and never leaves a brace or a blank', () => {
    expect(personalise('Hello {customer}, your {tractor} at {hours} is due {due}', { customer: 'Ramesh Kumar', tractor: 'Mahindra 575 DI', hours: 1240.5, due: '1,250 hours' })).toBe('Hello Ramesh, your Mahindra 575 DI at 1,240.5 hours is due 1,250 hours');
    expect(personalise('{customer}: {tractor} {hours} {due}', { customer: '', tractor: null, hours: null, due: null })).toBe('there: your tractor its current hours soon');
    expect(personalise('Bring your {tractor} on Sunday. Your {tractor} deserves it.', { customer: 'Ramesh', tractor: null, hours: null, due: null })).toBe('Bring your tractor on Sunday. Your tractor deserves it.');
    expect(personalise('Bring your {tractor}', { customer: 'Ramesh', tractor: 'Mahindra 575 DI', hours: null, due: null })).toBe('Bring your Mahindra 575 DI');
  });

  it('a reminder says what is due and when it was last done, and nothing it does not know', () => {
    const m = reminderMessage('Swaraj 744 FE', reminder());
    expect(m.title).toBe('Engine oil change is due for your Swaraj 744 FE');
    expect(m.body).toContain('due at 1,250 hours');
    expect(m.body).toContain('Last done on 1 Jun 2026 at 1,000 hours');
    expect(reminderMessage('X', reminder({ status: 'OVERDUE' })).title).toContain('is overdue');
    expect(reminderMessage('X', reminder({ lastServiceOn: null, lastServiceHours: null })).body).not.toContain('Last done');
  });

  it('engine oil goes in the Engine oil tab, everything else in Maintenance', () => {
    expect(categoryOfTask('ENGINE_OIL_CHANGE')).toBe('ENGINE_OIL');
    expect(categoryOfTask('AIR_FILTER')).toBe('MAINTENANCE');
  });
});

describe('next maintenance after a completed job', () => {
  it('is the soonest job that is not yet due', () => {
    const list = [
      reminder({ task: 'AIR_FILTER', label: 'Air filter', status: 'OK', dueAtHours: 1600, hoursRemaining: 300 }),
      reminder({ task: 'ENGINE_OIL_CHANGE', status: 'OK', dueAtHours: 1550, hoursRemaining: 250 }),
      reminder({ task: 'COOLANT', status: 'DUE' }),
      reminder({ task: 'GEAR_OIL', status: 'NO_HISTORY', dueAtHours: null }),
    ];
    expect(nextMaintenance(list, 1300)?.task).toBe('ENGINE_OIL_CHANGE');
    expect(nextMaintenance([reminder({ status: 'NO_HISTORY', dueAtHours: null })], 1300)).toBeNull();
    const m = nextMaintenanceMessage('Eicher 380', 'BK-2026-000050', reminder({ status: 'OK', dueAtHours: 1550, hoursRemaining: 250 }));
    expect(m.title).toBe('Next service for your Eicher 380');
    expect(m.body).toBe('Thank you for BK-2026-000050. Next due: engine oil change at 1,550 hours (about 250 hours from now). We will remind you when it is time.');
  });
});
