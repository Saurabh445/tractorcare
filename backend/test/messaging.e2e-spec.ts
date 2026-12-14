import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { CampaignsService } from '../src/modules/messaging/campaigns.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, DEV_CODE, installSettings } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, northBy, randomPoint, type Api, type TestCustomer, type World } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * Smart recommendations and admin messages, through the real API, from the admin writing one to the customer's inbox and
 * back to the admin's delivery figures. Proved here:
 *   - custom messages: sent now, scheduled, edited, cancelled before delivery, recurring; image and button; preview counts
 *   - recommendations: need approval; reach only compatible tractors; "verified" only when the data is verified
 *   - preferences: promotions and maintenance reminders can be switched off, booking updates cannot
 *   - maintenance suggestions: found from the tractor's own rules, approved, never sent twice (also not by a recommendation
 *     for the same due point), archived once the job is done; the next service is announced when a job completes
 *   - delivered / read / clicked / booked are recorded; permissions are enforced
 */
let app: INestApplication;
let prisma: PrismaService;
let restore: () => Promise<void>;
let campaigns: CampaignsService;
let sender: Api; // writes and sends, cannot approve
let senderToken: string;
let approver: Api; // approves
let outsider: Api; // bookings only: sees none of this
let superAdmin: Api;
let world: World;
let otherModelId: string;
let alice: TestCustomer; // world model
let bala: TestCustomer; // world model
let chetan: TestCustomer; // another model

const png = (label: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`E2E message picture ${label}`)]);

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  campaigns = app.get(CampaignsService);
  restore = await installSettings(prisma);
  const login = async (options: Parameters<typeof createAdminAndLogin>[1]) => as(app, (await createAdminAndLogin(app, options)).tokens.accessToken);
  senderToken = (await createAdminAndLogin(app, { role: 'ADMIN', permissions: ['notifications.read', 'notifications.send', 'customers.read'] })).tokens.accessToken;
  sender = as(app, senderToken);
  approver = await login({ role: 'ADMIN', permissions: ['notifications.read', 'notifications.approve'] });
  outsider = await login({ role: 'ADMIN', permissions: ['bookings.read'] });
  superAdmin = await login({ role: 'SUPER_ADMIN' });
  world = await createWorld(prisma);
  otherModelId = (await prisma.tractorModel.create({ data: { brandId: world.brandId, name: `E2E other ${Date.now()}`, horsepower: 60 } })).id;
  alice = await createCustomer(app, prisma, world);
  bala = await createCustomer(app, prisma, world);
  chetan = await createCustomer(app, prisma, world);
  await prisma.tractor.update({ where: { id: chetan.tractorId }, data: { tractorModelId: otherModelId } });
});
afterAll(async () => {
  await restore();
  await app.close();
});

interface Item {
  id: string;
  type: string;
  title: string;
  body: string;
  category: string;
  priority: string;
  basis: string | null;
  imageUrl: string | null;
  action: { kind: string; label: string; data?: Record<string, unknown> } | null;
  tractor: { id: string; name: string } | null;
  campaignId: string | null;
  isRead: boolean;
  isArchived: boolean;
  data: Record<string, unknown> | null;
}
const inbox = async (c: TestCustomer, query = ''): Promise<{ unreadCount: number; unreadByCategory: Record<string, number>; items: Item[] }> => (await c.api.get(`/me/notifications?limit=100${query}`).expect(200)).body;
const ofCampaign = async (c: TestCustomer, id: string) => (await inbox(c)).items.filter((n) => n.campaignId === id);

const custom = (over: Record<string, unknown> = {}) => ({
  kind: 'CUSTOM',
  category: 'SERVICE_CAMP',
  priority: 'HIGH',
  title: 'Service camp, {customer}',
  body: 'Bring your {tractor} to the free check-up camp on Sunday.',
  action: 'BOOK_SERVICE',
  actionData: { requestKind: 'SERVICING' },
  audience: { customerIds: [alice.customerId] },
  ...over,
});
const create = async (body: object) => (await sender.post('/admin/messaging/campaigns', body).expect(201)).body as { id: string; status: string };

