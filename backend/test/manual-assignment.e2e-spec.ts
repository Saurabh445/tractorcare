import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, DEV_CODE, installSettings } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, northBy, randomPoint, type Api, type TestCustomer, type World } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * The first version assigns every job by hand: a request lands in the admin's queue, the admin picks a mechanic, the
 * mechanic is told, and the mechanic confirms with the customer. Nothing is offered to anyone automatically.
 */
let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let admin: Api;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  restoreSettings = await installSettings(prisma); // dispatch.mode defaults to manual
  admin = as(app, (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken);
});
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

async function scene() {
  const world = await createWorld(prisma);
  const customer = await createCustomer(app, prisma, world);
  return { world, customer, site: randomPoint() };
}

const book = async (world: World, customer: TestCustomer, site: ReturnType<typeof randomPoint>, extra: object = {}) => {
  const res = await customer.api.post('/bookings', { ...bookingBody(world, customer, { at: site }), ...extra }).expect(201);
  return res.body as { id: string; status: string; bookingNo: string };
};

const notificationsOf = async (who: { api: Api }) => (await who.api.get('/me/notifications').expect(200)).body as { unreadCount: number; items: { id: string; type: string; title: string; body: string; isRead: boolean; data: { bookingId: string } }[] };

describe('a new request waits for an admin', () => {
  it('is not offered to any mechanic, and sits in the new-request queue as REQUESTED', async () => {
    const { world, customer, site } = await scene();
    const near = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const booking = await book(world, customer, site);

    expect(booking.status).toBe('REQUESTED');
    expect(await prisma.bookingAssignment.count({ where: { bookingId: booking.id } })).toBe(0);
    expect((await near.api.get('/mechanic/offers').expect(200)).body).toEqual([]);

    const queue = await admin.get('/admin/bookings?needsMechanic=true&limit=100').expect(200);
    expect(queue.body.items.map((b: { id: string }) => b.id)).toContain(booking.id);
    const row = queue.body.items.find((b: { id: string }) => b.id === booking.id);
    expect(row).toMatchObject({ requestKind: 'SERVICING', requestLabel: 'Tractor servicing' });
  });

  it('refuses "look again" while automatic assignment is switched off', async () => {
    const { world, customer, site } = await scene();
    const booking = await book(world, customer, site);
    const res = await admin.post(`/admin/bookings/${booking.id}/redispatch`).expect(409);
    expect(res.body.code).toBe('AUTOMATION_OFF');
  });

  it('is filtered out of the queue once a mechanic has it', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const booking = await book(world, customer, site);
    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: m.mechanicId }).expect(200);
    const queue = await admin.get('/admin/bookings?needsMechanic=true&limit=100').expect(200);
    expect(queue.body.items.map((b: { id: string }) => b.id)).not.toContain(booking.id);
  });
});

