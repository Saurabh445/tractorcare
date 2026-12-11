import type { INestApplication } from '@nestjs/common';
import { DispatchService } from '../src/modules/bookings/dispatch.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, DEV_CODE, installSettings } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, dayFromNow, northBy, randomPoint, type Api, type TestCustomer, type TestMechanic, type World } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let admin: Api;
let dispatch: DispatchService;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  dispatch = app.get(DispatchService);
  restoreSettings = await installSettings(prisma, { dispatchMode: 'automatic' }); // dispatch.max_offers = 3 in tests
  admin = as(app, (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken);
});
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

/** A fresh world, customer and patch of map for each scenario. */
async function scene() {
  const world = await createWorld(prisma);
  const customer = await createCustomer(app, prisma, world);
  return { world, customer, site: randomPoint() };
}

const book = async (world: World, customer: TestCustomer, site: ReturnType<typeof randomPoint>, extra: { date?: string; tractorId?: string } = {}) => {
  const res = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, ...extra })).expect(201);
  return res.body.id as string;
};

// The database insists an offer cannot expire before it was made, so an "old" offer is back-dated as a whole.
const expireOffers = (bookingId: string) =>
  prisma.bookingAssignment.updateMany({ where: { bookingId, status: 'OFFERED' }, data: { offeredAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() - 1000) } });
const assignmentsOf = (bookingId: string) => prisma.bookingAssignment.findMany({ where: { bookingId }, orderBy: { createdAt: 'asc' } });

async function acceptAndFinishWork(mechanic: TestMechanic, bookingId: string) {
  const inbox = await mechanic.api.get('/mechanic/offers').expect(200);
  const offer = inbox.body.find((o: { bookingId: string }) => o.bookingId === bookingId) as { id: string };
  await mechanic.api.post(`/mechanic/offers/${offer.id}/accept`).expect(200);
  for (const step of ['en-route', 'arrived', 'start']) await mechanic.api.post(`/mechanic/jobs/${bookingId}/${step}`).expect(200);
  await mechanic.api.post(`/mechanic/jobs/${bookingId}/work-done`, { workSummary: 'Done' }).expect(200);
}

describe('who is offered a job', () => {
  it('offers only mechanics who are approved, on duty, skilled, in range and free, nearest first and capped', async () => {
    const { world, customer, site } = await scene();
    const near = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const mid = await createMechanic(app, prisma, world, { at: northBy(site, 6) });
    const far = await createMechanic(app, prisma, world, { at: northBy(site, 12) });
    const farther = await createMechanic(app, prisma, world, { at: northBy(site, 14) }); // 4th: beyond max_offers = 3
    const outOfRange = await createMechanic(app, prisma, world, { at: northBy(site, 80), radiusKm: 25 });
    const pending = await createMechanic(app, prisma, world, { at: northBy(site, 1), approved: false });
    const offDuty = await createMechanic(app, prisma, world, { at: northBy(site, 1), available: false });
    const unskilled = await createMechanic(app, prisma, world, { at: northBy(site, 1), skilled: false });

    const id = await book(world, customer, site);
    const offered = (await assignmentsOf(id)).map((a) => a.mechanicId);
    expect(offered).toEqual(expect.arrayContaining([near.mechanicId, mid.mechanicId, far.mechanicId]));
    expect(offered).toHaveLength(3);
    for (const m of [farther, outOfRange, pending, offDuty, unskilled]) expect(offered).not.toContain(m.mechanicId);
  });

  it('puts a booking with nobody to offer into UNASSIGNED, and lets an admin assign a mechanic by hand', async () => {
    const { world, customer, site } = await scene();
    const id = await book(world, customer, site);
    const before = await customer.api.get(`/bookings/${id}`).expect(200);
    expect(before.body.status).toBe('UNASSIGNED');

    const helper = await createMechanic(app, prisma, world, { at: northBy(site, 500) }); // far outside any range
    const assigned = await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: helper.mechanicId }).expect(200);
    expect(assigned.body.status).toBe('ASSIGNED');
    expect(assigned.body.mechanic.fullName).toBe(helper.name);
    expect(assigned.body.assignments.at(-1)).toMatchObject({ status: 'ACCEPTED', assignedByAdmin: true });
    const jobs = await helper.api.get('/mechanic/jobs').expect(200);
    expect(jobs.body.items.map((j: { id: string }) => j.id)).toContain(id);

    // Replacing the mechanic before the job starts is allowed; the old one loses it.
    const replacement = await createMechanic(app, prisma, world, { at: northBy(site, 600) });
    const swapped = await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: replacement.mechanicId });
    expect(swapped.body, JSON.stringify(swapped.body)).toMatchObject({ status: 'ASSIGNED' });
    expect(swapped.body.mechanic.fullName).toBe(replacement.name);
    expect((await helper.api.get('/mechanic/jobs').expect(200)).body.items).toEqual([]);
    await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: replacement.mechanicId }).expect(409);

    const timeline = swapped.body.timeline.map((t: { status: string }) => t.status);
    expect(timeline).toEqual(['REQUESTED', 'SEARCHING', 'UNASSIGNED', 'SEARCHING', 'ASSIGNED', 'SEARCHING', 'ASSIGNED']);
  });

  it('refuses to assign an unapproved mechanic', async () => {
    const { world, customer, site } = await scene();
    const id = await book(world, customer, site);
    const pending = await createMechanic(app, prisma, world, { at: site, approved: false });
    const res = await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: pending.mechanicId }).expect(409);
    expect(res.body.code).toBe('MECHANIC_NOT_APPROVED');
  });
});

