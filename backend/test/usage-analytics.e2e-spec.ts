import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, installSettings } from './support/auth-helpers.js';
import { as, createCustomer, createWorld, type Api, type TestCustomer, type World } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * Engine-hour readings and usage analytics end to end, through the real HTTP API: the reading at registration, updates with
 * their checks (never lower, confirm an unusual rise, a repeat saves nothing), the customer's own correction, the admin's
 * review (correct, withdraw, confirm), and the analytics figures, which must match the readings exactly.
 *
 * The test runs in seconds but readings mean something only over days, so earlier readings are moved back in time directly
 * in the database where a test needs a real gap. Every analytics call filters on this run's own brand, so other suites'
 * tractors in the shared test database do not change the figures.
 */
let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let world: World;
let owner: TestCustomer;
let stranger: TestCustomer;
let manager: Api;
let viewer: Api;

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const code = (b: Body) => b.code ?? b.error?.code;
const DAY = 86_400_000;
/** Moves every reading of a tractor (and its "updated" time) back by [days]. */
async function age(tractorId: string, days: number) {
  await prisma.$executeRaw`UPDATE tractor_hour_readings SET reading_at = reading_at - make_interval(days => ${days}), created_at = created_at - make_interval(days => ${days}) WHERE tractor_id = ${tractorId}::uuid`;
  await prisma.$executeRaw`UPDATE tractors SET engine_hours_updated_at = engine_hours_updated_at - make_interval(days => ${days}) WHERE id = ${tractorId}::uuid AND engine_hours_updated_at IS NOT NULL`;
}
const filters = () => `brand=${world.brandId}`;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  restoreSettings = await installSettings(prisma);
  world = await createWorld(prisma);
  owner = await createCustomer(app, prisma, world);
  stranger = await createCustomer(app, prisma, world);
  manager = as(app, (await createAdminAndLogin(app, { role: 'ADMIN', permissions: ['reports.view', 'customers.read', 'usage.manage'] })).tokens.accessToken);
  viewer = as(app, (await createAdminAndLogin(app, { role: 'ADMIN', permissions: ['reports.view'] })).tokens.accessToken);
}, 60_000);
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