describe('choosing a mechanic', () => {
  it('lists approved mechanics with distance, skills, workload and warnings, best first, and never an unapproved one', async () => {
    const { world, customer, site } = await scene();
    const near = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const far = await createMechanic(app, prisma, world, { at: northBy(site, 12) });
    const outside = await createMechanic(app, prisma, world, { at: northBy(site, 80), radiusKm: 25 });
    const offDuty = await createMechanic(app, prisma, world, { at: northBy(site, 1), available: false });
    const unskilled = await createMechanic(app, prisma, world, { at: northBy(site, 1), skilled: false });
    const pending = await createMechanic(app, prisma, world, { at: northBy(site, 1), approved: false });
    const booking = await book(world, customer, site);

    const res = await admin.get(`/admin/bookings/${booking.id}/assignable-mechanics`).expect(200);
    const byId = new Map((res.body.mechanics as { id: string; distanceKm: number | null; warnings: string[]; blocked: string | null; isAvailable: boolean; skills: string[] }[]).map((m) => [m.id, m]));
    expect(res.body.hasLocation).toBe(true);
    expect(byId.has(pending.mechanicId)).toBe(false);

    expect(byId.get(near.mechanicId)).toMatchObject({ warnings: [], blocked: null, isAvailable: true });
    expect(byId.get(near.mechanicId)!.distanceKm).toBeGreaterThan(1.5);
    expect(byId.get(near.mechanicId)!.distanceKm).toBeLessThan(2.5);
    expect(byId.get(far.mechanicId)!.warnings).toEqual([]);
    expect(byId.get(outside.mechanicId)!.warnings.join(' ')).toMatch(/Outside their service area/);
    expect(byId.get(offDuty.mechanicId)!.warnings).toContain('Marked off duty');
    expect(byId.get(unskilled.mechanicId)!.warnings.join(' ')).toMatch(/No skill listed/);

    const order = (res.body.mechanics as { id: string }[]).map((m) => m.id);
    expect(order.indexOf(near.mechanicId)).toBeLessThan(order.indexOf(far.mechanicId));
    expect(order.indexOf(far.mechanicId)).toBeLessThan(order.indexOf(outside.mechanicId));
  });

  it('marks a mechanic who already has a job at that time as blocked, and refuses to assign them', async () => {
    const { world, customer, site } = await scene();
    const busy = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const first = await book(world, customer, site);
    await admin.post(`/admin/bookings/${first.id}/assign`, { mechanicId: busy.mechanicId }).expect(200);

    // A second tractor so the same customer can book the same slot again.
    const other = await customer.api.post('/customer/tractors', { tractorModelId: world.modelId, registrationNumber: `E2EB${Date.now()}` }).expect(201);
    const second = await book(world, customer, site, { tractorId: other.body.id });
    const res = await admin.get(`/admin/bookings/${second.id}/assignable-mechanics`).expect(200);
    const row = (res.body.mechanics as { id: string; blocked: string | null }[]).find((m) => m.id === busy.mechanicId)!;
    expect(row.blocked).toMatch(/Already booked at that time/);
    expect(row.blocked).toContain(first.bookingNo);

    const refused = await admin.post(`/admin/bookings/${second.id}/assign`, { mechanicId: busy.mechanicId }).expect(409);
    expect(refused.body.code).toBe('SCHEDULE_CONFLICT');
  });

  it('is for admins with the manage permission only', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const booking = await book(world, customer, site);
    await customer.api.get(`/admin/bookings/${booking.id}/assignable-mechanics`).expect(403);
    await m.api.get(`/admin/bookings/${booking.id}/assignable-mechanics`).expect(403);
    const reader = as(app, (await createAdminAndLogin(app, { permissions: ['bookings.read'] })).tokens.accessToken);
    await reader.get(`/admin/bookings/${booking.id}/assignable-mechanics`).expect(403);
    await reader.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: m.mechanicId }).expect(403);
  });
});

