import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, DEV_CODE, installSettings, registerPerson, uniquePhone } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, randomPoint, type Api, type TestCustomer, type TestMechanic, type World } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * The Profile sections of both apps, through the real API: profile photo, language, saved places (and what selecting
 * one changes elsewhere), changing the mobile number, Help & Support complaints, and closing the account.
 */
let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let world: World;
let customer: TestCustomer;
let other: TestCustomer;
let mechanic: TestMechanic;

const picture = (label: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`E2E profile photo ${label}`)]);
const upload = (token: string, body: Buffer) =>
  request(app.getHttpServer()).put('/api/v1/me/photo').set('Authorization', `Bearer ${token}`).set('Content-Type', 'image/png').set('X-File-Name', 'me.png').send(body);
const place = (p: { lat: number; lng: number }, label: string, extra: object = {}) => ({ label, addressLine: `Plot 4, ${label} road`, villageTown: 'Palsana', district: 'Sikar', state: 'Rajasthan', pincode: '332402', lat: p.lat, lng: p.lng, ...extra });

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  restoreSettings = await installSettings(prisma);
  world = await createWorld(prisma);
  customer = await createCustomer(app, prisma, world);
  other = await createCustomer(app, prisma, world);
  mechanic = await createMechanic(app, prisma, world, { at: randomPoint(), radiusKm: 40 });
});
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

