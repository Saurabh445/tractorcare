import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, installSettings, registerPerson, uniqueName } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, dayFromNow, northBy, randomPoint, type Api, type World } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let admin: Api;
let world: World;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  restoreSettings = await installSettings(prisma, { dispatchMode: 'automatic' });
  world = await createWorld(prisma);
  admin = as(app, (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken);
});
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

describe('catalogue and pricing', () => {
  it('lets an admin create a service and price it for a general case, a horsepower range and one exact model', async () => {
    const created = await admin.post('/admin/catalogue/services', { categoryId: world.categoryId, name: uniqueName('Hydraulic check'), estimatedDurationMin: 90 }).expect(201);
    const serviceId = created.body.id as string;
    const customer = await createCustomer(app, prisma, world); // the world's model is 45 hp

    const listing = async () => {
      const res = await customer.api.get(`/catalogue/services?tractorId=${customer.tractorId}`).expect(200);
      return (res.body as { id: string; price: { basePrice: string } | null }[]).find((s) => s.id === serviceId);
    };
    const priceOf = async () => (await listing())?.price?.basePrice ?? null;
    expect(await priceOf()).toBeNull(); // no price yet

    await admin.post(`/admin/catalogue/services/${serviceId}/pricing`, { basePrice: '800', labourCharge: '100' }).expect(201);
    expect(await priceOf()).toBe('800.00');
    await admin.post(`/admin/catalogue/services/${serviceId}/pricing`, { hpMin: 40, hpMax: 50, basePrice: '900' }).expect(201);
    expect(await priceOf()).toBe('900.00'); // the horsepower range is more specific than the general price
    const exact = await admin.post(`/admin/catalogue/services/${serviceId}/pricing`, { tractorModelId: world.modelId, basePrice: '950' }).expect(201);
    expect(await priceOf()).toBe('950.00'); // the exact model is the most specific

    await admin.patch(`/admin/catalogue/pricing/${exact.body.id}`, { isActive: false }).expect(200);
    expect(await priceOf()).toBe('900.00');
    await admin.patch(`/admin/catalogue/services/${serviceId}`, { isActive: false }).expect(200);
    expect(await listing()).toBeUndefined(); // switched-off services are no longer offered at all
    const adminView = await admin.get('/admin/catalogue/services?includeInactive=true').expect(200);
    const row = (adminView.body as { id: string; isActive: boolean; pricing: unknown[] }[]).find((s) => s.id === serviceId)!;
    expect(row).toMatchObject({ isActive: false });
    expect(row.pricing).toHaveLength(3);
  });

  it('rejects pricing that makes no sense', async () => {
    const svc = await admin.post('/admin/catalogue/services', { categoryId: world.categoryId, name: uniqueName('Odd service') }).expect(201);
    const url = `/admin/catalogue/services/${svc.body.id}/pricing`;
    await admin.post(url, { basePrice: '-5' }).expect(400);
    await admin.post(url, { basePrice: '10.999' }).expect(400);
    await admin.post(url, { basePrice: '1e3' }).expect(400);
    expect((await admin.post(url, { basePrice: '10', hpMin: 50, hpMax: 40 }).expect(400)).body.code).toBe('PRICING_HP_RANGE');
    expect((await admin.post(url, { basePrice: '10', tractorModelId: world.modelId, hpMin: 40 }).expect(400)).body.code).toBe('PRICING_SCOPE_AMBIGUOUS');
    expect((await admin.post(url, { basePrice: '10', validFrom: '2026-12-10T00:00:00Z', validTo: '2026-12-01T00:00:00Z' }).expect(400)).body.code).toBe('PRICING_PERIOD');
  });

  it('keeps tax, brand, model and time-slot rules honest, and audits every change', async () => {
    const code = `X${Date.now().toString(36)}`.slice(0, 12);
    await admin.post('/admin/catalogue/tax-rates', { code, name: 'Test tax', rate: '12.5' }).expect(201);
    expect((await admin.post('/admin/catalogue/tax-rates', { code, name: 'Again', rate: '5' }).expect(409)).body.code).toBe('TAX_RATE_EXISTS');
    expect((await admin.post('/admin/catalogue/tax-rates', { code: `${code}b`, name: 'Too much', rate: '101' }).expect(400)).body.code).toBe('TAX_RATE_RANGE');

    const brand = await admin.post('/admin/catalogue/tractor-brands', { name: uniqueName('Brand') }).expect(201);
    await admin.post('/admin/catalogue/tractor-models', { brandId: brand.body.id, name: 'M1', horsepower: 35 }).expect(201);
    expect((await admin.post('/admin/catalogue/tractor-models', { brandId: brand.body.id, name: 'M1' }).expect(409)).body.code).toBe('MODEL_EXISTS');

    expect((await admin.post('/admin/catalogue/time-slots', { label: 'Bad', start: '12:00', end: '11:00' }).expect(400)).body.code).toBe('TIME_SLOT_RANGE');
    const slot = await admin.post('/admin/catalogue/time-slots', { label: uniqueName('Slot'), start: '13:00', end: '15:30' }).expect(201);
    await admin.patch(`/admin/catalogue/time-slots/${slot.body.id}`, { end: '12:30' }).expect(400);
    await admin.patch(`/admin/catalogue/time-slots/${slot.body.id}`, { isActive: false }).expect(200);

    const audited = await prisma.auditLog.findMany({ where: { action: { startsWith: 'catalogue.' }, entityId: { in: [slot.body.id as string, brand.body.id as string] } } });
    expect(audited.map((a) => a.action).sort()).toEqual(['catalogue.brand_create', 'catalogue.time_slot_create', 'catalogue.time_slot_update']);
  });

  it('refuses a service that is not offered for the tractor, and one that needs a custom quote', async () => {
    const customer = await createCustomer(app, prisma, world);
    const site = randomPoint();
    const otherBrand = await prisma.tractorBrand.create({ data: { name: uniqueName('Other brand') } });
    await prisma.serviceTractorApplicability.create({ data: { serviceId: world.servicePlainId, tractorBrandId: otherBrand.id } });
    const res = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, serviceIds: [world.servicePlainId] })).expect(422);
    expect(res.body.code).toBe('SERVICE_NOT_FOR_TRACTOR');
    const listed = await customer.api.get(`/catalogue/services?tractorId=${customer.tractorId}`).expect(200);
    expect((listed.body as { id: string; applicable: boolean; price: unknown }[]).find((s) => s.id === world.servicePlainId)).toMatchObject({ applicable: false, price: null });
    await prisma.serviceTractorApplicability.deleteMany({ where: { serviceId: world.servicePlainId } });

    await prisma.service.update({ where: { id: world.serviceTaxedId }, data: { requiresQuotation: true } });
    const quote = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, serviceIds: [world.serviceTaxedId], date: dayFromNow(3) })).expect(422);
    expect(quote.body.code).toBe('QUOTATION_REQUIRED');
    await prisma.service.update({ where: { id: world.serviceTaxedId }, data: { requiresQuotation: false } });
  });
});