describe('assigning, notifying and reassigning', () => {
  async function assigned() {
    const s = await scene();
    const first = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 2) });
    const second = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 4) });
    const booking = await book(s.world, s.customer, s.site, { customerNotes: 'Engine knocks when cold' });
    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: first.mechanicId }).expect(200);
    return { ...s, first, second, booking };
  }

  it('moves REQUESTED straight to ASSIGNED and tells the mechanic, with the customer and tractor details', async () => {
    const { first, booking, customer } = await assigned();

    const seen = await customer.api.get(`/bookings/${booking.id}`).expect(200);
    expect(seen.body.status).toBe('ASSIGNED');
    expect(seen.body.mechanic.id).toBe(first.mechanicId);

    const inbox = await notificationsOf(first);
    expect(inbox.unreadCount).toBe(1);
    expect(inbox.items[0]).toMatchObject({ type: 'JOB_ASSIGNED', isRead: false });
    expect(inbox.items[0]!.title).toContain(booking.bookingNo);
    expect(inbox.items[0]!.data.bookingId).toBe(booking.id);

    const jobs = await first.api.get('/mechanic/jobs').expect(200);
    expect(jobs.body.items.map((j: { id: string }) => j.id)).toContain(booking.id);

    const job = (await first.api.get(`/mechanic/jobs/${booking.id}`).expect(200)).body;
    expect(job.customer).toMatchObject({ fullName: customer.name, phone: customer.phone });
    expect(job.customerNotes).toBe('Engine knocks when cold');
    expect(job.serviceLat).not.toBeNull();
    expect(job.tractor).toMatchObject({ manufacturingYear: 2019, ageYears: null });
    expect(job.technicalSheet.model.name).toContain('E2E model');
  });

  it('marks notifications read, one and all, and keeps them private to their owner', async () => {
    const { first, second, booking } = await assigned();
    const inbox = await notificationsOf(first);
    await second.api.post(`/me/notifications/${inbox.items[0]!.id}/read`).expect(404);
    await first.api.post(`/me/notifications/${inbox.items[0]!.id}/read`).expect(200);
    expect((await notificationsOf(first)).unreadCount).toBe(0);
    expect((await notificationsOf(first)).items[0]!.isRead).toBe(true);
    expect((await notificationsOf(second)).items).toEqual([]);

    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: second.mechanicId }).expect(200);
    expect((await notificationsOf(second)).unreadCount).toBe(1);
    expect((await second.api.post('/me/notifications/read-all').expect(200)).body.marked).toBe(1);
    expect((await notificationsOf(second)).unreadCount).toBe(0);
  });

  it('replaces the mechanic: the old one is told and loses access, the new one starts clean', async () => {
    const { first, second, booking } = await assigned();
    await first.api.post(`/mechanic/jobs/${booking.id}/confirm`, { note: 'Will come at 9' }).expect(200);

    const res = await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: second.mechanicId }).expect(200);
    expect(res.body.status).toBe('ASSIGNED');
    expect(res.body.mechanic.id).toBe(second.mechanicId);
    expect(res.body.job.mechanicConfirmedAt).toBeNull();

    expect((await notificationsOf(first)).items.map((n) => n.type)).toEqual(expect.arrayContaining(['JOB_ASSIGNED', 'JOB_REMOVED']));
    expect((await notificationsOf(second)).items.map((n) => n.type)).toEqual(['JOB_ASSIGNED']);
    expect((await first.api.get('/mechanic/jobs').expect(200)).body.items.map((j: { id: string }) => j.id)).not.toContain(booking.id);
    await first.api.post(`/mechanic/jobs/${booking.id}/confirm`, {}).expect(404);

    const states = (await prisma.bookingAssignment.findMany({ where: { bookingId: booking.id }, orderBy: { createdAt: 'asc' } })).map((a) => a.status);
    expect(states).toEqual(['REASSIGNED', 'ACCEPTED']);
    const audit = await prisma.auditLog.findMany({ where: { entityId: booking.id, action: 'booking.assign' } });
    expect(audit).toHaveLength(2);
  });

  it('can replace a mechanic who is already on the way, but not once work has started', async () => {
    const { first, second, booking } = await assigned();
    await first.api.post(`/mechanic/jobs/${booking.id}/en-route`).expect(200);
    const swapped = await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: second.mechanicId }).expect(200);
    expect(swapped.body.status).toBe('ASSIGNED');

    await second.api.post(`/mechanic/jobs/${booking.id}/en-route`).expect(200);
    await second.api.post(`/mechanic/jobs/${booking.id}/arrived`, {}).expect(200);
    await second.api.post(`/mechanic/jobs/${booking.id}/start`).expect(200);
    const refused = await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: first.mechanicId }).expect(409);
    expect(refused.body.code).toBe('BOOKING_NOT_ASSIGNABLE');
  });

  it('refuses a mechanic who is not approved, and the same mechanic twice', async () => {
    const { world, customer, site } = await scene();
    const pending = await createMechanic(app, prisma, world, { at: northBy(site, 2), approved: false });
    const ok = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const booking = await book(world, customer, site);
    expect((await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: pending.mechanicId }).expect(409)).body.code).toBe('MECHANIC_NOT_APPROVED');
    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: ok.mechanicId }).expect(200);
    expect((await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: ok.mechanicId }).expect(409)).body.code).toBe('ALREADY_ASSIGNED');
  });

  it('tells the mechanic when the booking is cancelled', async () => {
    const { first, booking, customer } = await assigned();
    await customer.api.post(`/bookings/${booking.id}/cancel`, { reason: 'Sold the tractor' }).expect(200);
    const types = (await notificationsOf(first)).items.map((n) => n.type);
    expect(types).toContain('JOB_CANCELLED');
    expect((await notificationsOf(first)).items.find((n) => n.type === 'JOB_CANCELLED')!.body).toContain('Sold the tractor');
  });
});

