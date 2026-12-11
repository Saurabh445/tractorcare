import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, DEV_CODE, installSettings } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, northBy, randomPoint, type Api, type TestCustomer, type TestMechanic } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/** Pictures on a booking: the customer's of the problem, the mechanic's before / inspection / progress / after. */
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

// The server checks the real bytes, so a test picture needs the right signature. Distinct bytes give distinct files.
const picture = (label: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`E2E booking photo ${label}`)]);
const upload = (path: string, token: string, body: Buffer | string = picture('a'), type = 'image/png') =>
  request(app.getHttpServer()).post(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).set('Content-Type', type).set('x-file-name', 'field.png').send(body);
const download = (url: string, token: string) => request(app.getHttpServer()).get(`/api/v1${url}`).set('Authorization', `Bearer ${token}`);

interface Scene {
  customer: TestCustomer;
  mechanic: TestMechanic;
  world: Awaited<ReturnType<typeof createWorld>>;
  site: ReturnType<typeof randomPoint>;
  id: string;
}

/** A booking assigned to a mechanic; `upTo` moves it along (assigned > en-route > arrived). */
async function scene(upTo: 'requested' | 'assigned' | 'arrived' = 'arrived'): Promise<Scene> {
  const world = await createWorld(prisma);
  const customer = await createCustomer(app, prisma, world);
  const site = randomPoint();
  const mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
  const id = (await customer.api.post('/bookings', bookingBody(world, customer, { at: site })).expect(201)).body.id as string;
  if (upTo !== 'requested') await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: mechanic.mechanicId }).expect(200);
  if (upTo === 'arrived') for (const step of ['en-route', 'arrived']) await mechanic.api.post(`/mechanic/jobs/${id}/${step}`).expect(200);
  return { customer, mechanic, world, site, id };
}

