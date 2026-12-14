import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, DEV_CODE, installSettings } from './support/auth-helpers.js';
import { as, createCustomer, createMechanic, createWorld, northBy, randomPoint, type Api, type TestCustomer, type TestMechanic } from './support/domain-helpers.js';
import { bookingBody } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * The design deck's "Next" features: the owner's rating of a completed job, the mechanic's inspection checklist and a
 * photo of the hour meter with a reading.
 */
let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let admin: Api;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  restoreSettings = await installSettings(prisma);
  admin = as(app, (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken);
});
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const picture = (label: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`E2E meter photo ${label}`)]);

interface Scene {
  customer: TestCustomer;
  mechanic: TestMechanic;
  id: string;
}

/** An unpriced repair with a mechanic who has arrived and started the inspection. */
async function inspecting(): Promise<Scene> {
  const world = await createWorld(prisma);
  const customer = await createCustomer(app, prisma, world);
  const site = randomPoint();
  const mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
  const date = bookingBody(world, customer, { at: site }).date;
  const id = (
    await customer.api
      .post('/bookings', { tractorId: customer.tractorId, date, timeSlotId: world.slotId, serviceAddress: 'E2E farm road', serviceLat: site.lat, serviceLng: site.lng, requestKind: 'REPAIR', customerNotes: 'Brakes feel soft' })
      .expect(201)
  ).body.id as string;
  await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: mechanic.mechanicId }).expect(200);
  for (const step of ['en-route', 'arrived', 'inspection/start']) await mechanic.api.post(`/mechanic/jobs/${id}/${step}`).expect(200);
  return { customer, mechanic, id };
}