describe('readings from the customer app', () => {
  let tractorId: string;

  it('keeps the hour-meter reading given when the tractor is added as the first entry of its history', async () => {
    const t = (await owner.api.post('/customer/tractors', { tractorModelId: world.modelId, engineHours: 400, manufacturingYear: 2020, purchaseYear: 2021 }).expect(201)).body as Body;
    tractorId = t.id;
    expect(t.engineHours).toBe('400');
    const h = (await owner.api.get(`/customer/tractors/${tractorId}/hours`).expect(200)).body as Body;
    expect(h.current).toMatchObject({ hours: 400 });
    expect(h.items).toHaveLength(1);
    expect(h.items[0]).toMatchObject({ hours: 400, previousHours: null, deltaHours: null, source: 'CUSTOMER', origin: 'REGISTRATION', status: 'ACTIVE', verification: 'UNVERIFIED' });
    const row = await prisma.tractorHourReading.findFirstOrThrow({ where: { tractorId } });
    expect(row.customerId).toBe(owner.customerId);
  });

  it('records an ordinary update with the previous reading and the difference', async () => {
    await age(tractorId, 30);
    const r = (await owner.api.put(`/customer/tractors/${tractorId}/hours`, { hours: 520, clientRef: 'e2e-ref-0001' }).expect(200)).body as Body;
    expect(r).toMatchObject({ hours: 520, duplicate: false, flagged: false });
    expect(r.reading).toMatchObject({ hours: 520, previousHours: 400, deltaHours: 120, origin: 'UPDATE' });
  });

  it('saves a double tap or a retried request once', async () => {
    const again = (await owner.api.put(`/customer/tractors/${tractorId}/hours`, { hours: 520, clientRef: 'e2e-ref-0001' }).expect(200)).body as Body;
    expect(again.duplicate).toBe(true);
    // The same figure moments later without the id is also recognised as a repeat.
    const repeat = (await owner.api.put(`/customer/tractors/${tractorId}/hours`, { hours: 520 }).expect(200)).body as Body;
    expect(repeat.duplicate).toBe(true);
    expect(await prisma.tractorHourReading.count({ where: { tractorId } })).toBe(2);
  });

  it('refuses a lower reading, and a negative or non-numeric one', async () => {
    const low = (await owner.api.put(`/customer/tractors/${tractorId}/hours`, { hours: 519 }).expect(422)).body as Body;
    expect(code(low)).toBe('ENGINE_HOURS_LOWER');
    await owner.api.put(`/customer/tractors/${tractorId}/hours`, { hours: -5 }).expect(400);
    await owner.api.put(`/customer/tractors/${tractorId}/hours`, { hours: 'many' }).expect(400);
    await owner.api.put(`/customer/tractors/${tractorId}/hours`, { hours: 600, clientRef: 'bad ref!' }).expect(400);
    // Editing the tractor cannot lower the hours either.
    expect(code((await owner.api.patch(`/customer/tractors/${tractorId}`, { engineHours: 100 }).expect(422)).body)).toBe('ENGINE_HOURS_LOWER');
  });

  it('asks to confirm an unusual rise, then saves it flagged for review', async () => {
    const asked = (await owner.api.put(`/customer/tractors/${tractorId}/hours`, { hours: 900 }).expect(422)).body as Body;
    expect(code(asked)).toBe('HOURS_CONFIRM_REQUIRED');
    expect(asked.context.warning).toMatch(/clock time/);
    expect(await prisma.tractorHourReading.count({ where: { tractorId } })).toBe(2);
    const saved = (await owner.api.put(`/customer/tractors/${tractorId}/hours`, { hours: 900, confirm: true }).expect(200)).body as Body;
    expect(saved).toMatchObject({ flagged: true, hours: 900 });
    expect(saved.reading.flagReason).toMatch(/380 h/);
  });

  it('lets the owner correct the latest reading, keeping the wrong one marked as corrected', async () => {
    const h = (await owner.api.get(`/customer/tractors/${tractorId}/hours`).expect(200)).body as Body;
    const latest = h.items[0];
    expect(h.correctableReadingId).toBe(latest.id);
    expect(code((await owner.api.post(`/customer/tractors/${tractorId}/hours/${latest.id}/correct`, { hours: 500, reason: 'typo' }).expect(422)).body)).toBe('CORRECTION_OUT_OF_BOUNDS');
    expect(code((await owner.api.post(`/customer/tractors/${tractorId}/hours/${latest.id}/correct`, { hours: 900, reason: 'typo' }).expect(422)).body)).toBe('CORRECTION_SAME');
    await owner.api.post(`/customer/tractors/${tractorId}/hours/${latest.id}/correct`, { hours: 590 }).expect(400);
    const fixed = (await owner.api.post(`/customer/tractors/${tractorId}/hours/${latest.id}/correct`, { hours: 590, reason: 'I typed 900 instead of 590' }).expect(200)).body as Body;
    expect(fixed.correction).toMatchObject({ hours: 590, origin: 'CORRECTION', correctsReadingId: latest.id, previousHours: 520, deltaHours: 70 });
    expect(fixed.correction.at).toBe(latest.at); // the corrected figure takes the wrong reading's place in time
    expect(fixed.history.current.hours).toBe(590);
    expect(fixed.history.items.find((i: Body) => i.id === latest.id)).toMatchObject({ status: 'CORRECTED', hours: 900 });
    // A corrected reading cannot be corrected again.
    expect(code((await owner.api.post(`/customer/tractors/${tractorId}/hours/${latest.id}/correct`, { hours: 600, reason: 'again' }).expect(409)).body)).toBe('READING_NOT_ACTIVE');
    // Only the latest one: the registration reading is not offered.
    const first = fixed.history.items.find((i: Body) => i.origin === 'REGISTRATION');
    expect(code((await owner.api.post(`/customer/tractors/${tractorId}/hours/${first.id}/correct`, { hours: 410, reason: 'wrong' }).expect(422)).body)).toBe('ONLY_LATEST_CORRECTABLE');
  });

  it('shows nothing of one customer\'s tractor to another', async () => {
    await stranger.api.get(`/customer/tractors/${tractorId}/hours`).expect(404);
    await stranger.api.put(`/customer/tractors/${tractorId}/hours`, { hours: 9999 }).expect(404);
    const any = await prisma.tractorHourReading.findFirstOrThrow({ where: { tractorId, status: 'ACTIVE' } });
    await stranger.api.post(`/customer/tractors/${tractorId}/hours/${any.id}/correct`, { hours: 9999, reason: 'not mine' }).expect(404);
    await stranger.api.post(`/customer/tractors/${stranger.tractorId}/hours/${any.id}/correct`, { hours: 9999, reason: 'not mine' }).expect(404);
  });
});

