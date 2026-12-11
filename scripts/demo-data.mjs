#!/usr/bin/env node
/**
 * DEMO DATA. Fills a DEVELOPMENT database with a small, clearly labelled world so the three interfaces have
 * something to show: a few tractor models, services with made-up prices, three mechanics (one still waiting for
 * approval), three customers, and bookings in different states.
 *
 *   node scripts/demo-data.mjs            # the backend must be running (npm run dev:backend, or node backend/dist/main.js)
 *
 * It talks to the real API (admin login, phone OTP in dev mode, the same endpoints the apps use), so every rule the
 * product enforces also applies here. Nothing is written to the database directly.
 *
 * EVERYTHING HERE IS INVENTED: prices, tax rate, locations (around Jaipur), names (all end in "(demo)"). It stands in
 * for business decisions that have not been made yet (docs/PLACEHOLDERS.md). Never run it against production: the
 * API refuses (dev OTP and simulated payments do not exist there), and it checks for them first.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...(existsSync(resolve(root, '.env')) ? parse(readFileSync(resolve(root, '.env'))) : {}), ...process.env };
const BASE = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const DEV_CODE = env.DEV_OTP_CODE ?? '123456';

async function call(method, path, token, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${json?.code ?? ''} ${json?.detail ?? text}`.trim());
  return json;
}
const get = (p, t) => call('GET', p, t);
const post = (p, t, b = {}) => call('POST', p, t, b);

const log = (msg) => console.log(msg);
const dayFromNow = (n) => new Date(Date.now() + n * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------------------------- safety + admin
const config = await get('/public/config').catch(() => {
  console.error(`The backend is not answering at ${BASE}. Start it first.`);
  process.exit(1);
});
if (!config.devMode || config.paymentsMode !== 'simulated') {
  console.error('Refusing to run: this backend is not in development mode (AUTH_MODE=dev, PAYMENTS_MODE=simulated).');
  process.exit(1);
}
if (!env.SUPER_ADMIN_EMAIL || !env.SUPER_ADMIN_PASSWORD) {
  console.error('SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD are needed in .env to create the demo catalogue.');
  process.exit(1);
}
const adminSession = await post('/auth/admin/login', null, { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD });
const admin = adminSession.tokens.accessToken;

const existing = await get('/admin/customers?search=(demo)&limit=1', admin);
if (existing.items.length > 0) {
  log('Demo data is already present (a "(demo)" customer exists). Nothing to do.');
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------- catalogue
log('Catalogue: tax rate, tractor models, services and prices ...');
const taxCode = 'GST18DEMO';
let tax = (await get('/admin/catalogue/tax-rates', admin)).find((t) => t.code === taxCode);
if (!tax) {
  const created = await post('/admin/catalogue/tax-rates', admin, { code: taxCode, name: 'GST 18% (demo rate)', rate: '18' });
  tax = { id: created.id };
}

const brands = await get('/catalogue/tractor-brands', admin);
const brandId = (name) => brands.find((b) => b.name === name)?.id;
const MODELS = [
  ['Mahindra', '575 DI', 45], ['Mahindra', '275 DI TU', 35], ['Swaraj', '744 FE', 48], ['Sonalika', 'DI 750 III', 50],
  ['John Deere', '5050 D', 50], ['TAFE', '45 DI', 45], ['Massey Ferguson', '241 DI', 42], ['New Holland', '3600', 47],
];
for (const [brand, name, horsepower] of MODELS) {
  await post('/admin/catalogue/tractor-models', admin, { brandId: brandId(brand), name, horsepower }).catch((e) => {
    if (!String(e.message).includes('MODEL_EXISTS')) throw e;
  });
}
const modelId = async (brand, name) => (await get('/catalogue/tractor-brands', admin)).find((b) => b.name === brand).models.find((m) => m.name === name).id;

const categories = await get('/admin/catalogue/categories', admin);
const categoryId = (name) => categories.find((c) => c.name === name).id;
const SERVICES = [
  ['Regular servicing', 'Periodic service (250 hours)', 1800, 700, true, 300],
  ['Engine servicing', 'Engine tune-up', 2500, 800, true],
  ['Oil change', 'Engine oil change', 1200, 300, true],
  ['Filter replacement', 'Air and oil filter replacement', 900, 250, true],
  ['Brake repair', 'Brake adjustment and repair', 1500, 600, false],
  ['Clutch repair', 'Clutch plate replacement', 3500, 1200, true],
  ['Tyre and wheel services', 'Tyre puncture and rotation', 600, 200, false],
  ['Battery and electrical repairs', 'Battery check and wiring repair', 700, 300, false],
  ['Hydraulic system repair', 'Hydraulic lift repair', 2800, 900, true],
  ['Washing and cleaning', 'Tractor wash and cleaning', 400, 0, false],
];
const serviceIds = {};
for (const [category, name, base, labour, taxed, bigTractorExtra] of SERVICES) {
  const created = await post('/admin/catalogue/services', admin, {
    categoryId: categoryId(category),
    name,
    description: 'DEMO price: set the real price in the admin dashboard.',
    estimatedDurationMin: 90,
    ...(taxed ? { taxRateId: tax.id } : {}),
  });
  serviceIds[name] = created.id;
  await post(`/admin/catalogue/services/${created.id}/pricing`, admin, { basePrice: String(base), labourCharge: String(labour) });
  if (bigTractorExtra) {
    await post(`/admin/catalogue/services/${created.id}/pricing`, admin, { hpMin: 50, basePrice: String(base + bigTractorExtra), labourCharge: String(labour) });
  }
}

// ---------------------------------------------------------------------------------------------- people
async function phoneSession(phone, app, fullName) {
  await post('/auth/otp/request', null, { phone });
  const verified = await post('/auth/otp/verify', null, { phone, code: DEV_CODE, app });
  if (verified.status === 'REGISTRATION_REQUIRED') {
    const done = await post('/auth/register', null, { registrationToken: verified.registrationToken, fullName, acceptTerms: true });
    return done.tokens.accessToken;
  }
  return verified.tokens.accessToken;
}

log('People: mechanics (one left pending), customers and their tractors ...');
const allCategoryIds = categories.map((c) => c.id);
const MECHANICS = [
  { phone: '+919000000101', name: 'Suresh Meena (demo)', lat: 26.9124, lng: 75.7873, radius: 30, skills: allCategoryIds, approve: true },
  { phone: '+919000000102', name: 'Mohan Lal (demo)', lat: 26.85, lng: 75.85, radius: 25, skills: ['Regular servicing', 'Engine servicing', 'Oil change', 'Filter replacement', 'Brake repair'].map(categoryId), approve: true },
  { phone: '+919000000103', name: 'Vijay Singh (demo)', lat: 27.05, lng: 75.7, radius: 30, skills: allCategoryIds, approve: true },
  { phone: '+919000000104', name: 'Rakesh Jat (demo)', lat: 26.95, lng: 75.78, radius: 20, skills: allCategoryIds, approve: false },
];
const mechanics = [];
for (const m of MECHANICS) {
  const token = await phoneSession(m.phone, 'mechanic', m.name);
  const profile = await call('GET', '/mechanic/profile', token);
  await call('PATCH', '/mechanic/profile', token, { workshopName: `${m.name.split(' ')[0]} Tractor Works (demo)`, experienceYears: 6 + mechanics.length * 3, district: 'Jaipur', state: 'Rajasthan' });
  await call('PUT', '/mechanic/skills', token, { categoryIds: m.skills });
  await call('PUT', '/mechanic/service-area', token, { label: 'Around Jaipur (demo)', centerLat: m.lat, centerLng: m.lng, radiusKm: m.radius });
  if (m.approve) {
    await post(`/admin/mechanics/${profile.id}/approve`, admin);
    await call('PUT', '/mechanic/availability', token, { isAvailable: true });
  }
  mechanics.push({ ...m, token, id: profile.id });
}
const [m1, m2, m3] = mechanics;

const CUSTOMERS = [
  { phone: '+919000000001', name: 'Ramesh Yadav (demo)', brand: 'Mahindra', model: '575 DI', reg: 'RJ14 DM 0001', lat: 26.92, lng: 75.8 },
  { phone: '+919000000002', name: 'Geeta Devi (demo)', brand: 'Swaraj', model: '744 FE', reg: 'RJ14 DM 0002', lat: 26.87, lng: 75.82 },
  { phone: '+919000000003', name: 'Harpreet Singh (demo)', brand: 'John Deere', model: '5050 D', reg: 'RJ14 DM 0003', lat: 27.03, lng: 75.72 },
];
const customers = [];
for (const c of CUSTOMERS) {
  const token = await phoneSession(c.phone, 'customer', c.name);
  await call('PATCH', '/customer/profile', token, { villageTown: 'Demo village', district: 'Jaipur', state: 'Rajasthan', pincode: '302001', lat: c.lat, lng: c.lng });
  const tractor = await call('POST', '/customer/tractors', token, { tractorModelId: await modelId(c.brand, c.model), registrationNumber: c.reg, manufacturingYear: 2018, engineHours: 1200, lat: c.lat, lng: c.lng, locationLabel: 'Home farm (demo)' });
  customers.push({ ...c, token, tractorId: tractor.id });
}
const [c1, c2, c3] = customers;

// ---------------------------------------------------------------------------------------------- bookings
const slots = await get('/catalogue/time-slots', c1.token);
const morning = slots[0].id;
const afternoon = slots[2]?.id ?? slots[0].id;

async function book(customer, services, days, slotId = morning) {
  return call('POST', '/bookings', customer.token, {
    tractorId: customer.tractorId,
    serviceIds: services.map((s) => serviceIds[s]),
    date: dayFromNow(days),
    timeSlotId: slotId,
    serviceAddress: `${customer.name.split(' ')[0]}'s farm, Demo village, Jaipur`,
    serviceLat: customer.lat,
    serviceLng: customer.lng,
  });
}
async function accept(mechanic, bookingId) {
  const offers = await call('GET', '/mechanic/offers', mechanic.token);
  const offer = offers.find((o) => o.bookingId === bookingId);
  if (!offer) throw new Error(`No offer for ${mechanic.name} on ${bookingId}`);
  await call('POST', `/mechanic/offers/${offer.id}/accept`, mechanic.token);
}
const step = (mechanic, id, name, body) => call('POST', `/mechanic/jobs/${id}/${name}`, mechanic.token, body ?? {});
async function work(mechanic, id) {
  for (const s of ['en-route', 'arrived', 'start']) await step(mechanic, id, s);
}
async function finish(mechanic, id, summary) {
  await step(mechanic, id, 'work-done', { workSummary: summary });
  await step(mechanic, id, 'complete', { code: DEV_CODE });
}

log('Bookings: one in each interesting state ...');
// 1. Searching: waiting for a mechanic to answer.
await book(c1, ['Engine oil change'], 1);
// 2. Assigned.
const b2 = await book(c2, ['Periodic service (250 hours)'], 2);
await accept(m2, b2.id);
// 3. In progress, with an extra part waiting for the customer's approval.
const b3 = await book(c3, ['Air and oil filter replacement', 'Engine oil change'], 1);
await accept(m1, b3.id);
await work(m1, b3.id);
await step(m1, b3.id, 'parts', { name: 'Fuel filter (extra)', quantity: 1, unitPrice: '350' });
// 4. Completed and paid online (simulated).
const b4 = await book(c1, ['Hydraulic lift repair'], 4);
await accept(m1, b4.id);
await work(m1, b4.id);
await finish(m1, b4.id, 'Replaced the seals and refilled hydraulic oil');
await call('POST', `/bookings/${b4.id}/pay/simulate`, c1.token);
// 5. Completed, cash recorded by the mechanic, waiting for an admin to confirm.
const b5 = await book(c2, ['Brake adjustment and repair'], 3);
await accept(m3, b5.id);
await work(m3, b5.id);
await finish(m3, b5.id, 'Adjusted and bled the brakes');
await step(m3, b5.id, 'cash-payment');
// 6. Completed and cash confirmed.
const b6 = await book(c3, ['Tractor wash and cleaning'], 5);
await accept(m3, b6.id);
await work(m3, b6.id);
await finish(m3, b6.id, 'Full wash');
await step(m3, b6.id, 'cash-payment');
const waiting = await get('/admin/payments?status=RECORDED&limit=50', admin);
const forB6 = waiting.items.find((p) => p.bookingId === b6.id);
await post(`/admin/payments/${forB6.id}/confirm`, admin);
// 7. Cancelled by the customer.
const b7 = await book(c1, ['Tyre puncture and rotation'], 6);
await call('POST', `/bookings/${b7.id}/cancel`, c1.token, { reason: 'Changed my plans' });
// 8. A settlement drafted for the first mechanic, waiting for approval.
await post('/admin/settlements', admin, { mechanicId: m1.id });

log('');
log('Done. Demo people sign in with the development code ' + DEV_CODE + ':');
log('  customers  +919000000001  +919000000002  +919000000003');
log('  mechanics  +919000000101  +919000000102  +919000000103   (+919000000104 is waiting for approval)');