describe('the mechanic confirms with the customer', () => {
  it('records when, with a note, and shows it to the admin and the customer', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const booking = await book(world, customer, site);
    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: m.mechanicId }).expect(200);

    expect((await m.api.get(`/mechanic/jobs/${booking.id}`).expect(200)).body.job.mechanicConfirmedAt).toBeNull();
    const done = await m.api.post(`/mechanic/jobs/${booking.id}/confirm`, { note: 'Call me at the gate' }).expect(200);
    expect(done.body.job.mechanicConfirmedAt).toEqual(expect.any(String));
    expect(done.body.job.mechanicConfirmNote).toBe('Call me at the gate');

    for (const viewer of [admin, customer.api]) {
      const path = viewer === admin ? `/admin/bookings/${booking.id}` : `/bookings/${booking.id}`;
      expect((await viewer.get(path).expect(200)).body.job).toMatchObject({ mechanicConfirmNote: 'Call me at the gate' });
    }
    // Saying it again keeps the first time.
    const again = await m.api.post(`/mechanic/jobs/${booking.id}/confirm`, { note: 'Gate 2 instead' }).expect(200);
    expect(again.body.job.mechanicConfirmedAt).toBe(done.body.job.mechanicConfirmedAt);
    expect(again.body.job.mechanicConfirmNote).toBe('Gate 2 instead');
  });

  it('is only for the assigned mechanic, and only before the work starts', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const stranger = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const booking = await book(world, customer, site);
    await m.api.post(`/mechanic/jobs/${booking.id}/confirm`, {}).expect(404); // not assigned yet
    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: m.mechanicId }).expect(200);
    await stranger.api.post(`/mechanic/jobs/${booking.id}/confirm`, {}).expect(404);
    await customer.api.post(`/mechanic/jobs/${booking.id}/confirm`, {}).expect(403);

    for (const step of ['en-route', 'arrived', 'start']) await m.api.post(`/mechanic/jobs/${booking.id}/${step}`).expect(200);
    expect((await m.api.post(`/mechanic/jobs/${booking.id}/confirm`, {}).expect(409)).body.code).toBe('CANNOT_CONFIRM_NOW');
  });
});