describe('the admin review and the analytics', () => {
  let flaggedTractor: string;

  it('keeps aggregates for reports.view, and names and phone numbers for customers.read', async () => {
    await viewer.get(`/admin/usage-analytics/overview?${filters()}`).expect(200);
    await viewer.get(`/admin/usage-analytics/tractors?${filters()}`).expect(403);
    await viewer.get(`/admin/usage-analytics/tractors.csv?${filters()}`).expect(403);
    await owner.api.get('/admin/usage-analytics/overview').expect(403);
    const anyReading = await prisma.tractorHourReading.findFirstOrThrow({ where: { customerId: owner.customerId, status: 'ACTIVE' } });
    await viewer.post(`/admin/usage-analytics/readings/${anyReading.id}/verify`, {}).expect(403);
  });

  it('computes the headline figures, ranges and spreads from the readings, and nothing for tractors without hours', async () => {
    // This run's brand: the owner's tractor at 590 h (updated now), the owner's and the stranger's starter tractors with no
    // hours, and one more at 1500 h given 120 days ago, which is out of date.
    const old = (await stranger.api.post('/customer/tractors', { tractorModelId: world.modelId, engineHours: 1500 }).expect(201)).body as Body;
    await age(old.id, 120);
    flaggedTractor = old.id;
    const o = (await manager.get(`/admin/usage-analytics/overview?${filters()}`).expect(200)).body as Body;
    expect(o.kpis).toMatchObject({ tractors: 4, brands: 1, withHours: 2, noHours: 2, totalHours: 2090, current: 1, stale: 1 });
    expect(o.points.map((p: Body) => p.hours)).toEqual([590, 1500]);
    expect(o.points.find((p: Body) => p.hours === 1500)).toMatchObject({ stale: true, hp: 45 });
    // Default ranges 0–500, 500–1,000, 1,000–2,000, 2,000–3,000, 3,000–5,000, 5,000+ (lower bound inclusive).
    expect(o.ranges.map((r: Body) => r.label)).toEqual(['0–500', '500–1,000', '1,000–2,000', '2,000–3,000', '3,000–5,000', '5,000+']);
    expect(o.ranges.map((r: Body) => r.total)).toEqual([0, 1, 1, 0, 0, 0]);
    expect(o.brands).toEqual([expect.objectContaining({ key: world.brandId, tractors: 4, withHours: 2, min: 590, median: 1045, max: 1500, mean: 1045 })]);
    expect(o.hp).toEqual([expect.objectContaining({ label: '40–50 HP', tractors: 4 })]);
    expect(o.freshness.find((b: Body) => b.bucket === 'none').tractors).toBe(2);
    expect(o.freshness.find((b: Body) => b.bucket === 'd180').tractors).toBe(1);
    // Filters narrow every figure the same way.
    const ranged = (await manager.get(`/admin/usage-analytics/overview?${filters()}&hoursMin=1000&hoursMax=2000`).expect(200)).body as Body;
    expect(ranged.kpis).toMatchObject({ tractors: 1, withHours: 1, totalHours: 1500 });
    const stale = (await manager.get(`/admin/usage-analytics/overview?${filters()}&reading=stale`).expect(200)).body as Body;
    expect(stale.points.map((p: Body) => p.hours)).toEqual([1500]);
    await manager.get(`/admin/usage-analytics/overview?brand=not-a-key`).expect(400);
  });

  it('lists a confirmed unusual reading for review until an admin confirms it', async () => {
    // 1500 -> 4500 over 120 days is 25 h a day, above the 16 h review threshold.
    expect(code((await stranger.api.put(`/customer/tractors/${flaggedTractor}/hours`, { hours: 4500 }).expect(422)).body)).toBe('HOURS_CONFIRM_REQUIRED');
    await stranger.api.put(`/customer/tractors/${flaggedTractor}/hours`, { hours: 4500, confirm: true }).expect(200);
    const list = (await manager.get(`/admin/usage-analytics/tractors?${filters()}&reading=flagged`).expect(200)).body as Body;
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ id: flaggedTractor, hours: 4500, flagged: true, customer: { name: stranger.name, phone: stranger.phone } });
    const profile = (await manager.get(`/admin/usage-analytics/tractors/${flaggedTractor}`).expect(200)).body as Body;
    const flagged = profile.readings.find((r: Body) => r.flagReason);
    expect(flagged).toMatchObject({ hours: 4500, previousHours: 1500, reviewed: false });
    await manager.post(`/admin/usage-analytics/readings/${flagged.id}/verify`, { note: 'Called the owner: contract ploughing season' }).expect(200);
    expect((await manager.get(`/admin/usage-analytics/tractors?${filters()}&reading=flagged`).expect(200)).body.total).toBe(0);
    expect((await manager.get(`/admin/usage-analytics/overview?${filters()}`).expect(200)).body.kpis.flagged).toBe(0);
  });

  it('lets an admin correct an older reading within its neighbours, and withdraw one, recomputing the chain', async () => {
    const id = (await prisma.tractor.findFirstOrThrow({ where: { customerId: owner.customerId, engineHours: { gt: 0 } } })).id;
    const before = (await manager.get(`/admin/usage-analytics/tractors/${id}`).expect(200)).body as Body;
    const active = before.readings.filter((r: Body) => r.status === 'ACTIVE').map((r: Body) => r.hours);
    expect(active).toEqual([400, 520, 590]);
    const middle = before.readings.find((r: Body) => r.status === 'ACTIVE' && r.hours === 520);
    expect(code((await manager.post(`/admin/usage-analytics/readings/${middle.id}/correct`, { hours: 600, reason: 'meter photo' }).expect(422)).body)).toBe('CORRECTION_OUT_OF_BOUNDS');
    await manager.post(`/admin/usage-analytics/readings/${middle.id}/correct`, { hours: 530, reason: 'Meter photo shows 530' }).expect(200);
    const last = before.readings.find((r: Body) => r.status === 'ACTIVE' && r.hours === 590);
    await manager.post(`/admin/usage-analytics/readings/${last.id}/void`, {}).expect(400);
    await manager.post(`/admin/usage-analytics/readings/${last.id}/void`, { reason: 'Customer could not confirm it' }).expect(200);
    const after = (await manager.get(`/admin/usage-analytics/tractors/${id}`).expect(200)).body as Body;
    expect(after.readings).toHaveLength(5);
    expect(after.readings.filter((r: Body) => r.status === 'ACTIVE').map((r: Body) => [r.hours, r.previousHours, r.deltaHours])).toEqual([[400, null, null], [530, 400, 130]]);
    expect(after.readings.find((r: Body) => r.hours === 530)).toMatchObject({ origin: 'CORRECTION', verification: 'VERIFIED', source: 'ADMIN' });
    expect(after.tractor).toMatchObject({ hours: 530, initialHours: 400 });
    expect(after.intervals).toEqual([expect.objectContaining({ fromHours: 400, toHours: 530, difference: 130, days: 30, hoursPerDay: 4.3 })]);
    expect(await prisma.auditLog.count({ where: { entityId: id, action: { in: ['tractor.hours_corrected', 'tractor.hours_voided'] } } })).toBe(3);
  });

  it('separates recorded differences from estimated hours a day over time', async () => {
    const day = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
    const now = Date.now();
    const t = (await manager.get(`/admin/usage-analytics/trends?${filters()}&from=${day(now - 60 * DAY)}&to=${day(now)}&granularity=month&compareFrom=${day(now - 150 * DAY)}&compareTo=${day(now - 61 * DAY)}`).expect(200)).body as Body;
    // In the last 60 days: 400 (30 days ago), 530 and 4500 (today). Differences: 130 and 3000 (from 1500, 120 days ago).
    expect(t.current).toMatchObject({ readings: 3, tractors: 2, customer: 2, admin: 1, increase: 3130, intervals: 2 });
    expect(t.periods.reduce((n: number, p: Body) => n + p.readings, 0)).toBe(3);
    expect(t.comparison).toMatchObject({ readings: 1, increase: 0 }); // 1500, 120 days ago, the first reading of its tractor
    expect(t.estimates.byBrand).toEqual([expect.objectContaining({ key: world.brandId, intervals: 2, tractors: 2, medianHoursPerDay: 14.7 })]);
    expect(t.notUpdated.total).toBe(2);
    await manager.get(`/admin/usage-analytics/trends?${filters()}&from=yesterday&to=${day(now)}`).expect(400);
  });

  it('relates service records and maintenance to the hours, from real records only', async () => {
    const s = (await manager.get(`/admin/usage-analytics/service?${filters()}`).expect(200)).body as Body;
    expect(s.serviceByRange).toHaveLength(6);
    expect(s.serviceByRange.reduce((n: number, r: Body) => n + r.tractors, 0)).toBe(2);
    expect(s.jobsVsHours.map((p: Body) => p.hours)).toEqual([530, 4500]);
    expect(s.parts).toEqual([]);
    expect(s.maintenance).toMatchObject({ tractorsChecked: 2, tractorsEligible: 2 });
  });

  it('exports the filtered table as CSV and records the export', async () => {
    const res = await manager.get(`/admin/usage-analytics/tractors.csv?${filters()}&sort=hours&dir=desc`).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    const lines = res.text.trim().split('\r\n');
    expect(lines[0]).toMatch(/^Tractor ID,Brand,Model/);
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain(',4500,');
    expect(await prisma.auditLog.count({ where: { action: 'usage.export' } })).toBeGreaterThan(0);
  });

  it('offers only filter values that occur on registered tractors', async () => {
    const o = (await manager.get('/admin/usage-analytics/options').expect(200)).body as Body;
    expect(o.brands.find((b: Body) => b.key === world.brandId)).toMatchObject({ tractors: 4 });
    expect(o.settings).toMatchObject({ hourRanges: [500, 1000, 2000, 3000, 5000], staleAfterDays: 90, warnHoursPerDay: 16 });
    expect(o.latestReadingAt).toEqual(expect.any(String));
  });
});