describe('customer tractors', () => {
  it('adds a tractor from the catalogue or by hand, tidies the registration number, and never shows it to anyone else', async () => {
    const owner = await createCustomer(app, prisma, world);
    const other = await createCustomer(app, prisma, world);

    const tag = randomBytes(3).toString('hex'); // the test database persists between runs: registrations must be unique per run
    const byHand = await owner.api.post('/customer/tractors', { brandOther: 'Homemade', modelOther: 'Special', registrationNumber: `rj 14 ab ${tag}`, engineHours: 120.5 }).expect(201);
    expect(byHand.body).toMatchObject({ displayName: 'Homemade Special', registrationNumber: `RJ14AB${tag.toUpperCase()}`, engineHours: '120.5', tractorModelId: null });

    const dup = await other.api.post('/customer/tractors', { brandOther: 'Xx', modelOther: 'Yy', registrationNumber: `RJ14AB${tag.toUpperCase()}` }).expect(409);
    expect(dup.body.code).toBe('TRACTOR_REGISTRATION_EXISTS');
    expect((await owner.api.post('/customer/tractors', {}).expect(422)).body.code).toBe('TRACTOR_MODEL_REQUIRED');
    expect((await owner.api.post('/customer/tractors', { tractorModelId: '00000000-0000-4000-8000-000000000000' }).expect(422)).body.code).toBe('TRACTOR_MODEL_NOT_FOUND');
    await owner.api.post('/customer/tractors', { tractorModelId: world.modelId, manufacturingYear: 1800 }).expect(400);
    await owner.api.post('/customer/tractors', { tractorModelId: world.modelId, engineHours: -1 }).expect(400);

    await other.api.get(`/customer/tractors/${byHand.body.id}`).expect(404);
    await other.api.patch(`/customer/tractors/${byHand.body.id}`, { engineHours: 1 }).expect(404);
    await other.api.delete(`/customer/tractors/${byHand.body.id}`).expect(404);
    const mine = await owner.api.get('/customer/tractors').expect(200);
    expect(mine.body.map((t: { id: string }) => t.id)).toContain(byHand.body.id);
    expect((await other.api.get('/customer/tractors').expect(200)).body.map((t: { id: string }) => t.id)).not.toContain(byHand.body.id);

    const edited = await owner.api.patch(`/customer/tractors/${byHand.body.id}`, { tractorModelId: world.modelId }).expect(200);
    expect(edited.body).toMatchObject({ tractorModelId: world.modelId, horsepower: 45 });
    expect(edited.body.displayName).not.toContain('Homemade');
  });

  it('removes a tractor, unless a booking is still open on it', async () => {
    const customer = await createCustomer(app, prisma, world);
    const site = randomPoint();
    await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    const booking = await customer.api.post('/bookings', bookingBody(world, customer, { at: site })).expect(201);
    expect((await customer.api.delete(`/customer/tractors/${customer.tractorId}`).expect(409)).body.code).toBe('TRACTOR_HAS_OPEN_BOOKINGS');
    await customer.api.post(`/bookings/${booking.body.id}/cancel`).expect(200);
    await customer.api.delete(`/customer/tractors/${customer.tractorId}`).expect(200);
    expect((await customer.api.get('/customer/tractors').expect(200)).body).toEqual([]);
    // History is kept: the booking still reads fine.
    expect((await customer.api.get(`/bookings/${booking.body.id}`).expect(200)).body.tractor.displayName).toContain('E2E brand');
  });
});