describe('offers that nobody answers, and offers that are declined', () => {
  it('passes the job on when offers expire, and ends in UNASSIGNED when the mechanics run out', async () => {
    const { world, customer, site } = await scene();
    const ms = [];
    for (const km of [1, 2, 3, 4]) ms.push(await createMechanic(app, prisma, world, { at: northBy(site, km) }));
    const id = await book(world, customer, site);
    expect((await assignmentsOf(id)).map((a) => a.mechanicId)).toEqual(expect.arrayContaining(ms.slice(0, 3).map((m) => m.mechanicId)));

    await expireOffers(id);
    const first = await dispatch.sweep();
    expect(first.expiredOffers).toBeGreaterThanOrEqual(3);
    const afterFirst = await assignmentsOf(id);
    expect(afterFirst.filter((a) => a.status === 'EXPIRED')).toHaveLength(3);
    expect(afterFirst.filter((a) => a.status === 'OFFERED').map((a) => a.mechanicId)).toEqual([ms[3]!.mechanicId]);
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.status).toBe('SEARCHING');

    // An expired offer can no longer be accepted, even before the sweep notices.
    const lateOffer = afterFirst.find((a) => a.status === 'EXPIRED')!;
    const stale = ms.find((m) => m.mechanicId === lateOffer.mechanicId)!;
    const tooLate = await stale.api.post(`/mechanic/offers/${lateOffer.id}/accept`).expect(409);
    expect(tooLate.body.code).toBe('OFFER_NO_LONGER_AVAILABLE');

    await expireOffers(id);
    await dispatch.sweep();
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.status).toBe('UNASSIGNED');

    // An admin trying again re-includes the mechanics who let it lapse (their old offers stay in the history).
    const retry = await admin.post(`/admin/bookings/${id}/redispatch`).expect(200);
    expect(retry.body.offered).toBeGreaterThan(0);
    expect(retry.body.booking.status).toBe('SEARCHING');
    expect((await assignmentsOf(id)).filter((a) => a.status === 'EXPIRED').length).toBeGreaterThanOrEqual(4);
  });

  it('does not accept an offer whose time has run out, even if the sweep has not run yet', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const id = await book(world, customer, site);
    await expireOffers(id);
    const inboxEmpty = await m.api.get('/mechanic/offers').expect(200);
    expect(inboxEmpty.body).toEqual([]);
    const offer = (await assignmentsOf(id))[0]!;
    await prisma.bookingAssignment.update({ where: { id: offer.id }, data: { status: 'OFFERED', offeredAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() - 5000) } });
    const res = await m.api.post(`/mechanic/offers/${offer.id}/accept`).expect(409);
    expect(res.body.code).toBe('OFFER_EXPIRED');
  });

  it('offers the job to the next mechanic straight away when one declines', async () => {
    const { world, customer, site } = await scene();
    const ms: Awaited<ReturnType<typeof createMechanic>>[] = [];
    for (const km of [1, 2, 3, 4]) ms.push(await createMechanic(app, prisma, world, { at: northBy(site, km) }));
    const id = await book(world, customer, site);
    const inbox = await ms[0]!.api.get('/mechanic/offers').expect(200);
    await ms[0]!.api.post(`/mechanic/offers/${inbox.body[0].id}/reject`, { reason: 'Too far today' }).expect(200);
    const rows = await assignmentsOf(id);
    expect(rows.find((a) => a.mechanicId === ms[0]!.mechanicId)).toMatchObject({ status: 'REJECTED', rejectReason: 'Too far today' });
    expect(rows.find((a) => a.mechanicId === ms[3]!.mechanicId)?.status).toBe('OFFERED');
    // Declining twice is not possible.
    await ms[0]!.api.post(`/mechanic/offers/${inbox.body[0].id}/reject`).expect(409);
  });
});

