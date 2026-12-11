import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdmin, createAdminAndLogin, DEV_CODE, installSettings } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, northBy, randomPoint, type Api, type TestCustomer, type TestMechanic, type World } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * Who is told what, through the real API. Each scenario drives a booking the way the apps do and then reads every
 * person's inbox: the customer, the mechanic, and admins with different permissions. The rules being proved:
 *   - the ten events in the brief each reach the right role,
 *   - a mechanic's reason for turning a job down reaches the admin team and nobody else,
 *   - the completion code is never in a notification,
 *   - admins hear only what their permissions let them act on,
 *   - nobody reads anybody else's notifications, and a failed action leaves none behind.
 */
let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let superAdmin: Api;
let ops: Api; // bookings.manage: assigns mechanics
let finance: Api; // payments.read: sees payments, cannot confirm cash
let cashier: Api; // payments.manage: confirms cash
let viewer: Api; // bookings.read only: looks, does not act
let suspendedId: string;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  restoreSettings = await installSettings(prisma);
  const login = async (options: Parameters<typeof createAdminAndLogin>[1]) => as(app, (await createAdminAndLogin(app, options)).tokens.accessToken);
  superAdmin = await login({ role: 'SUPER_ADMIN' });
  ops = await login({ role: 'ADMIN', permissions: ['bookings.read', 'bookings.manage'] });
  finance = await login({ role: 'ADMIN', permissions: ['payments.read'] });
  cashier = await login({ role: 'ADMIN', permissions: ['payments.read', 'payments.manage'] });
  viewer = await login({ role: 'ADMIN', permissions: ['bookings.read'] });
  suspendedId = (await createAdmin(app, { role: 'ADMIN', permissions: ['bookings.manage', 'payments.manage'], status: 'SUSPENDED' })).id;
});
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

interface Item {
  id: string;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  data: { bookingId?: string; bookingNo?: string } | null;
}
interface Scene {
  world: World;
  customer: TestCustomer;
  mechanic: TestMechanic;
  site: ReturnType<typeof randomPoint>;
  id: string;
  bookingNo: string;
}

/** One person's notifications about one booking, oldest first. Other bookings' notifications never get in the way. */
async function box(who: Api | { api: Api }, bookingId: string): Promise<Item[]> {
  const api = 'api' in who ? who.api : who;
  const res = await api.get('/me/notifications?limit=100').expect(200);
  return (res.body.items as Item[]).filter((n) => n.data?.bookingId === bookingId).reverse();
}
const types = (items: Item[]) => items.map((n) => n.type);
const lastOf = (items: Item[], type: string) => items.filter((n) => n.type === type).at(-1)!;

/** A booking just placed. `priced` books a catalogue service (agreed price); otherwise it is an unpriced repair. */
async function place(priced: boolean): Promise<Scene> {
  const world = await createWorld(prisma);
  const customer = await createCustomer(app, prisma, world);
  const site = randomPoint();
  const mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
  const base = bookingBody(world, customer, { at: site });
  const body = priced
    ? base
    : { tractorId: customer.tractorId, date: base.date, timeSlotId: world.slotId, serviceAddress: 'E2E farm road', serviceLat: site.lat, serviceLng: site.lng, requestKind: 'REPAIR', customerNotes: 'Clutch slips under load' };
  const created = (await customer.api.post('/bookings', body).expect(201)).body;
  return { world, customer, mechanic, site, id: created.id as string, bookingNo: created.bookingNo as string };
}
const assign = (s: Scene, mechanic: TestMechanic = s.mechanic) => superAdmin.post(`/admin/bookings/${s.id}/assign`, { mechanicId: mechanic.mechanicId }).expect(200);
const mech = (s: Scene, path: string, body?: object) => s.mechanic.api.post(`/mechanic/jobs/${s.id}/${path}`, body);