describe('a custom message', () => {
  it('is written, previewed, sent at once, personalised, and its delivery, reading and button press are tracked', async () => {
    const c = await create(custom());
    expect(c.status).toBe('DRAFT');
    expect(await ofCampaign(alice, c.id)).toEqual([]); // a draft reaches nobody

    // A picture goes with it (public media: anyone who receives the message can open it).
    await request(app.getHttpServer()).put(`/api/v1/admin/messaging/campaigns/${c.id}/image`).set('Content-Type', 'image/png').send(png('x')).expect(401);
    const uploaded = await request(app.getHttpServer()).put(`/api/v1/admin/messaging/campaigns/${c.id}/image`).set('Authorization', `Bearer ${senderToken}`).set('Content-Type', 'image/png').send(png('a')).expect(200);
    expect(uploaded.body.imageUrl).toMatch(/^\/files\//);

    const preview = await sender.post('/admin/messaging/audience/preview', { kind: 'CUSTOM', audience: { customerIds: [alice.customerId, bala.customerId] } }).expect(200);
    expect(preview.body).toMatchObject({ total: 2, send: 2, optedOut: 0, incompatible: 0 });

    const sent = await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200);
    expect(sent.body.status).toBe('SENT');
    expect(sent.body.lastRunSummary).toMatchObject({ targeted: 1, sent: 1, duplicates: 0 });

    const [msg] = await ofCampaign(alice, c.id);
    expect(msg).toMatchObject({ type: 'ADMIN_MESSAGE', category: 'SERVICE_CAMP', priority: 'HIGH', basis: 'MANUAL', isRead: false });
    expect(msg!.title).toBe(`Service camp, ${alice.name.split(' ')[0]}`);
    expect(msg!.body).toContain('Bring your E2E brand'); // {tractor}: the customer's own tractor
    expect(msg!.action).toMatchObject({ kind: 'BOOK_SERVICE', label: 'Book service', data: { requestKind: 'SERVICING', tractorId: alice.tractorId } });
    expect(msg!.imageUrl).toBe(uploaded.body.imageUrl);
    await alice.api.get(msg!.imageUrl!).expect(200); // the customer can open the picture
    expect(await ofCampaign(bala, c.id)).toEqual([]); // only the chosen customer

    const box = await inbox(alice);
    expect(box.unreadByCategory.SERVICE_CAMP).toBeGreaterThanOrEqual(1);
    expect((await inbox(alice, '&category=SERVICE_CAMP')).items.every((n) => n.category === 'SERVICE_CAMP')).toBe(true);

    let stats = (await sender.get(`/admin/messaging/campaigns/${c.id}`).expect(200)).body.stats;
    expect(stats).toMatchObject({ sent: 1, delivered: 1, read: 0, clicked: 0 }); // listing it in the app counted as delivered

    await alice.api.post(`/me/notifications/${msg!.id}/click`, { action: 'BOOK_SERVICE' }).expect(200);
    await bala.api.post(`/me/notifications/${msg!.id}/click`, { action: 'BOOK_SERVICE' }).expect(404); // not theirs
    // The customer goes on to book: counted as a booking from the message.
    await alice.api.post('/bookings', bookingBody(world, alice, { at: randomPoint() })).expect(201);
    stats = (await sender.get(`/admin/messaging/campaigns/${c.id}`).expect(200)).body.stats;
    expect(stats).toMatchObject({ sent: 1, delivered: 1, read: 1, clicked: 1, booked: 1 });

    const deliveries = (await sender.get(`/admin/messaging/campaigns/${c.id}/deliveries`).expect(200)).body;
    expect(deliveries.items[0]).toMatchObject({ customer: alice.name, clickAction: 'BOOK_SERVICE' });
    expect(deliveries.items[0].readAt).not.toBeNull();

    await sender.post(`/admin/messaging/campaigns/${c.id}/cancel`, { reason: 'too late' }).expect(409); // already sent
  });

  it('a refused push counts as failed until the app fetches the message', async () => {
    const c = await create(custom({ audience: { customerIds: [bala.customerId] } }));
    await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200);
    const row = await prisma.notification.findFirstOrThrow({ where: { campaignId: c.id } });
    expect(row.deliveredAt).toBeNull();
    await prisma.notification.update({ where: { id: row.id }, data: { pushState: 'FAILED' } }); // what the push service records on a refusal
    let stats = (await sender.get(`/admin/messaging/campaigns/${c.id}`).expect(200)).body.stats;
    expect(stats).toMatchObject({ sent: 1, delivered: 0, failed: 1 });
    await inbox(bala); // the app opens and fetches it after all
    stats = (await sender.get(`/admin/messaging/campaigns/${c.id}`).expect(200)).body.stats;
    expect(stats).toMatchObject({ sent: 1, delivered: 1, failed: 0 });
  });

  it('scheduled for later: nothing goes out early; it can be edited, and cancelled before delivery', async () => {
    const later = new Date(Date.now() + 3 * 86_400_000);
    const c = await create(custom({ scheduledFor: later.toISOString(), title: 'Monsoon tips', category: 'SEASONAL', action: 'NONE' }));
    expect((await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200)).body.status).toBe('SCHEDULED');
    await campaigns.runDue(new Date());
    expect(await ofCampaign(alice, c.id)).toEqual([]);

    const edited = await sender.patch(`/admin/messaging/campaigns/${c.id}`, custom({ scheduledFor: later.toISOString(), title: 'Monsoon care tips', category: 'SEASONAL', action: 'NONE' })).expect(200);
    expect(edited.body).toMatchObject({ status: 'SCHEDULED', title: 'Monsoon care tips' });

    await sender.post(`/admin/messaging/campaigns/${c.id}/cancel`, { reason: 'Camp moved' }).expect(200);
    await campaigns.runDue(new Date(later.getTime() + 60_000));
    expect(await ofCampaign(alice, c.id)).toEqual([]); // cancelled before delivery: never sent
    expect((await sender.get(`/admin/messaging/campaigns/${c.id}`).expect(200)).body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Camp moved' });
  });

  it('when due, it is sent once; a recurring one again each interval, never twice for one run', async () => {
    const start = new Date(Date.now() + 3_600_000);
    const c = await create(custom({ scheduledFor: start.toISOString(), title: 'Weekly tip', category: 'ANNOUNCEMENT', action: 'NONE', repeatEveryDays: 7 }));
    await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200);
    const at = new Date(start.getTime() + 1000);
    await campaigns.runDue(at);
    await campaigns.runDue(at); // a second scheduler tick at the same moment does nothing
    expect(await ofCampaign(alice, c.id)).toHaveLength(1);
    let d = (await sender.get(`/admin/messaging/campaigns/${c.id}`).expect(200)).body;
    expect(d).toMatchObject({ status: 'SCHEDULED', runCount: 1 });
    expect(new Date(d.nextRunAt).getTime()).toBe(at.getTime() + 7 * 86_400_000);

    await campaigns.runDue(new Date(d.nextRunAt));
    expect(await ofCampaign(alice, c.id)).toHaveLength(2);
    await sender.post(`/admin/messaging/campaigns/${c.id}/cancel`, { reason: 'enough' }).expect(200); // stops future runs
    d = (await sender.get(`/admin/messaging/campaigns/${c.id}`).expect(200)).body;
    expect(d).toMatchObject({ status: 'CANCELLED', runCount: 2 });
  });

  it('refuses what cannot be sent: no audience, a past time, booking as a category', async () => {
    const r1 = await sender.post('/admin/messaging/campaigns', custom({ audience: {} })).expect(422);
    expect(r1.body.detail ?? r1.body.message).toContain('Choose who receives it');
    await sender.post('/admin/messaging/campaigns', custom({ scheduledFor: new Date(Date.now() - 3_600_000).toISOString() })).expect(422);
    await sender.post('/admin/messaging/campaigns', custom({ category: 'BOOKING' })).expect(400);
  });
});