describe('double booking', () => {
  it('stops a mechanic accepting two jobs in the same time window, even with two offers outstanding', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const secondTractor = await customer.api.post('/customer/tractors', { tractorModelId: world.modelId, registrationNumber: `E2E${Date.now().toString(36)}X`.toUpperCase() }).expect(201);
    const a = await book(world, customer, site);
    const b = await book(world, customer, site, { tractorId: secondTractor.body.id as string });

    const inbox = await m.api.get('/mechanic/offers').expect(200);
    expect(inbox.body).toHaveLength(2);
    const offerFor = (bookingId: string) => (inbox.body as { id: string; bookingId: string }[]).find((o) => o.bookingId === bookingId)!.id;
    await m.api.post(`/mechanic/offers/${offerFor(a)}/accept`).expect(200);
    const conflict = await m.api.post(`/mechanic/offers/${offerFor(b)}/accept`).expect(409);
    expect(conflict.body.code).toBe('SCHEDULE_CONFLICT');
    expect((await customer.api.get(`/bookings/${b}`).expect(200)).body.status).toBe('SEARCHING'); // nothing half-done
    expect(await prisma.jobRecord.count({ where: { bookingId: b } })).toBe(0);
  });

  it('refuses an admin assigning a mechanic who is busy at that time', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const second = await customer.api.post('/customer/tractors', { tractorModelId: world.modelId }).expect(201);
    const a = await book(world, customer, site);
    await acceptAndFinishWork(m, a);
    const b = await book(world, customer, site, { tractorId: second.body.id as string });
    const res = await admin.post(`/admin/bookings/${b}/assign`, { mechanicId: m.mechanicId }).expect(409);
    expect(res.body.code).toBe('SCHEDULE_CONFLICT');
  });
});

