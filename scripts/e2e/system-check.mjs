#!/usr/bin/env node
/**
 * "Does the whole system hang together?" check. Read-mostly: it signs in to the real admin dashboard in a headless
 * browser, opens every section, then proves the registration and request paths work through the real API.
 *
 *   node scripts/e2e/system-check.mjs
 *
 * Needs the backend (:3001) and the dashboard (:3000) running, and AUTH_MODE=dev (fixed sign-in code). Development
 * database only. It leaves exactly one customer and one mechanic behind, named "System Check ... (check)", with fixed
 * phones so repeated runs reuse them (accounts can never be deleted: the audit log references them). Registering a
 * mechanic leaves them "pending approval" on purpose: that is what the check proves.
 *
 * Environment: CHROME_PATH (see flutter-driver.mjs). Admin credentials are read from .env and never printed.
 */
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import puppeteer from 'puppeteer-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const ROOT_API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}`;
const DASH = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3000';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = resolve(root, 'storage', 'e2e', 'shots');
mkdirSync(SHOTS, { recursive: true });

const CHECK_CUSTOMER = '+919000009001';
const CHECK_MECHANIC = '+919000009002';
const CODE = env.DEV_OTP_CODE ?? '123456';

const results = [];
const record = (area, name, ok, detail = '') => {
  results.push({ area, name, ok, detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  [${area}] ${name}${detail ? ` - ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, { token, body, base = API } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  return { status: res.status, json };
}

/** Phone sign-in through the API: signs in, or registers a new account when the number is unknown. */
async function phoneSession(app, phone, fullName) {
  let r = await api('POST', '/auth/otp/request', { body: { phone } });
  if (r.status === 429) throw new Error(`OTP limit reached for ${phone} (${JSON.stringify(r.json)}). Wait and retry.`);
  r = await api('POST', '/auth/otp/verify', { body: { phone, code: CODE, app, deviceLabel: 'system-check' } });
  if (r.json?.status === 'REGISTRATION_REQUIRED') {
    r = await api('POST', '/auth/register', { body: { registrationToken: r.json.registrationToken, fullName, acceptTerms: true, deviceLabel: 'system-check' } });
    return { token: r.json?.tokens?.accessToken, user: r.json?.user, registered: true, status: r.status };
  }
  return { token: r.json?.tokens?.accessToken, user: r.json?.user, registered: false, status: r.status };
}

// ---------------------------------------------------------------------------------------------------------------
console.log('\n== 1. Services and database');
for (const [name, url] of [['API liveness', `${ROOT_API}/health`], ['API readiness (database)', `${ROOT_API}/health/ready`], ['Dashboard login page', `${DASH}/login`]]) {
  try {
    const res = await fetch(url);
    record('services', name, res.ok, `HTTP ${res.status}`);
  } catch (e) {
    record('services', name, false, e.message);
  }
}
const pub = await api('GET', '/public/config');
record('services', 'public config (dev mode, payments mode)', pub.status === 200, JSON.stringify(pub.json));

// ---------------------------------------------------------------------------------------------------------------
console.log('\n== 2. Admin dashboard: sign in and open every section');
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1366, height: 850 });
let problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(`console: ${m.text().slice(0, 200)}`); });
page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });

try {
  await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
  await page.type('input[autocomplete="username"]', env.SUPER_ADMIN_EMAIL);
  await page.type('input[type=password]', env.SUPER_ADMIN_PASSWORD);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);
  record('dashboard', 'admin sign-in through the login form', new URL(page.url()).pathname === '/', `landed on ${new URL(page.url()).pathname}`);

  const links = await page.$$eval('nav[aria-label=Main] a', (as) => as.map((a) => ({ href: a.getAttribute('href'), label: a.textContent.trim() })));
  record('dashboard', 'menu lists the sections', links.length >= 10, links.map((l) => l.label).join(', '));

  for (const l of links) {
    problems = [];
    await page.goto(`${DASH}${l.href}`, { waitUntil: 'networkidle0' });
    await sleep(500);
    const info = await page.evaluate(() => {
      const main = document.querySelector('main');
      const alert = main?.querySelector('[role=alert]');
      return { h1: main?.querySelector('h1')?.textContent?.trim() ?? '', rows: main?.querySelectorAll('tbody tr').length ?? 0, text: (main?.innerText ?? '').length, error: alert?.textContent?.trim() ?? '' };
    });
    await page.screenshot({ path: resolve(SHOTS, `p1-${l.label.replace(/\W+/g, '-').toLowerCase()}.png`) });
    const ok = problems.length === 0 && !info.error && info.text > 40;
    record('dashboard', `section "${l.label}"`, ok, `${info.h1 || '(no heading)'}; ${info.rows} table rows${problems.length ? `; PROBLEMS: ${problems.join(' | ')}` : ''}${info.error ? `; ERROR BOX: ${info.error}` : ''}`);
  }

  // Detail pages
  problems = [];
  await page.goto(`${DASH}/bookings`, { waitUntil: 'networkidle0' });
  const firstBooking = await page.$('tbody tr');
  if (firstBooking) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), firstBooking.click()]);
    await sleep(500);
    await page.screenshot({ path: resolve(SHOTS, 'p1-booking-detail.png') });
    record('dashboard', 'booking detail opens', problems.length === 0 && /\/bookings\//.test(page.url()), page.url().replace(DASH, ''));
  } else record('dashboard', 'booking detail opens', false, 'no bookings in the list');
  problems = [];
  await page.goto(`${DASH}/mechanics`, { waitUntil: 'networkidle0' });
  const firstMechanic = await page.$('tbody tr');
  if (firstMechanic) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), firstMechanic.click()]);
    await sleep(500);
    await page.screenshot({ path: resolve(SHOTS, 'p1-mechanic-detail.png') });
    record('dashboard', 'mechanic detail opens', problems.length === 0 && /\/mechanics\//.test(page.url()), page.url().replace(DASH, ''));
  } else record('dashboard', 'mechanic detail opens', false, 'no mechanics in the list');
} catch (e) {
  record('dashboard', 'dashboard walk-through', false, e.message);
} finally {
  await browser.close();
}

// ---------------------------------------------------------------------------------------------------------------
console.log('\n== 3. Registration and sign-in (real API, dev code)');
const adminLogin = await api('POST', '/auth/admin/login', { body: { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD } });
const adminToken = adminLogin.json?.tokens?.accessToken;
record('auth', 'admin sign-in (email + password)', Boolean(adminToken), `HTTP ${adminLogin.status}`);

const cust = await phoneSession('customer', CHECK_CUSTOMER, 'System Check Customer (check)');
record('auth', `customer ${cust.registered ? 'registered' : 'signed in (already registered)'}`, Boolean(cust.token) && cust.user?.role === 'CUSTOMER', `HTTP ${cust.status}`);
const mech = await phoneSession('mechanic', CHECK_MECHANIC, 'System Check Mechanic (check)');
record('auth', `mechanic ${mech.registered ? 'registered' : 'signed in (already registered)'}`, Boolean(mech.token) && mech.user?.role === 'MECHANIC', `HTTP ${mech.status}; approval: ${mech.user?.mechanicApprovalStatus}`);

const wrong = await api('POST', '/auth/otp/verify', { body: { phone: CHECK_MECHANIC, code: CODE, app: 'customer' } });
record('auth', 'a mechanic number cannot sign in to the customer app', wrong.status >= 400, `HTTP ${wrong.status}`);
const noToken = await api('GET', '/admin/bookings');
record('auth', 'admin API refuses a request without a token', noToken.status === 401, `HTTP ${noToken.status}`);
const asCustomer = await api('GET', '/admin/bookings', { token: cust.token });
record('auth', 'admin API refuses a customer token', asCustomer.status === 403, `HTTP ${asCustomer.status}`);

// ---------------------------------------------------------------------------------------------------------------
console.log('\n== 4. Registered people are visible to the admin');
const seenCustomers = await api('GET', `/admin/customers?search=${encodeURIComponent('System Check')}`, { token: adminToken });
record('visibility', 'the new customer appears in the admin customer list', seenCustomers.json?.items?.some((c) => (c.phone ?? '').endsWith(CHECK_CUSTOMER.slice(-10))), `${seenCustomers.json?.items?.length ?? 0} match(es)`);
const seenMechanics = await api('GET', `/admin/mechanics?search=${encodeURIComponent('System Check')}`, { token: adminToken });
const seenMech = seenMechanics.json?.items?.find((m) => (m.phone ?? '').endsWith(CHECK_MECHANIC.slice(-10)));
record('visibility', 'the new mechanic appears in the admin mechanic list', Boolean(seenMech), seenMech ? `approval status: ${seenMech.approvalStatus}` : 'not found');

// ---------------------------------------------------------------------------------------------------------------
console.log('\n== 5. A customer request reaches the admin');
const brands = await api('GET', '/catalogue/tractor-brands', { token: cust.token });
const brand = (brands.json ?? []).find((b) => (b.models ?? []).length) ?? (brands.json?.items ?? []).find((b) => (b.models ?? []).length);
const model = brand?.models?.[0];
record('request', 'the tractor catalogue lists brands and models', Boolean(model), `${(brands.json?.items ?? brands.json ?? []).length} brands`);

let tractorId = (await api('GET', '/customer/tractors', { token: cust.token })).json?.[0]?.id ?? (await api('GET', '/customer/tractors', { token: cust.token })).json?.items?.[0]?.id;
if (!tractorId && model) {
  const t = await api('POST', '/customer/tractors', { token: cust.token, body: { tractorModelId: model.id, manufacturingYear: 2022, registrationNumber: 'RJ14 CK 9001', lat: 26.92, lng: 75.8, locationLabel: 'System check, Jaipur' } });
  tractorId = t.json?.id;
  record('request', 'the customer can register a tractor', t.status === 201 && Boolean(tractorId), `HTTP ${t.status}`);
} else record('request', 'the customer already has a tractor (reused)', Boolean(tractorId));

const services = await api('GET', `/catalogue/services?tractorId=${tractorId}`, { token: cust.token });
const svc = (services.json?.items ?? services.json ?? [])[0];
const slots = await api('GET', '/catalogue/time-slots', { token: cust.token });
const slot = (slots.json?.items ?? slots.json ?? [])[0];
record('request', 'services and time slots are listed for the customer', Boolean(svc && slot), `${(services.json?.items ?? services.json ?? []).length} services, ${(slots.json?.items ?? slots.json ?? []).length} slots`);

if (svc && slot && tractorId) {
  const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const b = await api('POST', '/bookings', { token: cust.token, body: { tractorId, serviceIds: [svc.id], date: day, timeSlotId: slot.id, serviceAddress: 'System check, Jaipur', serviceLat: 26.92, serviceLng: 75.8 } });
  record('request', 'the customer can place a request', b.status === 201, b.status === 201 ? `${b.json.bookingNo}, status ${b.json.status}` : `HTTP ${b.status} ${JSON.stringify(b.json)}`);
  if (b.status === 201) {
    const list = await api('GET', `/admin/bookings?search=${b.json.bookingNo}`, { token: adminToken });
    const row = list.json?.items?.[0];
    record('request', 'that request is visible in the admin booking list', row?.bookingNo === b.json.bookingNo, row ? `customer ${row.customerName}, ${row.tractorName}, status ${row.status}` : 'not found');
    const detail = await api('GET', `/admin/bookings/${b.json.id}`, { token: adminToken });
    record('request', 'the admin booking detail shows customer, tractor, services and location', Boolean(detail.json?.customer?.fullName && detail.json?.tractor?.displayName && detail.json?.serviceAddress && detail.json?.services?.length), `${detail.json?.customer?.fullName}; ${detail.json?.tractor?.displayName}; ${detail.json?.serviceAddress}`);
    // Tidy up: cancel exactly this booking by its number, never a filter.
    const c = await api('POST', `/admin/bookings/${b.json.id}/cancel`, { token: adminToken, body: { reason: 'system check clean-up' } });
    record('request', `clean-up: ${b.json.bookingNo} cancelled`, c.status === 200 || c.status === 201, `HTTP ${c.status}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) {
  console.log('\nFAILED:');
  for (const f of failed) console.log(` - [${f.area}] ${f.name}${f.detail ? `: ${f.detail}` : ''}`);
}
process.exit(failed.length ? 1 : 0);