describe('mechanic onboarding and approval', () => {
  it('cannot go on duty until approved, then not until the profile is complete', async () => {
    const person = await registerPerson(app, 'mechanic', undefined, 'New Mechanic');
    const me = as(app, person.tokens.accessToken);
    const profile = await me.get('/mechanic/profile').expect(200);
    expect(profile.body).toMatchObject({ approvalStatus: 'PENDING', isAvailable: false, skills: [], serviceArea: null });

    expect((await me.put('/mechanic/availability', { isAvailable: true }).expect(403)).body.code).toBe('MECHANIC_NOT_APPROVED');
    await me.patch('/mechanic/profile', { workshopName: 'Test Garage', experienceYears: 8, pincode: '332001' }).expect(200);
    await me.patch('/mechanic/profile', { pincode: '12' }).expect(400);

    const mechanicId = profile.body.id as string;
    const pending = await admin.get('/admin/mechanics?status=PENDING&limit=100').expect(200);
    expect(pending.body.items.map((m: { id: string }) => m.id)).toContain(mechanicId);
    await admin.post(`/admin/mechanics/${mechanicId}/approve`).expect(200);
    expect((await admin.post(`/admin/mechanics/${mechanicId}/approve`).expect(409)).body.code).toBe('ILLEGAL_APPROVAL_CHANGE');

    expect((await me.put('/mechanic/availability', { isAvailable: true }).expect(422)).body.code).toBe('PROFILE_INCOMPLETE');
    await me.put('/mechanic/skills', { categoryIds: [world.categoryId] }).expect(200);
    await me.put('/mechanic/skills', { categoryIds: ['00000000-0000-4000-8000-000000000000'] }).expect(422);
    await me.put('/mechanic/service-area', { label: 'Around Sikar', centerLat: 27.6, centerLng: 75.1, radiusKm: 30 }).expect(200);
    const on = await me.put('/mechanic/availability', { isAvailable: true }).expect(200);
    expect(on.body).toMatchObject({ isAvailable: true, approvalStatus: 'APPROVED', skills: [{ id: world.categoryId }], serviceArea: { radiusKm: 30 } });
    await me.put('/mechanic/service-area', { label: 'Nowhere', centerLat: 91, centerLng: 0, radiusKm: 5 }).expect(400);
    await me.put('/mechanic/service-area', { label: 'Too wide', centerLat: 10, centerLng: 10, radiusKm: 5000 }).expect(400);
  });

  it('suspends a mechanic: off duty at once, open offers withdrawn, cannot return until reinstated', async () => {
    const site = randomPoint();
    const customer = await createCustomer(app, prisma, world);
    const m = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    await customer.api.post('/bookings', bookingBody(world, customer, { at: site })).expect(201);
    expect((await m.api.get('/mechanic/offers').expect(200)).body).toHaveLength(1);

    expect((await admin.post(`/admin/mechanics/${m.mechanicId}/suspend`, {}).expect(400)).body.code).toBe('VALIDATION_FAILED'); // a reason is required
    const suspended = await admin.post(`/admin/mechanics/${m.mechanicId}/suspend`, { reason: 'Customer complaint under review' }).expect(200);
    expect(suspended.body).toMatchObject({ approvalStatus: 'SUSPENDED', isAvailable: false, suspensionReason: 'Customer complaint under review' });
    expect((await m.api.get('/mechanic/offers').expect(200)).body).toEqual([]);
    expect((await m.api.put('/mechanic/availability', { isAvailable: true }).expect(403)).body.code).toBe('MECHANIC_NOT_APPROVED');
    expect((await admin.post(`/admin/mechanics/${m.mechanicId}/suspend`, { reason: 'again' }).expect(409)).body.code).toBe('ILLEGAL_APPROVAL_CHANGE');

    await admin.post(`/admin/mechanics/${m.mechanicId}/reinstate`).expect(200);
    await m.api.put('/mechanic/availability', { isAvailable: true }).expect(200);
    const audit = await prisma.auditLog.findMany({ where: { entityId: m.mechanicId, action: { in: ['mechanic.suspend', 'mechanic.reinstate'] } }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => a.action)).toEqual(['mechanic.suspend', 'mechanic.reinstate']);
  });

  it('rejects a pending mechanic with a reason the mechanic can read', async () => {
    const person = await registerPerson(app, 'mechanic', undefined, 'Rejected Mechanic');
    const me = as(app, person.tokens.accessToken);
    const id = (await me.get('/mechanic/profile').expect(200)).body.id as string;
    await admin.post(`/admin/mechanics/${id}/reject`, { reason: 'Documents unreadable' }).expect(200);
    const profile = await me.get('/mechanic/profile').expect(200);
    expect(profile.body).toMatchObject({ approvalStatus: 'REJECTED', rejectionReason: 'Documents unreadable' });
    expect((await admin.post(`/admin/mechanics/${id}/approve`).expect(409)).body.code).toBe('ILLEGAL_APPROVAL_CHANGE');
  });

  it('lets an admin suspend a customer, who is then locked out at once, and reactivate them', async () => {
    const customer = await createCustomer(app, prisma, world);
    await customer.api.get('/customer/profile').expect(200);
    await admin.post(`/admin/customers/${customer.customerId}/suspend`).expect(200);
    const blocked = await customer.api.get('/customer/profile');
    expect([401, 403]).toContain(blocked.status);
    await admin.post(`/admin/customers/${customer.customerId}/reactivate`).expect(200);
    expect((await admin.get(`/admin/customers/${customer.customerId}`).expect(200)).body).toMatchObject({ status: 'ACTIVE', fullName: customer.name });
    const found = await admin.get(`/admin/customers?search=${encodeURIComponent(customer.name)}`).expect(200);
    expect(found.body.items.map((c: { id: string }) => c.id)).toContain(customer.customerId);
  });
});