async function completed(): Promise<Scene> {
  const s = await inspecting();
  await s.mechanic.api.post(`/mechanic/jobs/${s.id}/estimate`, { items: [{ type: 'LABOUR', description: 'Brake adjustment', quantity: 1, unitPrice: '400.00' }] }).expect(200);
  const estimate = ((await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body.estimates as Body[]).at(-1)!;
  await s.customer.api.post(`/bookings/${s.id}/estimates/${estimate.id}/approve`, {}).expect(200);
  await s.mechanic.api.post(`/mechanic/jobs/${s.id}/work-done`, { workSummary: 'Brakes adjusted' }).expect(200);
  await s.mechanic.api.post(`/mechanic/jobs/${s.id}/complete`, { code: DEV_CODE }).expect(200);
  return s;
}

describe('the inspection checklist', () => {
  it('is saved with the findings, shown to the customer and the admin, and kept when an older app saves without it', async () => {
    const s = await inspecting();
    const checklist = [
      { item: 'Engine oil level and colour', result: 'OK' },
      { item: 'Fuel filter', result: 'REPLACE', note: 'Clogged' },
      { item: 'Brakes (left and right)', result: 'FIX' },
    ];
    const saved = (await s.mechanic.api.put(`/mechanic/jobs/${s.id}/inspection`, { summary: 'Brakes need adjusting', checklist }).expect(200)).body;
    expect(saved.job.inspectionChecklist).toEqual([
      { item: 'Engine oil level and colour', result: 'OK', note: null },
      { item: 'Fuel filter', result: 'REPLACE', note: 'Clogged' },
      { item: 'Brakes (left and right)', result: 'FIX', note: null },
    ]);
    expect((await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body.job.inspectionChecklist).toHaveLength(3);
    expect((await admin.get(`/admin/bookings/${s.id}`).expect(200)).body.job.inspectionChecklist).toHaveLength(3);

    const older = (await s.mechanic.api.put(`/mechanic/jobs/${s.id}/inspection`, { summary: 'Only text' }).expect(200)).body;
    expect(older.job.inspectionChecklist).toHaveLength(3);
  });

  it('rejects an unknown result and a nameless item', async () => {
    const s = await inspecting();
    await s.mechanic.api.put(`/mechanic/jobs/${s.id}/inspection`, { checklist: [{ item: 'Tyres', result: 'BROKEN' }] }).expect(400);
    await s.mechanic.api.put(`/mechanic/jobs/${s.id}/inspection`, { checklist: [{ item: '', result: 'OK' }] }).expect(400);
  });
});

describe("the owner's rating of a job", () => {
  it('is offered only once the job is completed, counts once, and moves the mechanic\'s average', async () => {
    const s = await inspecting();
    const before = (await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body;
    expect(before.canReview).toBe(false);
    expect((await s.customer.api.post(`/bookings/${s.id}/review`, { rating: 5 }).expect(409)).body.code).toBe('REVIEW_NOT_ALLOWED_NOW');

    const done = await completed();
    const ready = (await done.customer.api.get(`/bookings/${done.id}`).expect(200)).body;
    expect(ready).toMatchObject({ canReview: true, review: null });

    await done.customer.api.post(`/bookings/${done.id}/review`, { rating: 6 }).expect(400);
    await done.customer.api.post(`/bookings/${done.id}/review`, { rating: 4, tags: ['RUDE'] }).expect(400);

    const rated = (await done.customer.api.post(`/bookings/${done.id}/review`, { rating: 4, tags: ['ON_TIME', 'FAIR_PRICE'], comment: '  Good work  ' }).expect(200)).body;
    expect(rated).toMatchObject({ canReview: false, review: { rating: 4, tags: ['ON_TIME', 'FAIR_PRICE'], comment: 'Good work', status: 'VISIBLE' } });
    expect(rated.mechanic).toMatchObject({ ratingAvg: '4', ratingCount: 1 });
    expect((await done.customer.api.post(`/bookings/${done.id}/review`, { rating: 1 }).expect(409)).body.code).toBe('REVIEW_EXISTS');

    // The mechanic sees it on the job.
    expect((await done.mechanic.api.get(`/mechanic/jobs/${done.id}`).expect(200)).body.review).toMatchObject({ rating: 4 });

    // Another customer cannot rate it.
    const world = await createWorld(prisma);
    const stranger = await createCustomer(app, prisma, world);
    await stranger.api.post(`/bookings/${done.id}/review`, { rating: 1 }).expect(404);
  });

  it('can be hidden by an admin, which removes it from the average and from the mechanic', async () => {
    const s = await completed();
    await s.customer.api.post(`/bookings/${s.id}/review`, { rating: 2 }).expect(200);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/review/status`).expect(404);
    const hidden = (await admin.post(`/admin/bookings/${s.id}/review/status`, { status: 'HIDDEN' }).expect(200)).body;
    expect(hidden.review).toMatchObject({ status: 'HIDDEN' });
    const mech = await prisma.mechanic.findUniqueOrThrow({ where: { id: s.mechanic.mechanicId } });
    expect(mech.ratingCount).toBe(0);
    expect((await s.mechanic.api.get(`/mechanic/jobs/${s.id}`).expect(200)).body.review).toBeNull();
    await admin.post(`/admin/bookings/${s.id}/review/status`, { status: 'VISIBLE' }).expect(200);
    expect((await prisma.mechanic.findUniqueOrThrow({ where: { id: s.mechanic.mechanicId } })).ratingCount).toBe(1);
  });
});

describe('a photo of the hour meter', () => {
  const upload = (path: string, token: string, body: Buffer) =>
    request(app.getHttpServer()).post(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).set('Content-Type', 'image/png').set('x-file-name', 'meter.png').send(body);

  it('is added once to a reading the owner gave, shown in the history, and readable by the owner and admins only', async () => {
    const world = await createWorld(prisma);
    const owner = await createCustomer(app, prisma, world);
    const saved = (await owner.api.put(`/customer/tractors/${owner.tractorId}/hours`, { hours: 120.5 }).expect(200)).body;
    const readingId = saved.reading.id as string;
    expect(saved.reading.photoUrl).toBeNull();

    const withPhoto = (await upload(`/customer/tractors/${owner.tractorId}/hours/${readingId}/photo`, owner.token, picture('a')).expect(200)).body;
    expect(withPhoto.reading.photoUrl).toMatch(/^\/files\//);
    expect((await upload(`/customer/tractors/${owner.tractorId}/hours/${readingId}/photo`, owner.token, picture('b')).expect(409)).body.code).toBe('METER_PHOTO_EXISTS');

    const history = (await owner.api.get(`/customer/tractors/${owner.tractorId}/hours`).expect(200)).body;
    expect(history.items[0].photoUrl).toBe(withPhoto.reading.photoUrl);
    await owner.api.get(withPhoto.reading.photoUrl).expect(200);
    await admin.get(withPhoto.reading.photoUrl).expect(200);

    // Someone else's tractor or file: not found.
    const other = await createCustomer(app, prisma, world);
    await upload(`/customer/tractors/${owner.tractorId}/hours/${readingId}/photo`, other.token, picture('c')).expect(404);
    await other.api.get(withPhoto.reading.photoUrl).expect(404);
    // Not a picture.
    const second = (await owner.api.put(`/customer/tractors/${owner.tractorId}/hours`, { hours: 130, confirm: true }).expect(200)).body;
    await upload(`/customer/tractors/${owner.tractorId}/hours/${second.reading.id}/photo`, owner.token, Buffer.from('not an image')).expect(422);
  });
});

describe("the mechanic's live location while on the way", () => {
  it('is shared only while EN_ROUTE, shown to the customer and admin, and cleared on arrival', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    const site = randomPoint();
    const mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 5) });
    const id = (await customer.api.post('/bookings', bookingBody(world, customer, { at: site })).expect(201)).body.id as string;
    await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: mechanic.mechanicId }).expect(200);

    // Before setting off there is nothing to share.
    expect((await mechanic.api.put(`/mechanic/jobs/${id}/location`, { lat: site.lat, lng: site.lng }).expect(409)).body.code).toBe('LOCATION_NOT_NEEDED');

    await mechanic.api.post(`/mechanic/jobs/${id}/en-route`).expect(200);
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.job.liveLocation).toBeNull();
    await mechanic.api.put(`/mechanic/jobs/${id}/location`, { lat: 91, lng: 0 }).expect(400);
    const point = { lat: site.lat + 0.01, lng: site.lng, accuracyM: 12 };
    expect((await mechanic.api.put(`/mechanic/jobs/${id}/location`, point).expect(200)).body.sharedAt).toEqual(expect.any(String));

    const seen = (await customer.api.get(`/bookings/${id}`).expect(200)).body.job.liveLocation;
    expect(seen).toMatchObject(point);
    expect((await admin.get(`/admin/bookings/${id}`).expect(200)).body.job.liveLocation).toMatchObject(point);

    // Another mechanic cannot move this one.
    const other = await createMechanic(app, prisma, world, { at: northBy(site, 9) });
    await other.api.put(`/mechanic/jobs/${id}/location`, point).expect(404);

    // A point older than 15 minutes is not shown as live.
    await prisma.jobRecord.update({ where: { bookingId: id }, data: { liveAt: new Date(Date.now() - 16 * 60_000) } });
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.job.liveLocation).toBeNull();

    await mechanic.api.put(`/mechanic/jobs/${id}/location`, point).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${id}/arrived`, {}).expect(200);
    const job = await prisma.jobRecord.findUniqueOrThrow({ where: { bookingId: id } });
    expect([job.liveLat, job.liveLng, job.liveAt]).toEqual([null, null, null]);
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.job.liveLocation).toBeNull();
  });
});