describe('cancelling', () => {
  it('lets the customer cancel while the job is looking for or waiting for a mechanic, and withdraws every offer', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const id = await book(world, customer, site);
    const offer = (await m.api.get('/mechanic/offers').expect(200)).body[0] as { id: string };

    const res = await customer.api.post(`/bookings/${id}/cancel`, { reason: 'Changed my plans' }).expect(200);
    expect(res.body.status).toBe('CANCELLED');
    expect(res.body.cancellation).toMatchObject({ by: 'CUSTOMER', reason: 'Changed my plans' });
    expect((await assignmentsOf(id)).every((a) => a.status === 'CANCELLED')).toBe(true);
    expect((await m.api.get('/mechanic/offers').expect(200)).body).toEqual([]);
    expect((await m.api.post(`/mechanic/offers/${offer.id}/accept`).expect(409)).body.code).toBe('OFFER_NO_LONGER_AVAILABLE');
    expect((await customer.api.post(`/bookings/${id}/cancel`).expect(409)).body.code).toBe('BOOKING_NOT_CANCELLABLE');

    // The slot is free again for the same tractor.
    await book(world, customer, site);
  });

  it('refuses to cancel once work has started, and frees the mechanic when an assigned job is cancelled', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const a = await book(world, customer, site);
    const inbox = await m.api.get('/mechanic/offers').expect(200);
    await m.api.post(`/mechanic/offers/${inbox.body[0].id}/accept`).expect(200);
    await customer.api.post(`/bookings/${a}/cancel`, { reason: 'Not needed' }).expect(200);
    expect((await m.api.get('/mechanic/jobs').expect(200)).body.items).toEqual([]);

    const second = await customer.api.post('/customer/tractors', { tractorModelId: world.modelId }).expect(201);
    const b = await book(world, customer, site, { tractorId: second.body.id as string }); // same window: the mechanic is free again
    await acceptAndFinishWork(m, b);
    const res = await customer.api.post(`/bookings/${b}/cancel`).expect(409);
    expect(res.body.code).toBe('BOOKING_NOT_CANCELLABLE');
  });

  it('lets an admin cancel, and records who and why', async () => {
    const { world, customer, site } = await scene();
    const id = await book(world, customer, site);
    const res = await admin.post(`/admin/bookings/${id}/cancel`, { reason: 'Duplicate of another booking' }).expect(200);
    expect(res.body.cancellation).toMatchObject({ by: 'SUPER_ADMIN', reason: 'Duplicate of another booking' });
    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'booking', entityId: id, action: 'booking.cancel' } });
    expect(audit?.actorRole).toBe('SUPER_ADMIN');
  });
});

describe('privacy and ownership', () => {
  it('hides other people\'s bookings and jobs with a 404, and keeps roles apart', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const outsider = await createCustomer(app, prisma, world);
    const strangerMech = await createMechanic(app, prisma, world, { at: northBy(site, 700) });
    const id = await book(world, customer, site);

    await outsider.api.get(`/bookings/${id}`).expect(404);
    await outsider.api.post(`/bookings/${id}/cancel`).expect(404);
    await strangerMech.api.get(`/mechanic/jobs/${id}`).expect(404);
    await strangerMech.api.post(`/mechanic/jobs/${id}/en-route`).expect(404);
    await customer.api.post('/mechanic/offers/00000000-0000-4000-8000-000000000000/accept').expect(403);
    await m.api.post('/bookings', bookingBody(world, customer, { at: site })).expect(403);
    await customer.api.get('/admin/bookings').expect(403);
    await m.api.get('/admin/overview').expect(403);

    // A booking for someone else's tractor is a 404, and the list only ever shows the caller's own.
    await outsider.api.post('/bookings', bookingBody(world, customer, { at: site, date: dayFromNow(4) })).expect(404);
    const list = await outsider.api.get('/bookings').expect(200);
    expect(list.body.items).toEqual([]);
  });

  it('shows the mechanic only an address and the work until the job is theirs, and releases the phone only while it is live', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const id = await book(world, customer, site);
    const beforeAccept = await customer.api.get(`/bookings/${id}`).expect(200);
    expect(beforeAccept.body.mechanic).toBeNull();

    await acceptAndFinishWork(m, id);
    const live = await customer.api.get(`/bookings/${id}`).expect(200);
    expect(live.body.mechanic.phone).toBe(m.phone);
    await m.api.post(`/mechanic/jobs/${id}/complete`, { code: DEV_CODE }).expect(200);
    const done = await customer.api.get(`/bookings/${id}`).expect(200);
    expect(done.body.mechanic.phone).toBeNull(); // job over: the contact is no longer shared
    const mechanicSide = await m.api.get(`/mechanic/jobs/${id}`).expect(200);
    expect(mechanicSide.body.customer.phone).toBeNull();
  });
});