describe('account and language', () => {
  it('reads the account and keeps the chosen language, which sign-in also reports', async () => {
    const before = await customer.api.get('/me/account').expect(200);
    expect(before.body).toMatchObject({ role: 'CUSTOMER', phone: customer.phone, preferredLanguage: 'en', photoUrl: null });
    await customer.api.patch('/me/account', { preferredLanguage: 'fr' }).expect(400);
    const after = await customer.api.patch('/me/account', { preferredLanguage: 'hi', email: 'kisan@example.com' }).expect(200);
    expect(after.body).toMatchObject({ preferredLanguage: 'hi', email: 'kisan@example.com' });
    expect((await customer.api.get('/auth/me').expect(200)).body.preferredLanguage).toBe('hi');
    // An empty email removes it.
    expect((await customer.api.patch('/me/account', { email: '' }).expect(200)).body.email).toBeNull();
  });

  it('is only for customers and mechanics', async () => {
    const admin = as(app, (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken);
    await admin.get('/me/account').expect(403);
  });
});

describe('profile photo', () => {
  it('uploads, shows and removes a photo; only its owner (and admins) can open it', async () => {
    await upload(customer.token, Buffer.from('not a picture')).expect(422);
    const set = await upload(customer.token, picture('a')).expect(200);
    const url = set.body.photoUrl as string;
    expect(url).toMatch(/^\/files\/[0-9a-f-]{36}$/);
    expect((await customer.api.get('/customer/profile').expect(200)).body.photoUrl).toBe(url);
    await customer.api.get(url).expect(200);
    await other.api.get(url).expect(404);

    // Changing it replaces the one shown.
    const changed = await upload(customer.token, picture('b')).expect(200);
    expect(changed.body.photoUrl).not.toBe(url);
    expect((await customer.api.delete('/me/photo').expect(200)).body.photoUrl).toBeNull();
  });

  it('works for mechanics too', async () => {
    const set = await upload(mechanic.token, picture('m')).expect(200);
    expect((await mechanic.api.get('/mechanic/profile').expect(200)).body.photoUrl).toBe(set.body.photoUrl);
  });
});

describe('saved places', () => {
  it('saves Home and Farm; selecting one moves the customer profile address, and only one is ever selected', async () => {
    const home = randomPoint();
    const farm = randomPoint();
    await customer.api.post('/me/addresses', place(home, 'TOWN')).expect(400);
    const h = await customer.api.post('/me/addresses', place(home, 'HOME')).expect(201);
    expect(h.body).toMatchObject({ title: 'Home', isSelected: true });
    expect((await customer.api.get('/customer/profile').expect(200)).body).toMatchObject({ lat: home.lat, lng: home.lng, villageTown: 'Palsana', pincode: '332402' });

    const f = await customer.api.post('/me/addresses', place(farm, 'FARM', { select: false })).expect(201);
    expect(f.body.isSelected).toBe(false);
    const o = await customer.api.post('/me/addresses', place(farm, 'OTHER', { name: "Uncle's field", select: false })).expect(201);
    expect(o.body.title).toBe("Uncle's field");

    await customer.api.post(`/me/addresses/${f.body.id}/select`).expect(200);
    const list = (await customer.api.get('/me/addresses').expect(200)).body as { id: string; isSelected: boolean }[];
    expect(list.filter((a) => a.isSelected).map((a) => a.id)).toEqual([f.body.id]);
    expect(list[0]!.id).toBe(f.body.id);
    expect((await customer.api.get('/customer/profile').expect(200)).body).toMatchObject({ lat: farm.lat, lng: farm.lng });

    // Editing the selected place moves the profile with it.
    const moved = randomPoint();
    await customer.api.put(`/me/addresses/${f.body.id}`, place(moved, 'FARM', { addressLine: 'Khasra 112, near the well' })).expect(200);
    expect((await customer.api.get('/customer/profile').expect(200)).body).toMatchObject({ lat: moved.lat, addressLine: 'Khasra 112, near the well' });

    // Nobody else can see, select or remove them.
    await other.api.post(`/me/addresses/${f.body.id}/select`).expect(404);
    await other.api.delete(`/me/addresses/${h.body.id}`).expect(404);
    expect((await other.api.get('/me/addresses').expect(200)).body).toEqual([]);

    await customer.api.delete(`/me/addresses/${o.body.id}`).expect(200);
    expect((await customer.api.get('/me/addresses').expect(200)).body).toHaveLength(2);
  });

  it("selecting a mechanic's place moves the centre of their working area and keeps the radius", async () => {
    const there = randomPoint();
    const created = await mechanic.api.post('/me/addresses', place(there, 'WORK')).expect(201);
    expect(created.body.isSelected).toBe(true);
    const profile = (await mechanic.api.get('/mechanic/profile').expect(200)).body;
    expect(profile.serviceArea).toMatchObject({ centerLat: there.lat, centerLng: there.lng, radiusKm: 40, label: 'Around Palsana' });
    const row = await prisma.mechanic.findUniqueOrThrow({ where: { id: mechanic.mechanicId } });
    expect(row.baseLat).toBe(there.lat);
  });
});

describe('changing the mobile number', () => {
  it('needs a code sent to the new number, refuses a number that has an account, and then signs in with the new one', async () => {
    const taken = await customer.api.post('/me/phone/request', { phone: other.phone }).expect(409);
    expect(taken.body.code).toBe('PHONE_IN_USE');
    await customer.api.post('/me/phone/request', { phone: customer.phone }).expect(422);
    await customer.api.post('/me/phone/request', { phone: '98765' }).expect(400);

    const fresh = uniquePhone();
    await customer.api.post('/me/phone/request', { phone: fresh }).expect(200);
    const wrong = DEV_CODE === '000000' ? '111111' : '000000';
    await customer.api.post('/me/phone/verify', { phone: fresh, code: wrong }).expect(401);
    const done = await customer.api.post('/me/phone/verify', { phone: fresh, code: DEV_CODE }).expect(200);
    expect(done.body.phone).toBe(fresh);
    expect((await customer.api.get('/auth/me').expect(200)).body.phone).toBe(fresh);
    customer.phone = fresh;
  });
});

describe('Help & Support', () => {
  let complaintId: string;
  let support: Api;
  let reader: Api;
  let stranger: Api;

  beforeAll(async () => {
    const login = async (permissions: string[]) => as(app, (await createAdminAndLogin(app, { role: 'ADMIN', permissions })).tokens.accessToken);
    support = await login(['support.read', 'support.manage']);
    reader = await login(['support.read']);
    stranger = await login(['bookings.read']);
  });

  it('lets a customer raise a complaint about one of their own bookings only', async () => {
    const booking = await customer.api.post('/bookings', bookingBody(world, customer, { at: randomPoint() })).expect(201);
    await other.api.post('/me/complaints', { kind: 'COMPLAINT', subject: 'Late', description: 'The mechanic came three hours late.', bookingId: booking.body.id }).expect(422);
    await customer.api.post('/me/complaints', { kind: 'REFUND_REQUEST', subject: 'Refund', description: 'Please refund the visit charge.' }).expect(400);
    await customer.api.post('/me/complaints', { kind: 'COMPLAINT', subject: 'Late', description: 'short' }).expect(400);
    const raised = await customer.api.post('/me/complaints', { kind: 'COMPLAINT', subject: 'Mechanic was late', description: 'The mechanic came three hours late.', bookingId: booking.body.id }).expect(201);
    expect(raised.body).toMatchObject({ status: 'OPEN', isOpen: true, bookingNo: booking.body.bookingNo });
    complaintId = raised.body.id as string;
    const mine = (await customer.api.get('/me/complaints').expect(200)).body as { id: string }[];
    expect(mine.map((c) => c.id)).toContain(complaintId);
    expect((await other.api.get('/me/complaints').expect(200)).body).toEqual([]);
    // Clean up the booking so the account can be closed below.
    await customer.api.post(`/bookings/${booking.body.id}/cancel`, { reason: 'E2E test done' }).expect(200);
  });

  it('reaches the support team, who resolve it; the customer then sees the resolution', async () => {
    await stranger.get('/admin/complaints').expect(403);
    const queue = (await reader.get('/admin/complaints?status=OPEN').expect(200)).body as { id: string; raisedBy: { phone: string } }[];
    expect(queue.find((c) => c.id === complaintId)?.raisedBy.phone).toBe(customer.phone);
    await reader.patch(`/admin/complaints/${complaintId}`, { status: 'RESOLVED' }).expect(403);
    const resolved = await support.patch(`/admin/complaints/${complaintId}`, { status: 'RESOLVED', resolution: 'We spoke to the mechanic and refunded the visit charge.', adminNotes: 'Mechanic warned' }).expect(200);
    expect(resolved.body.resolvedAt).not.toBeNull();
    const seen = ((await customer.api.get('/me/complaints').expect(200)).body as { id: string; status: string; resolution: string; adminNotes?: string }[]).find((c) => c.id === complaintId)!;
    expect(seen).toMatchObject({ status: 'RESOLVED', resolution: 'We spoke to the mechanic and refunded the visit charge.' });
    expect(seen.adminNotes).toBeUndefined();
  });

  it('a mechanic can raise a help request too', async () => {
    await mechanic.api.post('/me/complaints', { kind: 'SUPPORT', subject: 'Payout question', description: 'When is the next settlement paid?' }).expect(201);
  });
});

describe('closing the account', () => {
  it('is refused while a booking is open', async () => {
    const open = await other.api.post('/bookings', bookingBody(world, other, { at: randomPoint() })).expect(201);
    const refused = await other.api.post('/me/account/delete', { confirm: 'DELETE' }).expect(409);
    expect(refused.body.code).toBe('ACCOUNT_HAS_OPEN_BOOKINGS');
    await other.api.post(`/bookings/${open.body.id}/cancel`, { reason: 'E2E test done' }).expect(200);
  });

  it('needs DELETE typed, then signs the person out everywhere and frees the number', async () => {
    await other.api.post('/me/account/delete', { confirm: 'yes' }).expect(400);
    await other.api.post('/me/addresses', place(randomPoint(), 'HOME')).expect(201);
    await other.api.post('/me/account/delete', { confirm: 'DELETE', reason: 'Sold my tractor' }).expect(200);
    await other.api.get('/auth/me').expect(401);
    expect(await prisma.savedAddress.count({ where: { userId: other.userId } })).toBe(0);
    // The number registers again as a new account (the resend cooldown from its first sign-up is cleared first).
    await prisma.otpChallenge.deleteMany({ where: { phone: other.phone } });
    const again = await registerPerson(app, 'customer', other.phone, 'Returning Customer');
    expect(again.userId).not.toBe(other.userId);
  });
});

describe('public config', () => {
  it('tells the apps which support contacts and legal pages exist (null when not set up)', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/public/config').expect(200);
    expect(res.body.support).toHaveProperty('phone');
    expect(res.body.support).toHaveProperty('whatsapp');
    expect(res.body.legal).toHaveProperty('termsUrl');
  });
});

describe('address search', () => {
  it('checks what it is asked before asking a geocoder', async () => {
    await customer.api.get('/geo/search?q=ab').expect(400);
    await customer.api.get('/geo/reverse?lat=200&lng=75').expect(400);
    await request(app.getHttpServer()).get('/api/v1/geo/search?q=Sikar').expect(401);
  });
});