describe('the mechanic turns an assigned job down', () => {
  const REASON = 'I am at a family wedding that day';

  async function assignedTo() {
    const s = await scene();
    const m = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 2) });
    const other = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 4) });
    const booking = await book(s.world, s.customer, s.site);
    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: m.mechanicId }).expect(200);
    return { ...s, m, other, booking };
  }

  it('sends the booking back to the admin queue, frees the mechanic, and tells the admin why', async () => {
    const { world, site, m, booking } = await assignedTo();
    await m.api.post(`/mechanic/jobs/${booking.id}/confirm`, { note: 'Will call' }).expect(200);

    const res = await m.api.post(`/mechanic/jobs/${booking.id}/reject`, { reason: REASON }).expect(200);
    expect(res.body).toEqual({ rejected: true, bookingId: booking.id });

    const asAdmin = (await admin.get(`/admin/bookings/${booking.id}`).expect(200)).body;
    expect(asAdmin.status).toBe('SEARCHING');
    expect(asAdmin.dispatchMode).toBe('manual'); // tells the dashboard not to offer "Search again"
    expect(asAdmin.mechanic).toBeNull();
    expect(asAdmin.assignments).toEqual([expect.objectContaining({ mechanicId: m.mechanicId, status: 'REJECTED', rejectReason: REASON })]);
    expect(asAdmin.job.mechanicConfirmedAt).toBeNull(); // the confirmation does not carry over to the next mechanic

    const queue = await admin.get('/admin/bookings?needsMechanic=true&limit=100').expect(200);
    expect(queue.body.items.map((b: { id: string }) => b.id)).toContain(booking.id);

    // The mechanic has lost the job: it is gone from their list and they cannot act on it.
    expect((await m.api.get('/mechanic/jobs').expect(200)).body.items.map((j: { id: string }) => j.id)).not.toContain(booking.id);
    await m.api.post(`/mechanic/jobs/${booking.id}/confirm`, {}).expect(404);
    await m.api.post(`/mechanic/jobs/${booking.id}/en-route`).expect(404);

    // Their time window is released: another customer's job at the same time can be given to them.
    const neighbour = await createCustomer(app, prisma, world);
    const second = await book(world, neighbour, site);
    await admin.post(`/admin/bookings/${second.id}/assign`, { mechanicId: m.mechanicId }).expect(200);
  });

  it('shows the customer that a new mechanic is being found, but never the mechanic\'s reason', async () => {
    const { customer, m, booking } = await assignedTo();
    await m.api.post(`/mechanic/jobs/${booking.id}/reject`, { reason: REASON }).expect(200);

    const seen = (await customer.api.get(`/bookings/${booking.id}`).expect(200)).body;
    expect(seen.status).toBe('SEARCHING');
    expect(seen.mechanic).toBeNull();
    expect(seen.timeline.at(-1)).toMatchObject({ status: 'SEARCHING', reason: 'The mechanic declined the job' });
    expect(JSON.stringify(seen)).not.toContain('wedding');
    expect(seen).not.toHaveProperty('dispatchMode'); // an admin-only field
  });

  it('warns the admin about the mechanic who declined, and lets them pick someone else', async () => {
    const { m, other, booking } = await assignedTo();
    await m.api.post(`/mechanic/jobs/${booking.id}/reject`, { reason: REASON }).expect(200);

    const list = (await admin.get(`/admin/bookings/${booking.id}/assignable-mechanics`).expect(200)).body.mechanics as { id: string; warnings: string[]; blocked: string | null }[];
    const declined = list.find((x) => x.id === m.mechanicId)!;
    expect(declined.blocked).toBeNull(); // a warning, not a block: the admin may still choose them
    expect(declined.warnings).toContain(`Declined this job earlier: "${REASON}"`);
    expect(list.find((x) => x.id === other.mechanicId)!.warnings.join(' ')).not.toContain('Declined');

    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: other.mechanicId }).expect(200);
    expect((await admin.get(`/admin/bookings/${booking.id}`).expect(200)).body).toMatchObject({ status: 'ASSIGNED', mechanic: { id: other.mechanicId } });
    expect((await notificationsOf(other)).items[0]).toMatchObject({ type: 'JOB_ASSIGNED' });
  });

  it('needs a real reason', async () => {
    const { m, booking } = await assignedTo();
    await m.api.post(`/mechanic/jobs/${booking.id}/reject`, {}).expect(400);
    await m.api.post(`/mechanic/jobs/${booking.id}/reject`, { reason: '  ' }).expect(400);
    await m.api.post(`/mechanic/jobs/${booking.id}/reject`, { reason: 'x'.repeat(301) }).expect(400);
    expect((await admin.get(`/admin/bookings/${booking.id}`).expect(200)).body.status).toBe('ASSIGNED'); // nothing changed
  });

  it('is only possible before the mechanic has set off, and only for their own job', async () => {
    const { customer, m, other, booking } = await assignedTo();
    await other.api.post(`/mechanic/jobs/${booking.id}/reject`, { reason: REASON }).expect(404);
    await customer.api.post(`/mechanic/jobs/${booking.id}/reject`, { reason: REASON }).expect(403);

    await m.api.post(`/mechanic/jobs/${booking.id}/en-route`).expect(200);
    const late = await m.api.post(`/mechanic/jobs/${booking.id}/reject`, { reason: REASON }).expect(409);
    expect(late.body.code).toBe('CANNOT_REJECT_NOW');
    expect((await admin.get(`/admin/bookings/${booking.id}`).expect(200)).body).toMatchObject({ status: 'EN_ROUTE', mechanic: { id: m.mechanicId } });
  });
});