describe('the completion code', () => {
  it('locks after five wrong tries, can be re-issued, and then completes', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const id = await book(world, customer, site);
    await acceptAndFinishWork(m, id);

    for (let i = 4; i >= 0; i--) {
      const res = await m.api.post(`/mechanic/jobs/${id}/complete`, { code: '111111' }).expect(422);
      expect(res.body.context.attemptsLeft).toBe(i);
    }
    // Even the right code is refused while locked.
    const locked = await m.api.post(`/mechanic/jobs/${id}/complete`, { code: DEV_CODE }).expect(429);
    expect(locked.body.code).toBe('COMPLETION_CODE_LOCKED');
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.status).toBe('COMPLETION_PENDING');

    await m.api.post(`/mechanic/jobs/${id}/reissue-code`).expect(200);
    await m.api.post(`/mechanic/jobs/${id}/complete`, { code: DEV_CODE }).expect(200);
  });

  it('refuses an expired code until a new one is issued', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const id = await book(world, customer, site);
    await acceptAndFinishWork(m, id);
    await prisma.jobRecord.update({ where: { bookingId: id }, data: { completionCodeExpiresAt: new Date(Date.now() - 1000) } });
    const res = await m.api.post(`/mechanic/jobs/${id}/complete`, { code: DEV_CODE }).expect(409);
    expect(res.body.code).toBe('COMPLETION_CODE_EXPIRED');
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.completionCode).toBeUndefined();
    await m.api.post(`/mechanic/jobs/${id}/reissue-code`).expect(200);
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.completionCode).toBe(DEV_CODE);
  });

  it('lets an admin complete a job whose customer code cannot be used, with a reason, and audits it', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const id = await book(world, customer, site);
    await admin.post(`/admin/bookings/${id}/complete-override`, { reason: 'Customer phone lost' }).expect(409); // not finished yet
    await acceptAndFinishWork(m, id);
    await admin.post(`/admin/bookings/${id}/complete-override`, {}).expect(400); // a reason is required
    const res = await admin.post(`/admin/bookings/${id}/complete-override`, { reason: 'Customer phone lost, confirmed by call' }).expect(200);
    expect(res.body.status).toBe('COMPLETED');
    expect(res.body.job.customerAckMethod).toBe('ADMIN_OVERRIDE');
    expect(res.body.invoice.invoiceNo).toMatch(/^INV\//);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: id, action: 'booking.complete' } });
    expect(audit.afterState).toMatchObject({ ack: 'ADMIN_OVERRIDE', overrideReason: 'Customer phone lost, confirmed by call' });
  });

  it('does not let the engine hours go backwards', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    await prisma.tractor.update({ where: { id: customer.tractorId }, data: { engineHours: '900' } });
    const id = await book(world, customer, site);
    const inbox = await m.api.get('/mechanic/offers').expect(200);
    await m.api.post(`/mechanic/offers/${inbox.body[0].id}/accept`).expect(200);
    for (const step of ['en-route', 'arrived', 'start']) await m.api.post(`/mechanic/jobs/${id}/${step}`).expect(200);
    const res = await m.api.post(`/mechanic/jobs/${id}/work-done`, { workSummary: 'Done', engineHours: 850 }).expect(422);
    expect(res.body.code).toBe('ENGINE_HOURS_LOWER');
  });
});

describe('a declined part', () => {
  it('is not billed, and work resumes', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const id = await book(world, customer, site);
    const inbox = await m.api.get('/mechanic/offers').expect(200);
    await m.api.post(`/mechanic/offers/${inbox.body[0].id}/accept`).expect(200);
    for (const step of ['en-route', 'arrived', 'start']) await m.api.post(`/mechanic/jobs/${id}/${step}`).expect(200);
    const proposed = await m.api.post(`/mechanic/jobs/${id}/parts`, { name: 'Gold-plated bolt', quantity: 1, unitPrice: '9999' }).expect(200);
    const partId = proposed.body.parts[0].id as string;
    const rejected = await customer.api.post(`/bookings/${id}/parts/${partId}/reject`).expect(200);
    expect(rejected.body.status).toBe('IN_PROGRESS');
    expect(rejected.body.parts[0].status).toBe('REJECTED');

    await m.api.post(`/mechanic/jobs/${id}/work-done`, { workSummary: 'Done' }).expect(200);
    const done = await m.api.post(`/mechanic/jobs/${id}/complete`, { code: DEV_CODE }).expect(200);
    expect(done.body.invoice.lines.map((l: { itemType: string }) => l.itemType)).toEqual(['SERVICE', 'LABOUR']);
    expect(done.body.invoice.grandTotal).toBe('1416.00');
  });
});