describe('preferences', () => {
  it('a customer who switched promotions off does not receive offers; booking updates keep coming', async () => {
    expect((await bala.api.get('/me/notification-preferences').expect(200)).body).toEqual({ promotional: true, maintenance: true });
    await bala.api.put('/me/notification-preferences', { promotional: false }).expect(200);
    const c = await create(custom({ title: 'Diwali offer', category: 'OFFER', isPromotional: true, audience: { customerIds: [alice.customerId, bala.customerId] } }));
    const sent = await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200);
    expect(sent.body.lastRunSummary).toMatchObject({ targeted: 2, sent: 1, optedOut: 1 });
    expect(await ofCampaign(bala, c.id)).toEqual([]);
    expect(await ofCampaign(alice, c.id)).toHaveLength(1);

    const booked = await bala.api.post('/bookings', bookingBody(world, bala, { at: randomPoint() })).expect(201);
    expect((await inbox(bala)).items.some((n) => n.type === 'BOOKING_RECEIVED' && n.data?.bookingId === booked.body.id && n.category === 'BOOKING')).toBe(true);
    await bala.api.put('/me/notification-preferences', { promotional: true }).expect(200);
  });
});

describe('a recommendation', () => {
  it('needs approval by someone allowed to approve; reaches only the chosen model; can be returned to draft', async () => {
    const c = await create({
      kind: 'RECOMMENDATION',
      category: 'SERVICE',
      title: 'Clutch check for your {tractor}',
      body: 'Models like yours benefit from a clutch adjustment before harvest.',
      action: 'BOOK_SERVICE',
      basis: 'MANUAL',
      audience: { modelIds: [world.modelId] },
    });
    const submitted = await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200);
    expect(submitted.body.status).toBe('PENDING_APPROVAL');
    expect(await ofCampaign(alice, c.id)).toEqual([]);
    await sender.post(`/admin/messaging/campaigns/${c.id}/approve`).expect(403); // the writer cannot approve
    await approver.post(`/admin/messaging/campaigns/${c.id}/reject`, { reason: 'Say which season' }).expect(200);
    expect((await sender.get(`/admin/messaging/campaigns/${c.id}`).expect(200)).body.status).toBe('DRAFT');
    await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200);
    const approved = await approver.post(`/admin/messaging/campaigns/${c.id}/approve`).expect(200);
    expect(approved.body).toMatchObject({ status: 'SENT' });
    expect(approved.body.approvedBy).toBeTruthy();

    const [a] = await ofCampaign(alice, c.id);
    expect(a).toMatchObject({ type: 'RECOMMENDATION', basis: 'MANUAL', tractor: { id: alice.tractorId } });
    expect(await ofCampaign(bala, c.id)).toHaveLength(1);
    expect(await ofCampaign(chetan, c.id)).toEqual([]); // another model: not for them
  });

  it('a part recommendation reaches only tractors the part is listed for; "verified" needs a verified part', async () => {
    const part = await prisma.sparePart.create({ data: { name: `E2E oil filter ${Date.now()}`, partNumber: `E2E-${Date.now()}`, fitments: { create: { tractorModelId: world.modelId } } } });
    const body = { kind: 'RECOMMENDATION', category: 'SPARE_PARTS', title: 'A filter that fits your {tractor}', body: 'Listed for your model.', action: 'VIEW_PARTS', sparePartId: part.id, audience: { allCustomers: true, brandIds: [world.brandId] } };
    const refused = await sender.post('/admin/messaging/campaigns', { ...body, basis: 'VERIFIED_TECHNICAL' }).expect(422);
    expect(refused.body.detail ?? refused.body.message).toContain('has not been verified');

    const preview = (await sender.post('/admin/messaging/audience/preview', { kind: 'RECOMMENDATION', audience: body.audience, sparePartId: part.id }).expect(200)).body;
    expect(preview).toMatchObject({ total: 3, send: 2, incompatible: 1 });
    expect(preview.sample.find((s: { customerId: string }) => s.customerId === chetan.customerId)).toMatchObject({ outcome: 'INCOMPATIBLE', note: 'The part is not listed for this model' });

    const c = await create({ ...body, basis: 'SUPPLIED_DATA' });
    await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200);
    await approver.post(`/admin/messaging/campaigns/${c.id}/approve`).expect(200);
    expect((await ofCampaign(alice, c.id))[0]).toMatchObject({ basis: 'SUPPLIED_DATA', action: { kind: 'VIEW_PARTS', data: { tractorId: alice.tractorId } } });
    expect(await ofCampaign(chetan, c.id)).toEqual([]);
  });

  it('an approved recommendation that is changed goes back for approval', async () => {
    const later = new Date(Date.now() + 86_400_000).toISOString();
    const body = { kind: 'RECOMMENDATION', category: 'SEASONAL', title: 'Winter care', body: 'Check the battery.', scheduledFor: later, audience: { tractorIds: [alice.tractorId] } };
    const c = await create(body);
    await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200);
    expect((await approver.post(`/admin/messaging/campaigns/${c.id}/approve`).expect(200)).body.status).toBe('SCHEDULED');
    const edited = await sender.patch(`/admin/messaging/campaigns/${c.id}`, { ...body, body: 'Check the battery and the coolant.' }).expect(200);
    expect(edited.body).toMatchObject({ status: 'PENDING_APPROVAL', approvedBy: null });
    await sender.post(`/admin/messaging/campaigns/${c.id}/cancel`, { reason: 'test over' }).expect(200);
  });
});