describe('who may call the admin endpoints', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const matrix: [method: 'get' | 'post' | 'patch', path: string, permission: string][] = [
    ['get', '/admin/overview', 'reports.view'],
    ['get', '/admin/customers', 'customers.read'],
    ['get', `/admin/customers/${id}`, 'customers.read'],
    ['post', `/admin/customers/${id}/suspend`, 'customers.manage'],
    ['post', `/admin/customers/${id}/reactivate`, 'customers.manage'],
    ['get', '/admin/mechanics', 'mechanics.read'],
    ['get', `/admin/mechanics/${id}`, 'mechanics.read'],
    ['post', `/admin/mechanics/${id}/approve`, 'mechanics.approve'],
    ['post', `/admin/mechanics/${id}/reject`, 'mechanics.approve'],
    ['post', `/admin/mechanics/${id}/suspend`, 'mechanics.approve'],
    ['post', `/admin/mechanics/${id}/reinstate`, 'mechanics.approve'],
    ['get', '/admin/bookings', 'bookings.read'],
    ['get', `/admin/bookings/${id}`, 'bookings.read'],
    ['post', `/admin/bookings/${id}/assign`, 'bookings.manage'],
    ['post', `/admin/bookings/${id}/redispatch`, 'bookings.manage'],
    ['post', `/admin/bookings/${id}/cancel`, 'bookings.manage'],
    ['post', `/admin/bookings/${id}/complete-override`, 'bookings.manage'],
    ['get', '/admin/invoices', 'invoices.read'],
    ['get', `/admin/invoices/${id}`, 'invoices.read'],
    ['get', '/admin/payments', 'payments.read'],
    ['post', `/admin/payments/${id}/confirm`, 'payments.manage'],
    ['post', `/admin/payments/${id}/reject`, 'payments.manage'],
    ['get', '/admin/ledger/balances', 'payments.read'],
    ['get', '/admin/ledger', 'payments.read'],
    ['get', '/admin/settlements', 'settlements.read'],
    ['get', `/admin/settlements/${id}`, 'settlements.read'],
    ['post', '/admin/settlements', 'settlements.run'],
    ['post', `/admin/settlements/${id}/approve`, 'settlements.run'],
    ['post', `/admin/settlements/${id}/pay`, 'settlements.run'],
    ['get', '/admin/catalogue/categories', 'catalogue.read'],
    ['get', '/admin/catalogue/services', 'catalogue.read'],
    ['get', '/admin/catalogue/tax-rates', 'catalogue.read'],
    ['get', '/admin/catalogue/time-slots', 'catalogue.read'],
    ['post', '/admin/catalogue/services', 'catalogue.write'],
    ['patch', `/admin/catalogue/services/${id}`, 'catalogue.write'],
    ['post', `/admin/catalogue/services/${id}/pricing`, 'catalogue.write'],
    ['patch', `/admin/catalogue/pricing/${id}`, 'catalogue.write'],
    ['post', '/admin/catalogue/tax-rates', 'catalogue.write'],
    ['post', '/admin/catalogue/tractor-brands', 'catalogue.write'],
    ['post', '/admin/catalogue/tractor-models', 'catalogue.write'],
    ['post', '/admin/catalogue/time-slots', 'catalogue.write'],
    ['patch', `/admin/catalogue/time-slots/${id}`, 'catalogue.write'],
  ];

  let nobody: Api;
  const byPermission = new Map<string, Api>();
  beforeAll(async () => {
    nobody = as(app, (await createAdminAndLogin(app, { permissions: [] })).tokens.accessToken);
    for (const permission of new Set(matrix.map((m) => m[2]))) {
      byPermission.set(permission, as(app, (await createAdminAndLogin(app, { permissions: [permission] })).tokens.accessToken));
    }
  });

  it.each(matrix)('%s %s needs %s: refused without it, past the gate with it', async (method, path, permission) => {
    const refused = await nobody[method](path);
    expect(refused.status, `${method} ${path} without ${permission}`).toBe(403);
    const allowed = await byPermission.get(permission)![method](path);
    expect([401, 403], `${method} ${path} with ${permission}`).not.toContain(allowed.status);
  });

  it('refuses customers and mechanics on every admin endpoint, and the unauthenticated with 401', async () => {
    const customer = await createCustomer(app, prisma, world);
    const m = await createMechanic(app, prisma, world, { at: randomPoint() });
    for (const [method, path] of matrix) {
      expect((await customer.api[method](path)).status, `customer ${method} ${path}`).toBe(403);
      expect((await m.api[method](path)).status, `mechanic ${method} ${path}`).toBe(403);
    }
    const anon = await import('supertest').then((r) => r.default(app.getHttpServer()).get('/api/v1/admin/overview'));
    expect(anon.status).toBe(401);
  });
});