/** Placed, assigned, and the mechanic has arrived. */
async function arrived(priced: boolean): Promise<Scene> {
  const s = await place(priced);
  await assign(s);
  for (const step of ['en-route', 'arrived']) await mech(s, step).expect(200);
  return s;
}
/** Everything up to a completed, invoiced job awaiting payment. */
async function completed(): Promise<Scene> {
  const s = await arrived(true);
  await mech(s, 'start').expect(200);
  await mech(s, 'work-done', { workSummary: 'Changed the oil' }).expect(200);
  await mech(s, 'complete', { code: DEV_CODE }).expect(200);
  return s;
}

describe('a new request', () => {
  it('tells the admins who can assign it, and the customer that it arrived; nobody else', async () => {
    const s = await place(true);
    const mine = await box(s.customer, s.id);
    expect(types(mine)).toEqual(['BOOKING_RECEIVED']);
    expect(mine[0]!.title).toBe(`Request ${s.bookingNo} received`);
    expect(mine[0]!.data).toEqual({ bookingId: s.id, bookingNo: s.bookingNo }); // so an app can open the booking

    for (const admin of [superAdmin, ops]) {
      const theirs = await box(admin, s.id);
      expect(types(theirs)).toEqual(['NEW_BOOKING']);
      expect(theirs[0]!.title).toBe(`New request ${s.bookingNo}`);
    }
    expect(await box(finance, s.id)).toEqual([]); // cannot assign, so it is not their business
    expect(await box(cashier, s.id)).toEqual([]);
    expect(await box(viewer, s.id)).toEqual([]); // reading is not managing
    expect(await prisma.notification.count({ where: { userId: suspendedId } })).toBe(0); // a suspended admin is told nothing
    expect(await box(s.mechanic, s.id)).toEqual([]); // nobody is assigned yet
  });
});

describe('assignment', () => {
  it('tells the mechanic they have the job and the customer who is coming', async () => {
    const s = await place(true);
    await assign(s);
    const mechanic = await box(s.mechanic, s.id);
    expect(types(mechanic)).toEqual(['JOB_ASSIGNED']);
    expect(mechanic[0]!.title).toBe(`New job assigned: ${s.bookingNo}`);
    const customer = await box(s.customer, s.id);
    expect(types(customer)).toEqual(['BOOKING_RECEIVED', 'MECHANIC_ASSIGNED']);
    expect(lastOf(customer, 'MECHANIC_ASSIGNED').title).toBe(`${s.mechanic.name} will attend ${s.bookingNo}`);
  });

  it('when the job moves to another mechanic: the first is told it is gone, the second that it is theirs, the customer who comes instead', async () => {
    const s = await place(true);
    const second = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 3) });
    await assign(s);
    await assign(s, second);
    expect(types(await box(s.mechanic, s.id))).toEqual(['JOB_ASSIGNED', 'JOB_REMOVED']);
    expect(types(await box(second, s.id))).toEqual(['JOB_ASSIGNED']);
    const swap = lastOf(await box(s.customer, s.id), 'MECHANIC_ASSIGNED');
    expect(swap.title).toBe(`Your mechanic for ${s.bookingNo} has changed`);
    expect(swap.body).toContain(`${second.name} will attend instead`);
  });
});