describe('reporting periods, selection and the hand-over to notifications', () => {
  // A brand of its own, so the counts are exact: S added today with no hours; T1 added 40 days ago at 100 h and updated
  // today to 150 h; T2 added 40 days ago at 300 h and never updated.
  let w: World;
  let c: TestCustomer;
  let t1: string;
  let t2: string;
  let s: string;
  const day = (offsetDays: number) => new Date(Date.now() + 330 * 60_000 - offsetDays * DAY).toISOString().slice(0, 10);
  const f = () => `brand=${w.brandId}`;
  const backdate = async (id: string, days: number) => {
    await age(id, days);
    await prisma.$executeRaw`UPDATE tractors SET created_at = created_at - make_interval(days => ${days}) WHERE id = ${id}::uuid`;
  };

  beforeAll(async () => {
    w = await createWorld(prisma);
    c = await createCustomer(app, prisma, w);
    s = (await prisma.tractor.findFirstOrThrow({ where: { customerId: c.customerId } })).id;
    t1 = ((await c.api.post('/customer/tractors', { tractorModelId: w.modelId, engineHours: 100 }).expect(201)).body as Body).id;
    t2 = ((await c.api.post('/customer/tractors', { tractorModelId: w.modelId, engineHours: 300 }).expect(201)).body as Body).id;
    await backdate(t1, 40);
    await backdate(t2, 40);
    await c.api.put(`/customer/tractors/${t1}/hours`, { hours: 150, clientRef: 'period-test-t1' }).expect(200);
  });

  it('counts registered, with a reading, updated and not updated as four separate things', async () => {
    const week = (await manager.get(`/admin/usage-analytics/period-summary?${f()}&periodFrom=${day(6)}&periodTo=${day(0)}`).expect(200)).body as Body;
    expect(week).toMatchObject({ existing: 3, registered: 1, withReading: 1, updated: 1, notUpdated: 2, readings: 1 });
    // 50 to 30 days ago: T1 and T2 were added with a reading, but nothing was updated.
    const before = (await manager.get(`/admin/usage-analytics/period-summary?${f()}&periodFrom=${day(50)}&periodTo=${day(30)}`).expect(200)).body as Body;
    expect(before).toMatchObject({ existing: 2, registered: 2, withReading: 2, updated: 0, notUpdated: 2, readings: 2 });
  });

  it('takes hours from inside the period, never from after it', async () => {
    const ov = (basis: string, from: string, to: string) => manager.get(`/admin/usage-analytics/overview?${f()}&periodFrom=${from}&periodTo=${to}&periodBasis=${basis}`).expect(200).then((r) => r.body as Body);
    expect((await ov('reading', day(6), day(0))).points.map((p: Body) => [p.id, p.hours])).toEqual([[t1, 150]]);
    // Back then T1 read 100 h, not today's 150 h.
    expect((await ov('reading', day(50), day(30))).points.map((p: Body) => p.hours)).toEqual([100, 300]);
    expect((await ov('updated', day(50), day(30))).kpis.tractors).toBe(0);
    const registered = await ov('registered', day(6), day(0));
    expect(registered.kpis).toMatchObject({ tractors: 1, withHours: 0 });
    const notUpdated = await ov('not_updated', day(6), day(0));
    expect(notUpdated.kpis.tractors).toBe(2);
    expect(notUpdated.points.map((p: Body) => [p.id, p.hours])).toEqual([[t2, 300]]);
    expect(notUpdated.period).toEqual({ from: day(6), to: day(0), basis: 'not_updated' });
    // The table follows the same period.
    const table = (await manager.get(`/admin/usage-analytics/tractors?${f()}&periodFrom=${day(6)}&periodTo=${day(0)}&periodBasis=updated`).expect(200)).body as Body;
    expect(table.items.map((r: Body) => [r.id, r.hours])).toEqual([[t1, 150]]);
  });

  it('refuses a period without both dates or running backwards', async () => {
    expect(code((await manager.get(`/admin/usage-analytics/overview?${f()}&periodBasis=reading`).expect(400)).body as Body)).toBe('PERIOD_INCOMPLETE');
    expect(code((await manager.get(`/admin/usage-analytics/period-summary?${f()}&periodFrom=${day(0)}&periodTo=${day(5)}`).expect(400)).body as Body)).toBe('PERIOD_REVERSED');
    await manager.get(`/admin/usage-analytics/period-summary?${f()}&periodFrom=${day(1)}&periodTo=${day(0)}&periodBasis=sometimes`).expect(400);
  });

  it('puts owner details on chart points only for admins who may see customers', async () => {
    const full = (await manager.get(`/admin/usage-analytics/overview?${f()}`).expect(200)).body as Body;
    expect(full.points.find((p: Body) => p.id === t1)).toMatchObject({ owner: expect.any(String) });
    expect(full.points.find((p: Body) => p.id === t1)).toHaveProperty('place');
    const bare = (await viewer.get(`/admin/usage-analytics/overview?${f()}`).expect(200)).body as Body;
    expect(bare.points.find((p: Body) => p.id === t1)).not.toHaveProperty('owner');
  });

  it('lists every matching tractor for "select all", and the notification preview counts each customer once', async () => {
    const all = (await manager.get(`/admin/usage-analytics/tractors/ids?${f()}`).expect(200)).body as Body;
    expect(all).toMatchObject({ total: 3, customers: 1, tooMany: false, max: 5000 });
    expect(all.items.map((i: Body) => i.id).sort()).toEqual([s, t1, t2].sort());
    // Ids are time-ordered, so tractors made in the same second share a prefix: search by the whole id.
    const searched = (await manager.get(`/admin/usage-analytics/tractors/ids?${f()}&q=${t2}`).expect(200)).body as Body;
    expect(searched.items.map((i: Body) => i.id)).toEqual([t2]);
    await viewer.get(`/admin/usage-analytics/tractors/ids?${f()}`).expect(403);

    const messenger = as(app, (await createAdminAndLogin(app, { role: 'ADMIN', permissions: ['notifications.read'] })).tokens.accessToken);
    const custom = (await messenger.post('/admin/messaging/audience/preview', { kind: 'CUSTOM', audience: { tractorIds: [s, t1, t2] } }).expect(200)).body as Body;
    expect(custom).toMatchObject({ tractors: 3, customers: 1, send: 1, total: 1 });
    // A recommendation is about each tractor, so it is one per tractor, still one person.
    const rec = (await messenger.post('/admin/messaging/audience/preview', { kind: 'RECOMMENDATION', audience: { tractorIds: [s, t1, t2] } }).expect(200)).body as Body;
    expect(rec).toMatchObject({ tractors: 3, customers: 1, send: 3 });
  });
});