describe('direct requests', () => {
  const directBody = (world: World, customer: TestCustomer, site: ReturnType<typeof randomPoint>, extra: object) => ({
    tractorId: customer.tractorId,
    date: bookingBody(world, customer, { at: site }).date,
    timeSlotId: world.slotId,
    serviceAddress: 'E2E farm road, near the water tank',
    serviceLat: site.lat,
    serviceLng: site.lng,
    ...extra,
  });

  it('raises a spare-parts request with no priced service, no quotation, and a description', async () => {
    const { world, customer, site } = await scene();
    const res = await customer.api.post('/bookings', directBody(world, customer, site, { requestKind: 'SPARE_PARTS', customerNotes: 'Need a clutch plate and a set of brake pads' })).expect(201);
    expect(res.body).toMatchObject({ status: 'REQUESTED', type: 'CUSTOM', requestKind: 'SPARE_PARTS', requestLabel: 'Spare parts purchase', quote: null, services: [] });
    expect(res.body.customerNotes).toContain('clutch plate');
    expect(await prisma.quotation.count({ where: { bookingId: res.body.id } })).toBe(0);
  });

  it('needs a description, and keeps priced services for servicing and repair', async () => {
    const { world, customer, site } = await scene();
    const empty = await customer.api.post('/bookings', directBody(world, customer, site, { requestKind: 'LUBRICANTS' })).expect(422);
    expect(empty.body.code).toBe('DESCRIPTION_REQUIRED');
    const mixed = await customer.api.post('/bookings', directBody(world, customer, site, { requestKind: 'LUBRICANTS', serviceIds: [world.serviceTaxedId] })).expect(422);
    expect(mixed.body.code).toBe('SERVICES_NOT_FOR_KIND');
    const repair = await customer.api.post('/bookings', directBody(world, customer, site, { requestKind: 'REPAIR', serviceIds: [world.serviceTaxedId], customerNotes: 'Leaking hose' })).expect(201);
    expect(repair.body).toMatchObject({ type: 'STANDARD', requestKind: 'REPAIR' });
    expect(repair.body.quote.grandTotal).toBe('1416.00');
  });

  it('cannot start work until the customer has approved an estimate, and is then invoiced like any priced job', async () => {
    const { world, customer, site } = await scene();
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const created = await customer.api.post('/bookings', directBody(world, customer, site, { requestKind: 'OTHER', customerNotes: 'Please check the headlights' })).expect(201);
    const id = created.body.id as string;
    await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: m.mechanicId }).expect(200);
    for (const step of ['en-route', 'arrived']) await m.api.post(`/mechanic/jobs/${id}/${step}`).expect(200);

    // Nothing is priced yet, so there is nothing the customer agreed to pay: work cannot simply start.
    expect((await m.api.post(`/mechanic/jobs/${id}/start`).expect(409)).body.code).toBe('ESTIMATE_REQUIRED');

    await m.api.post(`/mechanic/jobs/${id}/inspection/start`).expect(200);
    const sent = await m.api
      .post(`/mechanic/jobs/${id}/estimate`, {
        items: [
          { type: 'PART', description: 'Headlight bulbs, pair', quantity: 1, unitPrice: '240.00' },
          { type: 'LABOUR', description: 'Fitting', quantity: 0.5, unitPrice: '200.00' },
        ],
      })
      .expect(200);
    const estimate = sent.body.estimates[0] as { id: string; kind: string; grandTotal: string };
    expect(estimate).toMatchObject({ kind: 'CUSTOM', grandTotal: '340.00' });
    await customer.api.post(`/bookings/${id}/estimates/${estimate.id}/approve`, {}).expect(200);

    await m.api.post(`/mechanic/jobs/${id}/work-done`, { workSummary: 'Replaced both bulbs' }).expect(200);
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.completionCode).toBe(DEV_CODE);
    const done = await m.api.post(`/mechanic/jobs/${id}/complete`, { code: DEV_CODE }).expect(200);

    expect(done.body.status).toBe('COMPLETED');
    expect(done.body.invoice).toMatchObject({ grandTotal: '340.00' });
    expect(await prisma.invoice.count({ where: { bookingId: id } })).toBe(1);
    expect(await prisma.commission.count({ where: { bookingId: id } })).toBe(1); // a priced job now, so the platform's share is worked out
    expect((await prisma.mechanic.findUniqueOrThrow({ where: { id: m.mechanicId } })).jobsCompleted).toBe(1);
  });
});