describe('the mechanic answers the job', () => {
  it('confirming the visit tells the customer once; saying it again only updates the note', async () => {
    const s = await place(true);
    await assign(s);
    await mech(s, 'confirm', { note: 'Will come at 9' }).expect(200);
    await mech(s, 'confirm', { note: 'Now 9:30' }).expect(200);
    const told = (await box(s.customer, s.id)).filter((n) => n.type === 'VISIT_CONFIRMED');
    expect(told).toHaveLength(1);
    expect(told[0]!.title).toBe(`${s.mechanic.name} confirmed the visit for ${s.bookingNo}`);
    expect((await box(ops, s.id)).filter((n) => n.type === 'VISIT_CONFIRMED')).toEqual([]); // nothing for the admins to do
  });

  it('turning the job down tells the admin team why, and tells the customer nothing about it', async () => {
    const s = await place(true);
    await assign(s);
    const reason = 'My tractor broke down on the way';
    await mech(s, 'reject', { reason }).expect(200);

    for (const admin of [superAdmin, ops]) {
      const rejected = (await box(admin, s.id)).filter((n) => n.type === 'JOB_REJECTED');
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.title).toBe(`${s.mechanic.name} turned down ${s.bookingNo}`);
      expect(rejected[0]!.body).toContain(reason);
    }
    expect(types(await box(finance, s.id))).not.toContain('JOB_REJECTED');
    // the customer: a neutral timeline, and no notification that carries the reason
    const customer = await box(s.customer, s.id);
    expect(types(customer)).not.toContain('JOB_REJECTED');
    expect(JSON.stringify(customer)).not.toContain(reason);
    // the mechanic who turned it down is not told anything extra either
    expect(types(await box(s.mechanic, s.id))).toEqual(['JOB_ASSIGNED']);
  });
});

