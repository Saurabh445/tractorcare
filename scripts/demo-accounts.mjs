#!/usr/bin/env node
/**
 * DEMO LOGINS. Makes sure three well-known sign-ins exist in a DEVELOPMENT database, so the dashboard and the two
 * apps can be opened and tried straight away. Safe to run again: it only creates what is missing.
 *
 *   node scripts/demo-accounts.mjs         # the backend must be running (npm run dev:backend, or node backend/dist/main.js)
 *
 *   Admin dashboard   admin@tractorcare.demo   /  Admin@12345
 *   Mechanic app      9876543210               /  code 123456   (approved, available, can be assigned jobs)
 *   Customer app      9876543211               /  code 123456
 *
 * The mechanic and the customer are made through the real API (phone code in dev mode, the same calls the apps make).
 *
 * THE ADMIN PASSWORD IS DELIBERATELY WEAK. "Admin@12345" is 11 characters and the product's own minimum is 12, so the
 * admin API refuses it. This script therefore creates the account through the API (with a throw-away strong password and
 * a role) and then writes the demo password into the DEVELOPMENT database directly. The product rule is unchanged: every
 * real account still needs 12 characters. For that reason the script refuses to run unless the backend says it is in
 * development mode (AUTH_MODE=dev, PAYMENTS_MODE=simulated), and the demo admin has an ordinary admin role, not Super Admin.
 * Delete the account (Settings > Admins, as Super Admin) or never run this against anything that is not a developer's machine.
 *
 * Names end in "(demo)" and the locations are invented (around Jaipur), like scripts/demo-data.mjs.
 */
import { randomBytes, scrypt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import pg from 'pg';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...(existsSync(resolve(root, '.env')) ? parse(readFileSync(resolve(root, '.env'))) : {}), ...process.env };
const BASE = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const DEV_CODE = env.DEV_OTP_CODE ?? '123456';

const DEMO = {
  admin: { email: 'admin@tractorcare.demo', password: 'Admin@12345', role: 'Demo operations (all permissions)' },
  mechanic: { phone: '+919876543210', name: 'Demo Mechanic (demo)', lat: 26.9124, lng: 75.7873, radiusKm: 40 },
  customer: { phone: '+919876543211', name: 'Demo Customer (demo)', lat: 26.92, lng: 75.8 },
};

async function call(method, path, token, body, { allow = [] } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok && !allow.includes(res.status)) throw new Error(`${method} ${path} -> ${res.status} ${json?.code ?? ''} ${json?.detail ?? text}`.trim());
  return { status: res.status, json };
}
const get = async (p, t) => (await call('GET', p, t)).json;
const post = async (p, t, b = {}) => (await call('POST', p, t, b)).json;
const log = (m) => console.log(m);

// --------------------------------------------------------------------------------------------------- safety
const config = await get('/public/config').catch(() => {
  console.error(`The backend is not answering at ${BASE}. Start it first.`);
  process.exit(1);
});
if (!config.devMode || config.paymentsMode !== 'simulated') {
  console.error('Refusing to run: this backend is not in development mode (AUTH_MODE=dev, PAYMENTS_MODE=simulated).');
  process.exit(1);
}
if (!env.SUPER_ADMIN_EMAIL || !env.SUPER_ADMIN_PASSWORD) {
  console.error('SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD are needed in .env to create and approve the demo accounts.');
  process.exit(1);
}
const owner = (await post('/auth/admin/login', null, { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD })).tokens.accessToken;