describe('what each person can see of the tractor', () => {
  async function jobWithSheet() {
    const s = await scene();
    const m = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 2) });
    const booking = await book(s.world, s.customer, s.site);
    return { ...s, m, booking };
  }
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not really a picture but it has the right signature')]);

  it('shows the admin the technical sheet before anyone is assigned, but never sends it to the customer', async () => {
    const { world, booking, customer } = await jobWithSheet();
    const variant = await prisma.tractorVariant.create({ data: { modelId: world.modelId, name: `Std ${Date.now()}` } });
    await prisma.tractor.update({ where: { id: customer.tractorId }, data: { tractorVariantId: variant.id } });
    await prisma.tractorSpec.create({ data: { variantId: variant.id, engineType: 'Diesel', engineHp: '45', forwardGears: 8, source: 'e2e' } });
    const adminView = (await admin.get(`/admin/bookings/${booking.id}`).expect(200)).body;
    expect(adminView.technicalSheet.variant.id).toBe(variant.id);
    expect(adminView.technicalSheet.spec).toMatchObject({ isVerified: false, source: 'e2e' });
    expect(adminView.technicalSheet.spec.groups[0]).toMatchObject({ title: 'Engine' });
    expect((await customer.api.get(`/bookings/${booking.id}`).expect(200)).body.technicalSheet).toBeNull();
  });

  it('lets only the owner, an admin, and the assigned mechanic download the tractor photo', async () => {
    const { m, booking, customer, world, site } = await jobWithSheet();
    const stranger = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const otherCustomer = await createCustomer(app, prisma, world);
    const request = (await import('supertest')).default;
    const put = await request(app.getHttpServer()).put(`/api/v1/customer/tractors/${customer.tractorId}/photo`).set('Authorization', `Bearer ${customer.token}`).set('Content-Type', 'image/png').send(png).expect(200);
    const url = put.body.photoUrl as string;
    expect(url).toMatch(/^\/files\/[0-9a-f-]{36}$/);

    const get = (token: string) => request(app.getHttpServer()).get(`/api/v1${url}`).set('Authorization', `Bearer ${token}`);
    const owner = await get(customer.token).expect(200);
    expect(owner.headers['content-type']).toBe('image/png');
    expect(owner.headers['x-content-type-options']).toBe('nosniff');
    await get(otherCustomer.token).expect(404);
    await get(m.token).expect(404); // not assigned yet
    await get(stranger.token).expect(404);

    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: m.mechanicId }).expect(200);
    await get(m.token).expect(200);
    await get(stranger.token).expect(404);
    expect((await m.api.get(`/mechanic/jobs/${booking.id}`).expect(200)).body.tractor.photoUrl).toBe(url);
    expect((await customer.api.get('/customer/tractors').expect(200)).body[0].photoUrl).toBe(url);
  });

  it('keeps the photo from a mechanic who has not got the job yet, even in the booking view', async () => {
    const { m, booking, customer } = await jobWithSheet();
    const request = (await import('supertest')).default;
    await request(app.getHttpServer()).put(`/api/v1/customer/tractors/${customer.tractorId}/photo`).set('Authorization', `Bearer ${customer.token}`).set('Content-Type', 'image/png').send(png).expect(200);
    const adminView = (await admin.get(`/admin/bookings/${booking.id}`).expect(200)).body;
    expect(adminView.tractor.photoUrl).toMatch(/^\/files\//);
    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: m.mechanicId }).expect(200);
    expect((await m.api.get(`/mechanic/jobs/${booking.id}`).expect(200)).body.tractor.photoUrl).toMatch(/^\/files\//);
  });
});