describe('maintenance suggestions', () => {
  // The test database keeps suggestions from earlier runs, so read every page rather than trusting the first.
  type Pending = { id: string; task: string; tractor: { id: string }; basis: string; due: string; title: string };
  async function pendingFor(tractorId: string): Promise<Pending[]> {
    const out: Pending[] = [];
    for (let page = 1; page < 100; page++) {
      const items = (await sender.get(`/admin/messaging/suggestions?status=PENDING&page=${page}`).expect(200)).body.items as Pending[];
      out.push(...items.filter((x) => x.tractor.id === tractorId));
      if (items.length === 0) break;
    }
    return out;
  }
  let groupId: string;
  beforeAll(async () => {
    // The world model's own oil chart row: engine oil every 250 to 300 hours.
    const g = await prisma.fluidGroup.create({ data: { brandText: 'E2E', modelsText: 'E2E model', capacities: { create: { kind: 'ENGINE_OIL', gradeText: '15W-40', litresMin: '7', intervalHoursMin: 250, intervalHoursMax: 300, rawText: '7 L, 250-300 h', sequence: 1 } }, models: { create: { token: 'E2E model', tractorModelId: world.modelId, tier: 'EXACT' } } } });
    groupId = g.id;
    const today = new Date(new Date().toISOString().slice(0, 10));
    await prisma.tractorServiceRecord.create({ data: { tractorId: alice.tractorId, task: 'ENGINE_OIL_CHANGE', description: 'Engine oil', performedOn: today, engineHours: '1000' } });
    await prisma.tractor.update({ where: { id: alice.tractorId }, data: { engineHours: '1260', engineHoursUpdatedAt: new Date() } });
  });
  afterAll(async () => {
    // Other suites count the imported oil-chart rows exactly, so this test's own row is removed (its lines go with it).
    await prisma.fluidGroup.delete({ where: { id: groupId } });
  });

  it('the scan finds the job due from the tractor own rules; nothing reaches the customer before approval', async () => {
    const scan = (await sender.post('/admin/messaging/suggestions/scan').expect(200)).body;
    expect(scan.created).toBeGreaterThanOrEqual(1);
    const mine = await pendingFor(alice.tractorId);
    expect(mine.map((s) => s.task)).toEqual(['ENGINE_OIL_CHANGE']);
    expect(mine[0]).toMatchObject({ basis: 'SUPPLIED_DATA', due: '1,250 hours' }); // the chart is unverified, and says so
    expect(mine[0]!.title).toContain('Engine oil change is due for your');
    expect((await inbox(alice)).items.some((n) => n.type === 'MAINTENANCE_REMINDER')).toBe(false);
    const rescan = (await sender.post('/admin/messaging/suggestions/scan').expect(200)).body;
    expect(await pendingFor(alice.tractorId)).toHaveLength(1);
    expect(rescan.tractors).toBeGreaterThan(0);

    await sender.post('/admin/messaging/suggestions/approve', { ids: [mine[0]!.id] }).expect(403); // approval needs the permission
    const approved = (await approver.post('/admin/messaging/suggestions/approve', { ids: [mine[0]!.id] }).expect(200)).body;
    expect(approved).toMatchObject({ sent: 1 });
    const reminder = (await inbox(alice)).items.find((n) => n.type === 'MAINTENANCE_REMINDER')!;
    expect(reminder).toMatchObject({ category: 'ENGINE_OIL', basis: 'SUPPLIED_DATA', action: { kind: 'BOOK_SERVICE', data: { tractorId: alice.tractorId, task: 'ENGINE_OIL_CHANGE' } } });
  });

  it('a recommendation for the same job and due point does not message the customer a second time', async () => {
    const c = await create({ kind: 'RECOMMENDATION', category: 'ENGINE_OIL', title: 'Oil change due on your {tractor}', body: 'Due at {due}.', maintenanceTask: 'ENGINE_OIL_CHANGE', onlyWhenDue: true, action: 'EXPLORE_OIL', audience: { modelIds: [world.modelId] } });
    await sender.post(`/admin/messaging/campaigns/${c.id}/send`).expect(200);
    const run = (await approver.post(`/admin/messaging/campaigns/${c.id}/approve`).expect(200)).body.lastRunSummary;
    expect(run).toMatchObject({ duplicates: 1 }); // Alice already has this reminder
    expect(run.notDue).toBeGreaterThanOrEqual(1); // Bala's tractor has no oil history: not due, not sent
    expect(await ofCampaign(alice, c.id)).toEqual([]);
    expect(await ofCampaign(bala, c.id)).toEqual([]);
  });

  it('when the job is done the reminder leaves the inbox; completing a job announces the next service', async () => {
    // A real job on Alice's tractor, completed by a mechanic with the oil changed at 1,270 hours.
    const site = randomPoint();
    const mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const booking = (await alice.api.post('/bookings', bookingBody(world, alice, { at: site, date: new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10) })).expect(201)).body;
    await superAdmin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: mechanic.mechanicId }).expect(200);
    for (const step of ['en-route', 'arrived', 'start']) await mechanic.api.post(`/mechanic/jobs/${booking.id}/${step}`).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${booking.id}/service-records`, { task: 'ENGINE_OIL_CHANGE', description: 'Engine oil 15W-40, 7 L', engineHours: 1270 }).expect(201);
    await mechanic.api.post(`/mechanic/jobs/${booking.id}/work-done`, { workSummary: 'Changed the oil' }).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${booking.id}/complete`, { code: DEV_CODE }).expect(200);

    const box = await inbox(alice);
    expect(box.items.some((n) => n.type === 'MAINTENANCE_REMINDER')).toBe(false); // done, so no longer shown
    expect((await inbox(alice, '&includeArchived=true')).items.find((n) => n.type === 'MAINTENANCE_REMINDER')).toMatchObject({ isArchived: true });
    const next = box.items.find((n) => n.type === 'NEXT_MAINTENANCE' && n.data?.bookingId === booking.id)!;
    expect(next.title).toContain('Next service for your');
    expect(next.body).toContain('engine oil change at 1,520 hours');
    expect(next.category).toBe('ENGINE_OIL');
    // The booking updates arrived in order, ending with the completion.
    const chain = box.items.filter((n) => n.data?.bookingId === booking.id).map((n) => n.type).reverse();
    expect(chain).toEqual(['BOOKING_RECEIVED', 'MECHANIC_ASSIGNED', 'JOB_EN_ROUTE', 'JOB_ARRIVED', 'WORK_STARTED', 'WORK_FINISHED', 'JOB_COMPLETED', 'NEXT_MAINTENANCE']);

    const sent = (await sender.get('/admin/messaging/suggestions?status=SENT').expect(200)).body.items.find((s: { tractor: { id: string } }) => s.tractor.id === alice.tractorId);
    expect(sent.outdatedReason).toBe('Done after the reminder was sent');
  });

  it('a customer who switched maintenance reminders off is suggested nothing', async () => {
    await prisma.tractorServiceRecord.create({ data: { tractorId: bala.tractorId, task: 'ENGINE_OIL_CHANGE', description: 'Engine oil', performedOn: new Date(new Date().toISOString().slice(0, 10)), engineHours: '100' } });
    await prisma.tractor.update({ where: { id: bala.tractorId }, data: { engineHours: '500' } });
    await bala.api.put('/me/notification-preferences', { maintenance: false }).expect(200);
    await sender.post('/admin/messaging/suggestions/scan').expect(200);
    const pending = (await sender.get('/admin/messaging/suggestions?status=PENDING').expect(200)).body.items;
    expect(pending.filter((s: { tractor: { id: string } }) => s.tractor.id === bala.tractorId)).toEqual([]);
    await bala.api.put('/me/notification-preferences', { maintenance: true }).expect(200);
  });
});

describe('access', () => {
  it('admins without the messaging permissions and customers cannot use any of it', async () => {
    await outsider.get('/admin/messaging/campaigns').expect(403);
    await outsider.get('/admin/messaging/overview').expect(403);
    await alice.api.get('/admin/messaging/campaigns').expect(403);
    await approver.post('/admin/messaging/campaigns', custom()).expect(403); // approving is not writing
    const overview = (await superAdmin.get('/admin/messaging/overview').expect(200)).body;
    expect(overview).toHaveProperty('pushEnabled', false);
    expect(overview.last30Days.sent).toBeGreaterThan(0);
  });

  it('tractors can be searched by their technical facts', async () => {
    const r = (await sender.get(`/admin/messaging/tractors?modelId=${world.modelId}&hpMin=40&hpMax=50`).expect(200)).body;
    const ids = r.items.map((t: { id: string }) => t.id);
    expect(ids).toEqual(expect.arrayContaining([alice.tractorId, bala.tractorId]));
    expect(ids).not.toContain(chetan.tractorId);
    expect((await sender.get(`/admin/messaging/tractors?hpMin=55`).expect(200)).body.items.map((t: { id: string }) => t.id)).toContain(chetan.tractorId);
  });
});