// --------------------------------------------------------------------------------------------------- admin
/** The same scrypt format as backend/src/modules/auth/password.service.ts: scrypt$N$r$p$<salt>$<hash>. */
function scryptHash(password) {
  const N = 32768;
  const salt = randomBytes(16);
  return new Promise((ok, fail) =>
    scrypt(password, salt, 64, { N, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (e, key) =>
      e ? fail(e) : ok(['scrypt', N, 8, 1, salt.toString('base64'), key.toString('base64')].join('$')),
    ),
  );
}

async function canSignIn(email, password) {
  const r = await call('POST', '/auth/admin/login', null, { email, password }, { allow: [400, 401, 403, 422, 429] });
  return r.status === 200;
}

async function ensureAdmin() {
  const { email, password } = DEMO.admin;
  if (await canSignIn(email, password)) return log(`Admin:     ${email} already works.`);

  const admins = await get('/admin/admins', owner);
  const existing = (admins.items ?? admins).find((a) => a.email === email);
  if (existing) {
    // Someone made this account and chose their own password. It is not ours to overwrite.
    console.error(`Admin:     ${email} exists but "${password}" does not open it. Not touching it; reset its password in Settings > Admins.`);
    process.exitCode = 1;
    return;
  }

  // A role that grants every permission, so the demo admin can use the whole dashboard (but is not a Super Admin).
  const roles = await get('/admin/roles', owner);
  let role = (roles.items ?? roles).find((r) => r.name === DEMO.admin.role);
  if (!role) {
    const permissions = (await get('/admin/permissions', owner)).map((p) => p.key);
    role = await post('/admin/roles', owner, { name: DEMO.admin.role, description: 'Demo only: every permission.', permissions });
  }
  const created = await post('/admin/admins', owner, { email, password: `Demo-${randomBytes(12).toString('hex')}`, roleIds: [role.id] });

  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  try {
    const done = await db.query('update users set password_hash = $1 where id = $2 and role = $3', [await scryptHash(password), created.id, 'ADMIN']);
    if (done.rowCount !== 1) throw new Error('Could not set the demo password.');
  } finally {
    await db.end();
  }
  if (!(await canSignIn(email, password))) throw new Error('The demo admin was created but cannot sign in.');
  log(`Admin:     ${email} created (role "${DEMO.admin.role}") and signs in.`);
}

// --------------------------------------------------------------------------------------------------- phone accounts
async function phoneSession(phone, app, fullName) {
  await post('/auth/otp/request', null, { phone });
  const verified = await post('/auth/otp/verify', null, { phone, code: DEV_CODE, app });
  if (verified.status === 'REGISTRATION_REQUIRED') {
    const done = await post('/auth/register', null, { registrationToken: verified.registrationToken, fullName, acceptTerms: true });
    return { token: done.tokens.accessToken, created: true };
  }
  return { token: verified.tokens.accessToken, created: false };
}

async function ensureMechanic() {
  const m = DEMO.mechanic;
  const { token, created } = await phoneSession(m.phone, 'mechanic', m.name);
  const profile = await get('/mechanic/profile', token);
  const categories = await get('/admin/catalogue/categories', owner);
  await call('PATCH', '/mechanic/profile', token, { workshopName: 'Demo Tractor Works (demo)', experienceYears: 8, district: 'Jaipur', state: 'Rajasthan' });
  await call('PUT', '/mechanic/skills', token, { categoryIds: categories.map((c) => c.id) });
  await call('PUT', '/mechanic/service-area', token, { label: 'Around Jaipur (demo)', centerLat: m.lat, centerLng: m.lng, radiusKm: m.radiusKm });
  // Approving an approved mechanic is refused; that is fine, as long as they are approved afterwards.
  const approve = await call('POST', `/admin/mechanics/${profile.id}/approve`, owner, {}, { allow: [409, 422] });
  const after = await get(`/admin/mechanics/${profile.id}`, owner);
  if (!JSON.stringify(after).includes('APPROVED')) throw new Error(`The demo mechanic is not approved (${approve.status} ${JSON.stringify(approve.json)}).`);
  await call('PUT', '/mechanic/availability', token, { isAvailable: true });
  log(`Mechanic:  ${m.phone} ${created ? 'created' : 'already existed'}; approved, available, can be assigned jobs.`);
}

async function ensureCustomer() {
  const c = DEMO.customer;
  const { token, created } = await phoneSession(c.phone, 'customer', c.name);
  await call('PATCH', '/customer/profile', token, { villageTown: 'Demo village', district: 'Jaipur', state: 'Rajasthan', pincode: '302001', lat: c.lat, lng: c.lng });
  log(`Customer:  ${c.phone} ${created ? 'created' : 'already existed'}. (No tractor yet: the app registers one.)`);
}

await ensureAdmin();
await ensureMechanic();
await ensureCustomer();

log('');
log('Demo logins (development only):');
log(`  Admin dashboard  http://localhost:3000   ${DEMO.admin.email}  /  ${DEMO.admin.password}`);
log(`  Mechanic app     mobile 9876543210   code ${DEV_CODE}`);
log(`  Customer app     mobile 9876543211   code ${DEV_CODE}`);