describe('following a priced job from the road to the invoice', () => {
  it('gives the customer every step, in order, and never puts the completion code in one', async () => {
    const s = await arrived(true);
    await mech(s, 'start').expect(200);
    await mech(s, 'progress', { note: 'Drained the old oil.' }).expect(200);
    await mech(s, 'work-done', { workSummary: 'Changed the oil' }).expect(200);
    await mech(s, 'complete', { code: DEV_CODE }).expect(200);

    const customer = await box(s.customer, s.id);
    expect(types(customer)).toEqual(['BOOKING_RECEIVED', 'MECHANIC_ASSIGNED', 'JOB_EN_ROUTE', 'JOB_ARRIVED', 'WORK_STARTED', 'PROGRESS_UPDATE', 'WORK_FINISHED', 'JOB_COMPLETED']);
    expect(lastOf(customer, 'PROGRESS_UPDATE').body).toBe('Drained the old oil.');
    const finished = lastOf(customer, 'WORK_FINISHED');
    expect(`${finished.title} ${finished.body}`.replaceAll(s.bookingNo, '')).not.toContain(DEV_CODE);
    expect(finished.body).toContain('Open the booking');
    const done = lastOf(customer, 'JOB_COMPLETED');
    const invoice = (await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body.invoice;
    expect(done.body).toBe(`Your invoice is ₹${invoice.grandTotal}. Open the booking to pay.`);
    // The mechanic knows what they did; they are told only what they cannot see happen.
    expect(types(await box(s.mechanic, s.id))).toEqual(['JOB_ASSIGNED']);
  });

  it('payment tells the customer, the mechanic and the admins who can see payments, but not an admin who cannot', async () => {
    const s = await completed();
    await s.customer.api.post(`/bookings/${s.id}/pay/simulate`).expect(200);
    const invoice = (await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body.invoice;

    for (const [who, label] of [[s.customer, 'customer'], [s.mechanic, 'mechanic'], [superAdmin, 'super admin'], [finance, 'finance'], [cashier, 'cashier']] as const) {
      const paid = (await box(who, s.id)).filter((n) => n.type === 'PAYMENT_RECEIVED');
      expect(paid, label).toHaveLength(1);
      expect(paid[0]!.title).toBe(`Payment received for ${s.bookingNo}`);
      expect(paid[0]!.body).toContain(`₹${invoice.grandTotal}`);
    }
    expect((await box(ops, s.id)).filter((n) => n.type === 'PAYMENT_RECEIVED')).toEqual([]); // bookings.manage alone cannot see payments
    expect((await box(viewer, s.id)).filter((n) => n.type === 'PAYMENT_RECEIVED')).toEqual([]);
  });

  it('an unpriced repair is completed at the price the customer approved, and the completion message says so', async () => {
    const s = await arrived(false);
    await mech(s, 'inspection/start').expect(200);
    await mech(s, 'estimate', { items: [{ type: 'LABOUR', description: 'Adjust the clutch', quantity: 1, unitPrice: '500.00' }] }).expect(200);
    const estimate = ((await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body.estimates as { id: string }[]).at(-1)!;
    await s.customer.api.post(`/bookings/${s.id}/estimates/${estimate.id}/approve`).expect(200);
    await mech(s, 'work-done', { workSummary: 'Adjusted' }).expect(200);
    await mech(s, 'complete', { code: DEV_CODE }).expect(200);
    const done = lastOf(await box(s.customer, s.id), 'JOB_COMPLETED');
    expect(done.body).toBe('Your invoice is ₹500.00. Open the booking to pay.'); // an approved estimate IS the invoiced price
  });
});

describe('an estimate for an unpriced repair', () => {
  it('goes to the customer, and their answer (with the reason) goes back to the mechanic', async () => {
    const s = await arrived(false);
    await mech(s, 'inspection/start').expect(200);
    expect(types(await box(s.customer, s.id))).toContain('INSPECTION_STARTED');

    const lines = [
      { type: 'LABOUR', description: 'Clutch overhaul', quantity: 2, unitPrice: '300.00' },
      { type: 'PART', description: 'Clutch plate', quantity: 1, unitPrice: '1850.00' },
    ];
    await mech(s, 'estimate', { items: lines }).expect(200);
    let customer = await box(s.customer, s.id);
    expect(lastOf(customer, 'ESTIMATE_SENT').title).toBe(`Estimate ₹2450.00 for ${s.bookingNo}`);
    expect(lastOf(customer, 'ESTIMATE_SENT').body).toContain('an estimate');

    const first = ((await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body.estimates as { id: string }[]).at(-1)!;
    await s.customer.api.post(`/bookings/${s.id}/estimates/${first.id}/reject`, { reason: 'Too expensive, please quote cheaper' }).expect(200);
    let mechanic = await box(s.mechanic, s.id);
    const declined = lastOf(mechanic, 'ESTIMATE_DECLINED');
    expect(declined.title).toBe(`Estimate declined for ${s.bookingNo}`);
    expect(declined.body).toContain('"Too expensive, please quote cheaper"');
    expect(declined.body).toContain('revised estimate');

    await mech(s, 'estimate', { items: [lines[0], { ...lines[1], unitPrice: '1200.00' }] }).expect(200);
    customer = await box(s.customer, s.id);
    expect(customer.filter((n) => n.type === 'ESTIMATE_SENT').at(-1)!.body).toContain('a revised estimate');
    const second = ((await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body.estimates as { id: string }[]).at(-1)!;
    await s.customer.api.post(`/bookings/${s.id}/estimates/${second.id}/approve`).expect(200);
    mechanic = await box(s.mechanic, s.id);
    expect(lastOf(mechanic, 'ESTIMATE_APPROVED').body).toBe('The customer approved ₹1800.00. You can start the work.');
    // the customer does not get a notification for their own answer
    expect(types(await box(s.customer, s.id)).filter((t) => t === 'ESTIMATE_APPROVED' || t === 'ESTIMATE_DECLINED')).toEqual([]);
  });

  it('extra work on a priced job says so, and declining it tells the mechanic to continue the agreed work', async () => {
    const s = await arrived(true);
    await mech(s, 'start').expect(200);
    await mech(s, 'estimate', { items: [{ type: 'PART', description: 'Fan belt', quantity: 1, unitPrice: '400.00' }] }).expect(200);
    expect(lastOf(await box(s.customer, s.id), 'ESTIMATE_SENT').body).toContain('extra work');
    const extra = ((await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body.estimates as { id: string }[]).at(-1)!;
    await s.customer.api.post(`/bookings/${s.id}/estimates/${extra.id}/reject`).expect(200);
    expect(lastOf(await box(s.mechanic, s.id), 'ESTIMATE_DECLINED').body).toContain('Continue the agreed work');
  });
});

describe('an extra part during the work', () => {
  it('goes to the customer and the answer goes back to the mechanic', async () => {
    const s = await arrived(true);
    await mech(s, 'start').expect(200);
    const proposed = await mech(s, 'parts', { name: 'Oil filter', quantity: 2, unitPrice: '150' }).expect(200);
    const partId = proposed.body.parts[0].id as string;
    const ask = lastOf(await box(s.customer, s.id), 'PART_PROPOSED');
    expect(ask.title).toBe(`${s.mechanic.name} suggests an extra part`);
    expect(ask.body).toBe(`Oil filter (₹300.00) for ${s.bookingNo}. Approve or decline it.`);
    await s.customer.api.post(`/bookings/${s.id}/parts/${partId}/approve`).expect(200);
    expect(lastOf(await box(s.mechanic, s.id), 'PART_APPROVED').body).toBe('The customer approved Oil filter.');

    const again = await mech(s, 'parts', { name: 'Fan belt', quantity: 1, unitPrice: '400' }).expect(200);
    const secondPart = (again.body.parts as { id: string; name: string }[]).find((p) => p.name === 'Fan belt')!.id;
    await s.customer.api.post(`/bookings/${s.id}/parts/${secondPart}/reject`).expect(200);
    expect(lastOf(await box(s.mechanic, s.id), 'PART_DECLINED').body).toBe('The customer declined Fan belt.');
  });
});

describe('cash payment', () => {
  it('asks the admins who can confirm it; confirming tells the others, not the admin who did it', async () => {
    const s = await completed();
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/cash-payment`).expect(200);
    for (const [who, label] of [[superAdmin, 'super admin'], [cashier, 'cashier']] as const) {
      expect((await box(who, s.id)).filter((n) => n.type === 'CASH_RECORDED'), label).toHaveLength(1);
    }
    for (const [who, label] of [[finance, 'finance (read only)'], [ops, 'ops'], [viewer, 'viewer']] as const) {
      expect((await box(who, s.id)).filter((n) => n.type === 'CASH_RECORDED'), label).toEqual([]);
    }

    const payment = ((await superAdmin.get('/admin/payments?limit=50').expect(200)).body.items as { id: string; bookingId?: string; bookingNo?: string }[]).find((p) => p.bookingId === s.id || p.bookingNo === s.bookingNo)!;
    await superAdmin.post(`/admin/payments/${payment.id}/confirm`).expect(200);

    expect((await box(s.customer, s.id)).filter((n) => n.type === 'PAYMENT_RECEIVED')).toHaveLength(1);
    expect((await box(s.mechanic, s.id)).filter((n) => n.type === 'PAYMENT_RECEIVED')).toHaveLength(1);
    expect((await box(cashier, s.id)).filter((n) => n.type === 'PAYMENT_RECEIVED')).toHaveLength(1);
    expect((await box(finance, s.id)).filter((n) => n.type === 'PAYMENT_RECEIVED')).toHaveLength(1);
    expect((await box(superAdmin, s.id)).filter((n) => n.type === 'PAYMENT_RECEIVED')).toEqual([]); // they confirmed it themselves
    expect(lastOf(await box(s.customer, s.id), 'PAYMENT_RECEIVED').body).toMatch(/in cash\. Thank you\.$/);
  });

  it('a rejected cash payment tells the mechanic why, and nobody else', async () => {
    const s = await completed();
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/cash-payment`).expect(200);
    const payment = ((await superAdmin.get('/admin/payments?limit=50').expect(200)).body.items as { id: string; bookingId?: string; bookingNo?: string }[]).find((p) => p.bookingId === s.id || p.bookingNo === s.bookingNo)!;
    await superAdmin.post(`/admin/payments/${payment.id}/reject`, { reason: 'Amount does not match the invoice' }).expect(200);
    const told = lastOf(await box(s.mechanic, s.id), 'CASH_REJECTED');
    expect(told.body).toContain('Amount does not match the invoice');
    expect(types(await box(s.customer, s.id))).not.toContain('CASH_REJECTED');
  });
});

describe('cancelling', () => {
  it('by the customer: the admins and the mechanic who had the job are told, the customer is not', async () => {
    const s = await place(true);
    await assign(s);
    await s.customer.api.post(`/bookings/${s.id}/cancel`, { reason: 'Sold the tractor' }).expect(200);
    for (const admin of [superAdmin, ops]) expect((await box(admin, s.id)).filter((n) => n.type === 'BOOKING_CANCELLED')).toHaveLength(1);
    expect((await box(finance, s.id)).filter((n) => n.type === 'BOOKING_CANCELLED')).toEqual([]);
    const mechanic = lastOf(await box(s.mechanic, s.id), 'JOB_CANCELLED');
    expect(mechanic.body).toContain('Sold the tractor');
    expect(types(await box(s.customer, s.id))).not.toContain('BOOKING_CANCELLED'); // they did it themselves
  });

  it('by the customer before anyone was assigned: only the admins are told', async () => {
    const s = await place(true);
    await s.customer.api.post(`/bookings/${s.id}/cancel`, {}).expect(200);
    expect((await box(ops, s.id)).filter((n) => n.type === 'BOOKING_CANCELLED')).toHaveLength(1);
    expect(types(await box(s.mechanic, s.id))).toEqual([]);
  });

  it('by an admin: the customer and the mechanic are told, with the reason; the other admins are not', async () => {
    const s = await place(true);
    await assign(s);
    await superAdmin.post(`/admin/bookings/${s.id}/cancel`, { reason: 'Customer asked us on the phone' }).expect(200);
    const customer = lastOf(await box(s.customer, s.id), 'BOOKING_CANCELLED');
    expect(customer.title).toBe(`${s.bookingNo} was cancelled`);
    expect(customer.body).toBe('Our team cancelled this booking. Reason: Customer asked us on the phone');
    expect(lastOf(await box(s.mechanic, s.id), 'JOB_CANCELLED').body).toContain('Customer asked us on the phone');
    expect((await box(ops, s.id)).filter((n) => n.type === 'BOOKING_CANCELLED')).toEqual([]);
  });
});

describe('privacy and integrity', () => {
  it('nobody reads anybody else\'s notifications, and a stranger has none about the booking', async () => {
    const s = await completed();
    const stranger = await createCustomer(app, prisma, s.world);
    const otherMechanic = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 4) });
    expect(await box(stranger, s.id)).toEqual([]);
    expect(await box(otherMechanic, s.id)).toEqual([]);
    const mine = await box(s.customer, s.id);
    await stranger.api.post(`/me/notifications/${mine[0]!.id}/read`).expect(404);
    await otherMechanic.api.post(`/me/notifications/${mine[0]!.id}/read`).expect(404);
    expect((await box(s.customer, s.id))[0]!.isRead).toBe(false);
  });

  it('an action that is refused leaves no notification behind', async () => {
    const s = await arrived(false); // an unpriced repair: work cannot start without an approved estimate
    const before = types(await box(s.customer, s.id));
    expect((await mech(s, 'start').expect(409)).body.code).toBe('ESTIMATE_REQUIRED');
    expect(types(await box(s.customer, s.id))).toEqual(before);
    await mech(s, 'work-done', { workSummary: 'Adjusted the clutch pedal free play' }).expect(409); // nothing was started, so nothing can be finished
    expect(types(await box(s.customer, s.id))).toEqual(before);
  });

  it('only the booking\'s own people are notified: not another customer or a mechanic who was never assigned', async () => {
    const s = await arrived(true);
    const bystanderCustomer = await createCustomer(app, prisma, s.world);
    const bystanderMechanic = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 5) });
    await mech(s, 'start').expect(200);
    await mech(s, 'progress', { note: 'Working on it' }).expect(200);
    expect(await box(bystanderCustomer, s.id)).toEqual([]);
    expect(await box(bystanderMechanic, s.id)).toEqual([]);
    // and the suspended admin, who holds the permissions but cannot sign in, has been told about none of it
    expect(await prisma.notification.count({ where: { userId: suspendedId } })).toBe(0);
  });
});