const customerView = async (s: Scene) => (await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body as Body;
const mechanicView = async (s: Scene) => (await s.mechanic.api.get(`/mechanic/jobs/${s.id}`).expect(200)).body as Body;

describe("the customer's pictures of the problem", () => {
  it('are added to their own booking, labelled as theirs, and seen by the customer, the assigned mechanic and an admin', async () => {
    const s = await scene('assigned');
    const first = await upload(`/bookings/${s.id}/photos?caption=${encodeURIComponent('Oil leaking near the clutch')}`, s.customer.token, picture('leak')).expect(200);
    expect(first.body.photos).toHaveLength(1);
    expect(first.body.photos[0]).toMatchObject({ purpose: 'REQUEST', by: 'CUSTOMER', caption: 'Oil leaking near the clutch', url: expect.stringMatching(/^\/files\/[0-9a-f-]{36}$/) });
    await upload(`/bookings/${s.id}/photos`, s.customer.token, picture('second')).expect(200);

    const mine = await customerView(s);
    expect(mine.photos).toHaveLength(2);
    expect(mine.canAddPhotos).toBe(true);
    expect(mine.photoPurposes).toEqual([]);

    const theirs = await mechanicView(s);
    expect(theirs.photos.map((p: Body) => p.purpose)).toEqual(['REQUEST', 'REQUEST']);
    const adminView = (await admin.get(`/admin/bookings/${s.id}`).expect(200)).body as Body;
    expect(adminView.photos).toHaveLength(2);
    expect(await prisma.auditLog.count({ where: { entityId: s.id, action: 'booking.photo_add' } })).toBe(2);
  });

  it('are refused on somebody else\'s booking, with the same answer as a booking that does not exist', async () => {
    const s = await scene('requested');
    const other = await createCustomer(app, prisma, s.world);
    const res = await upload(`/bookings/${s.id}/photos`, other.token).expect(404);
    expect(res.body.code).toBe('BOOKING_NOT_FOUND');
    expect((await customerView(s)).photos).toEqual([]);
  });

  it('are refused from a mechanic or without signing in', async () => {
    const s = await scene('assigned');
    await upload(`/bookings/${s.id}/photos`, s.mechanic.token).expect(403);
    await request(app.getHttpServer()).post(`/api/v1/bookings/${s.id}/photos`).set('Content-Type', 'image/png').send(picture('x')).expect(401);
  });

  it('stop being accepted once the booking is over', async () => {
    const s = await scene('requested');
    await s.customer.api.post(`/bookings/${s.id}/cancel`, { reason: 'E2E: changed my mind' }).expect(200);
    const res = await upload(`/bookings/${s.id}/photos`, s.customer.token).expect(409);
    expect(res.body.code).toBe('PHOTO_NOT_ALLOWED_NOW');
    expect((await customerView(s)).canAddPhotos).toBe(false);
  });

  it('are capped per booking, so storage cannot be filled by one request', async () => {
    const s = await scene('requested');
    for (let i = 0; i < 6; i++) await upload(`/bookings/${s.id}/photos`, s.customer.token, picture(`cap-${i}`)).expect(200);
    const res = await upload(`/bookings/${s.id}/photos`, s.customer.token, picture('cap-7')).expect(409);
    expect(res.body.code).toBe('PHOTO_LIMIT_REACHED');
    expect((await customerView(s)).photos).toHaveLength(6);
  });

  it('must be real pictures within the size limit, and nothing is saved when one is refused', async () => {
    const s = await scene('requested');
    const notAPicture = await upload(`/bookings/${s.id}/photos`, s.customer.token, Buffer.from('MZ this is an executable, not a picture'), 'image/png').expect(422);
    expect(notAPicture.body.code).toBe('IMAGE_TYPE_NOT_ALLOWED');
    await upload(`/bookings/${s.id}/photos`, s.customer.token, Buffer.alloc(0), 'image/png').expect(422);
    // wrong content type: the picture parser does not take it, so there is no picture body at all
    await upload(`/bookings/${s.id}/photos`, s.customer.token, picture('x'), 'application/pdf').expect(422);
    const tooBig = await upload(`/bookings/${s.id}/photos`, s.customer.token, Buffer.concat([picture('big'), Buffer.alloc(6 * 1024 * 1024)]), 'image/png');
    expect([413]).toContain(tooBig.status);
    expect((await customerView(s)).photos).toEqual([]);
    expect(await prisma.attachment.count({ where: { bookingId: s.id } })).toBe(0);
  });

  it('take an optional caption of at most 140 characters', async () => {
    const s = await scene('requested');
    const long = await upload(`/bookings/${s.id}/photos?caption=${'x'.repeat(141)}`, s.customer.token).expect(422);
    expect(long.body.code).toBe('PHOTO_CAPTION_INVALID');
    const blank = await upload(`/bookings/${s.id}/photos?caption=%20%20`, s.customer.token, picture('blank')).expect(200);
    expect(blank.body.photos[0].caption).toBeNull();
  });
});

describe("the mechanic's pictures follow the job", () => {
  it('open stage by stage, and the server says which purposes are open right now', async () => {
    const s = await scene('assigned');
    expect((await mechanicView(s)).photoPurposes).toEqual([]);
    // not yet there: nothing can be added
    const early = await upload(`/mechanic/jobs/${s.id}/photos?purpose=BEFORE`, s.mechanic.token).expect(409);
    expect(early.body.code).toBe('PHOTO_NOT_ALLOWED_NOW');

    for (const step of ['en-route', 'arrived']) await s.mechanic.api.post(`/mechanic/jobs/${s.id}/${step}`).expect(200);
    expect((await mechanicView(s)).photoPurposes).toEqual(['BEFORE']);
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=BEFORE&caption=Left%20side`, s.mechanic.token, picture('before')).expect(200);
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=AFTER`, s.mechanic.token).expect(409); // work has not started

    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    expect((await mechanicView(s)).photoPurposes).toEqual(['BEFORE', 'INSPECTION']);
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=INSPECTION`, s.mechanic.token, picture('worn plate')).expect(200);
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=PROGRESS`, s.mechanic.token).expect(409); // inspecting is not working

    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(200);
    expect((await mechanicView(s)).photoPurposes).toEqual(['BEFORE', 'PROGRESS', 'AFTER']);
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=PROGRESS`, s.mechanic.token, picture('progress')).expect(200);

    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/work-done`, { workSummary: 'Done' }).expect(200);
    expect((await mechanicView(s)).photoPurposes).toEqual(['AFTER']);
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=AFTER&caption=Finished`, s.mechanic.token, picture('after')).expect(200);
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=PROGRESS`, s.mechanic.token).expect(409);

    const view = await mechanicView(s);
    expect(view.photos.map((p: Body) => `${p.purpose}/${p.by}`)).toEqual(['BEFORE/MECHANIC', 'INSPECTION/MECHANIC', 'PROGRESS/MECHANIC', 'AFTER/MECHANIC']);
    // the customer sees the same pictures, labelled as the mechanic's
    const mine = await customerView(s);
    expect(mine.photos.map((p: Body) => p.purpose)).toEqual(['BEFORE', 'INSPECTION', 'PROGRESS', 'AFTER']);
    expect(mine.photoPurposes).toEqual([]);

    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/complete`, { code: DEV_CODE }).expect(200);
    expect((await mechanicView(s)).photoPurposes).toEqual([]);
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=AFTER`, s.mechanic.token).expect(409);
  });

  it('need a known purpose', async () => {
    const s = await scene('arrived');
    for (const q of ['', '?purpose=', '?purpose=REQUEST', '?purpose=before', '?purpose=SELFIE']) {
      const res = await upload(`/mechanic/jobs/${s.id}/photos${q}`, s.mechanic.token).expect(422);
      expect(res.body.code, q).toBe('PHOTO_PURPOSE_INVALID');
    }
  });

  it('are refused for a job that is not theirs, a customer, or a signed-out caller', async () => {
    const s = await scene('arrived');
    const stranger = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 2) });
    const res = await upload(`/mechanic/jobs/${s.id}/photos?purpose=BEFORE`, stranger.token).expect(404);
    expect(res.body.code).toBe('JOB_NOT_FOUND');
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=BEFORE`, s.customer.token).expect(403);
    await request(app.getHttpServer()).post(`/api/v1/mechanic/jobs/${s.id}/photos?purpose=BEFORE`).set('Content-Type', 'image/png').send(picture('x')).expect(401);
    expect(await prisma.attachment.count({ where: { bookingId: s.id } })).toBe(0);
  });

  it('are capped per purpose', async () => {
    const s = await scene('arrived');
    for (let i = 0; i < 6; i++) await upload(`/mechanic/jobs/${s.id}/photos?purpose=BEFORE`, s.mechanic.token, picture(`b-${i}`)).expect(200);
    const res = await upload(`/mechanic/jobs/${s.id}/photos?purpose=BEFORE`, s.mechanic.token, picture('b-7')).expect(409);
    expect(res.body.code).toBe('PHOTO_LIMIT_REACHED');
  });

  it('are not touched by the booking tracker or the status history', async () => {
    const s = await scene('arrived');
    const before = await mechanicView(s);
    await upload(`/mechanic/jobs/${s.id}/photos?purpose=BEFORE`, s.mechanic.token, picture('quiet')).expect(200);
    const after = await mechanicView(s);
    expect(after.tracker).toEqual(before.tracker);
    expect(after.timeline).toEqual(before.timeline);
  });
});

describe('who can open a picture', () => {
  it('is the booking\'s customer, the assigned mechanic, the uploader and admins, and nobody else', async () => {
    const s = await scene('assigned');
    const sent = await upload(`/bookings/${s.id}/photos`, s.customer.token, picture('private')).expect(200);
    const url = sent.body.photos[0].url as string;

    const ok = await download(url, s.customer.token).expect(200);
    expect(ok.headers['content-type']).toBe('image/png');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    await download(url, s.mechanic.token).expect(200);
    await download(url, (await createAdminAndLogin(app, { role: 'ADMIN', permissions: ['bookings.read'] })).tokens.accessToken).expect(200);

    const otherCustomer = await createCustomer(app, prisma, s.world);
    const stranger = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 2) });
    await download(url, otherCustomer.token).expect(404);
    await download(url, stranger.token).expect(404);
    await request(app.getHttpServer()).get(`/api/v1${url}`).expect(401);
  });

  it('is withdrawn from a mechanic once the booking is reassigned, but the new mechanic can open it', async () => {
    const s = await scene('assigned');
    const url = (await upload(`/bookings/${s.id}/photos`, s.customer.token, picture('handover')).expect(200)).body.photos[0].url as string;
    await download(url, s.mechanic.token).expect(200);

    const second = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 2) });
    await admin.post(`/admin/bookings/${s.id}/assign`, { mechanicId: second.mechanicId }).expect(200);
    await download(url, second.token).expect(200);
    await download(url, s.mechanic.token).expect(404);
  });

  it('keeps pictures private: they are not public media', async () => {
    const s = await scene('requested');
    const url = (await upload(`/bookings/${s.id}/photos`, s.customer.token, picture('sens')).expect(200)).body.photos[0].url as string;
    const file = await prisma.file.findUniqueOrThrow({ where: { id: url.split('/').pop()! } });
    expect(file.sensitivity).toBe('PRIVATE');
    expect(file.mimeType).toBe('image/png');
  });
});