describe('reading notifications', () => {
  it('counts unread ones, marks one or all as read, and each person has their own count', async () => {
    const s = await arrived(true);
    const before = (await s.customer.api.get('/me/notifications').expect(200)).body;
    expect(before.unreadCount).toBe(4); // received, assigned, on the way, arrived
    const first = (await box(s.customer, s.id))[0]!;
    await s.customer.api.post(`/me/notifications/${first.id}/read`).expect(200);
    expect((await s.customer.api.get('/me/notifications').expect(200)).body.unreadCount).toBe(3);
    expect((await s.mechanic.api.get('/me/notifications').expect(200)).body.unreadCount).toBe(1); // their own, unaffected
    expect((await s.customer.api.post('/me/notifications/read-all').expect(200)).body.marked).toBe(3);
    expect((await s.customer.api.get('/me/notifications?unreadOnly=true').expect(200)).body.items).toEqual([]);
  });
});

describe('device tokens for push', () => {
  const token = (tag: string) => `e2e-token-${tag}-${'x'.repeat(30)}`;

  it('remembers a phone for the signed-in person, and moves it to whoever signs in on that phone next', async () => {
    const world = await createWorld(prisma);
    const first = await createCustomer(app, prisma, world);
    const second = await createCustomer(app, prisma, world);
    const t = token(`move-${first.userId.slice(0, 8)}`);

    const saved = (await first.api.put('/me/devices', { token: t, platform: 'ANDROID', appVersion: '1.2.0' }).expect(200)).body;
    expect(saved).toEqual({ id: expect.any(String), platform: 'ANDROID' });
    expect(await prisma.deviceToken.findUnique({ where: { token: t } })).toMatchObject({ userId: first.userId, platform: 'ANDROID', appVersion: '1.2.0', revokedAt: null });

    // saying it again is not an error and does not duplicate
    await first.api.put('/me/devices', { token: t, platform: 'ANDROID' }).expect(200);
    expect(await prisma.deviceToken.count({ where: { token: t } })).toBe(1);

    // someone else signs in on the same phone: the token follows them
    await second.api.put('/me/devices', { token: t, platform: 'ANDROID' }).expect(200);
    expect(await prisma.deviceToken.findUnique({ where: { token: t } })).toMatchObject({ userId: second.userId });
  });

  it('is revoked on sign-out, and a person cannot revoke somebody else\'s phone', async () => {
    const world = await createWorld(prisma);
    const owner = await createCustomer(app, prisma, world);
    const other = await createCustomer(app, prisma, world);
    const t = token(`revoke-${owner.userId.slice(0, 8)}`);
    await owner.api.put('/me/devices', { token: t, platform: 'WEB' }).expect(200);

    expect((await other.api.post('/me/devices/revoke', { token: t }).expect(200)).body).toEqual({ revoked: 0 });
    expect((await prisma.deviceToken.findUniqueOrThrow({ where: { token: t } })).revokedAt).toBeNull();

    expect((await owner.api.post('/me/devices/revoke', { token: t }).expect(200)).body).toEqual({ revoked: 1 });
    expect((await prisma.deviceToken.findUniqueOrThrow({ where: { token: t } })).revokedAt).not.toBeNull();

    // registering again after signing back in revives it
    await owner.api.put('/me/devices', { token: t, platform: 'WEB' }).expect(200);
    expect((await prisma.deviceToken.findUniqueOrThrow({ where: { token: t } })).revokedAt).toBeNull();
  });

  it('refuses a made-up platform, a short token, and anonymous callers', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    await customer.api.put('/me/devices', { token: token('bad-platform'), platform: 'WINDOWS_PHONE' }).expect(400);
    await customer.api.put('/me/devices', { token: 'short', platform: 'IOS' }).expect(400);
    await customer.api.put('/me/devices', { platform: 'IOS' }).expect(400);
    await as(app, 'not-a-token').put('/me/devices', { token: token('anon'), platform: 'IOS' }).expect(401);
  });
});
