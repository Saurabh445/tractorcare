#!/usr/bin/env node
/**
 * Engine-hour readings end to end: a customer sends a reading, and the admin sees it in Tractor Usage Analytics.
 *
 *   node scripts/e2e/usage-analytics-check.mjs
 *
 * 1. Signs in as a demo customer (one sign-in code; codes are limited to one a minute and 5 an hour per phone) and, on the
 *    customer's test tractor "TI CHECK 0001" (made by scripts/e2e/intelligence-check.mjs; else their first tractor), sends a
 *    reading a little above the current one, exactly as the app does (PUT with a clientRef). It checks the rules live:
 *    the same submission sent twice is saved once, and a lower figure is refused.
 * 2. Checks the admin API: the overview, the records list and the tractor profile all show that reading.
 * 3. Drives the dashboard in headless Chrome as the Super Admin: menu, KPIs, the three main-chart views, the table views,
 *    every further-analytics tab, the records table search, and the tractor profile. Fails on any console error or failed
 *    API call. It never corrects, withdraws or verifies a reading (backend/test/usage-analytics.e2e-spec.ts covers those
 *    against the test database); it only opens and cancels the dialog.
 *
 * Each run ADDS one real reading (a few hours more) to that tractor's history. Needs the API (:3001) and dashboard (:3000)
 * on the current builds. Environment: UA_CUSTOMER_PHONE (default +919000000002). Screenshots: storage/e2e/audit/ua-*.png
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import puppeteer from 'puppeteer-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const DASH = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3000';
const API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = resolve(root, 'storage', 'e2e', 'audit');
const CODE = env.DEV_OTP_CODE ?? '123456';
const PHONE = process.env.UA_CUSTOMER_PHONE ?? '+919000000002';
const REG = 'TICHECK0001';
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (s) => console.log(`\n== ${s}`);
let checks = 0;
const ok = (cond, msg, detail) => {
  checks++;
  if (!cond) throw new Error(`FAILED: ${msg}${detail === undefined ? '' : `\n   got: ${typeof detail === 'string' ? detail.slice(0, 600) : JSON.stringify(detail).slice(0, 600)}`}`);
  console.log(`  ✓ ${msg}`);
};
async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  return { status: res.status, json, text };
}
const must = async (method, path, opts, expected = [200, 201]) => {
  const r = await call(method, path, opts);
  if (!expected.includes(r.status)) throw new Error(`FAILED: ${method} ${path} answered ${r.status}: ${r.text.slice(0, 300)}`);
  return r.json;
};
async function customerSession(phone) {
  let req = await call('POST', '/auth/otp/request', { body: { phone } });
  if (req.status === 429 && req.json?.code === 'OTP_COOLDOWN') {
    const wait = Number(/(\d+) seconds/.exec(req.json.detail ?? '')?.[1] ?? 60);
    console.log(`  (one code a minute: waiting ${wait + 1}s)`);
    await sleep((wait + 1) * 1000);
    req = await call('POST', '/auth/otp/request', { body: { phone } });
  }
  if (req.status === 429) throw new Error(`No sign-in code for ${phone} (${req.json?.code}). Codes are limited to 5 an hour; wait or set UA_CUSTOMER_PHONE.`);
  const v = await call('POST', '/auth/otp/verify', { body: { phone, code: CODE, app: 'customer', deviceLabel: 'usage-analytics-check' } });
  if (!v.json?.tokens?.accessToken) throw new Error(`Sign-in failed for ${phone}: ${v.status} ${v.text.slice(0, 200)}`);
  return v.json.tokens.accessToken;
}

// =====================================================================================================================
step('1. The customer sends a new hour-meter reading');
const customer = await customerSession(PHONE);
const mine = await must('GET', '/customer/tractors', { token: customer });
const list = Array.isArray(mine) ? mine : mine.items;
const tractor = list.find((t) => String(t.registrationNumber ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase() === REG) ?? list[0];
ok(tractor, `the customer has a tractor to update (${tractor?.registrationNumber ?? tractor?.id})`);
const before = await must('GET', `/customer/tractors/${tractor.id}/hours`, { token: customer });
const current = before.current?.hours ?? (tractor.engineHours === null ? 0 : Number(tractor.engineHours));
const next = Math.round((current + 2.5) * 10) / 10;
const clientRef = `ua-check-${randomUUID().slice(0, 12)}`;
let sent = await call('PUT', `/customer/tractors/${tractor.id}/hours`, { token: customer, body: { hours: next, clientRef } });
if (sent.status === 422 && sent.json?.code === 'HOURS_CONFIRM_REQUIRED') {
  // The previous reading was very recent, so +2.5 h is more than the clock allows: the app asks the person, who confirms.
  ok(typeof sent.json?.context?.warning === 'string', `an unusual rise is not saved silently: the customer is asked first ("${sent.json.context?.warning}")`);
  sent = await call('PUT', `/customer/tractors/${tractor.id}/hours`, { token: customer, body: { hours: next, clientRef, confirm: true } });
}
ok(sent.status === 200 && sent.json?.reading?.hours === next && sent.json.duplicate === false, `saved ${current} h → ${next} h`, sent.json ?? sent.text);
const readingId = sent.json.reading.id;
ok(sent.json.reading.previousHours === (before.current ? current : null) && sent.json.reading.origin === 'UPDATE' && sent.json.reading.source === 'CUSTOMER', 'stored with the previous figure, the difference, origin UPDATE and source CUSTOMER', sent.json.reading);
const again = await must('PUT', `/customer/tractors/${tractor.id}/hours`, { token: customer, body: { hours: next, clientRef, confirm: true } });
ok(again.duplicate === true && again.reading.id === readingId, 'the same submission sent twice (double tap, retry) is saved once');
const lower = await call('PUT', `/customer/tractors/${tractor.id}/hours`, { token: customer, body: { hours: Math.max(0, next - 10), clientRef: `ua-check-${randomUUID().slice(0, 12)}` } });
ok(lower.status === 422 && lower.json?.code === 'ENGINE_HOURS_LOWER', 'a lower figure is refused (corrections go through the correction flow)', lower.json);
const after = await must('GET', `/customer/tractors/${tractor.id}/hours`, { token: customer });
ok(after.current?.hours === next && after.items[0]?.id === readingId && after.total === before.total + 1, `the customer's history now starts with the new reading (${after.total} readings)`);

// =====================================================================================================================
step('2. The admin API shows it');
const adminToken = (await must('POST', '/auth/admin/login', { body: { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD } })).tokens.accessToken;
const admin = (p) => must('GET', `/admin/usage-analytics/${p}`, { token: adminToken });
const profile = await admin(`tractors/${tractor.id}`);
const brandKey = profile.tractor.brandKey;
ok(profile.tractor.hours === next && profile.readings.at(-1)?.id === readingId, `tractor profile: current ${next} h, newest reading is this one`);
const overview = await admin(`overview?brand=${encodeURIComponent(brandKey)}`);
const point = overview.points.find((p) => p.id === tractor.id);
ok(point?.hours === next && point.stale === false, `overview (brand ${profile.tractor.brand}): the tractor's dot sits at ${next} h and is current`, point);
ok(overview.ranges.reduce((n, r) => n + r.total, 0) === overview.kpis.withHours, `range counts add up to the tractors with hours (${overview.kpis.withHours})`);
const rows = await admin(`tractors?q=${encodeURIComponent(tractor.registrationNumber ?? '')}&sort=updated`);
ok(rows.items.some((r) => r.id === tractor.id && r.hours === next), 'records list: found by registration number with the new figure');
const all = await admin('overview');
const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const trends = await admin(`trends?from=${today}&to=${today}&granularity=day`);
ok(trends.current.readings >= 1 && trends.periods.some((p) => p.readings >= 1), `trends: today has ${trends.current.readings} reading(s)`);

// =====================================================================================================================
step('3. The dashboard, in a real browser');
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000 });
let problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(`console: ${m.text().slice(0, 200)}`); });
page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
const text = () => page.evaluate(() => (document.querySelector('main') ?? document.body).innerText);
const waitText = async (t, timeout = 20000) => {
  try {
    await page.waitForFunction((s) => (document.querySelector('main') ?? document.body).innerText.toLowerCase().includes(s.toLowerCase()), { timeout }, t);
  } catch {
    throw new Error(`FAILED: timed out waiting for "${t}". On screen: ${(await text()).replace(/\s+/g, ' ').slice(0, 600)}`);
  }
};
const click = async (label, selector = 'button, a, [role=tab], [role=radio]') => {
  const found = await page.evaluate((l, s) => {
    const b = [...document.querySelectorAll(s)].find((x) => x.innerText.trim() === l && !x.disabled);
    if (!b) return false;
    b.click();
    return true;
  }, label, selector);
  if (!found) throw new Error(`FAILED: nothing clickable called "${label}"`);
  await sleep(500);
};
const shot = (name) => page.screenshot({ path: resolve(OUT, `ua-${name}.png`), fullPage: true });
const noProblems = () => problems.filter((p) => p !== '401 GET /api/v1/auth/me');

try {
  await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
  await page.type('input[autocomplete="username"]', env.SUPER_ADMIN_EMAIL);
  await page.type('input[type=password]', env.SUPER_ADMIN_PASSWORD);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);
  const nav = await page.$$eval('nav[aria-label=Main] a', (as) => as.map((a) => a.textContent.trim()));
  ok(nav.includes('Usage Analytics'), 'the side menu has "Usage Analytics"');
  problems = [];

  await page.goto(`${DASH}/usage`, { waitUntil: 'networkidle0' });
  await waitText('Registered tractors');
  const t1 = await text();
  for (const k of ['Registered tractors', 'Brands', 'Recorded engine hours', 'Updated recently', 'Requiring attention']) ok(t1.toLowerCase().includes(k.toLowerCase()), `KPI "${k}" is shown`);
  ok(t1.includes(all.kpis.tractors.toLocaleString('en-IN')), `the tractor count matches the API (${all.kpis.tractors})`);
  const dots = await page.$$eval('svg circle', (c) => c.length);
  ok(dots >= all.points.length, `the main chart draws a dot for each of the ${all.points.length} tractors with hours (${dots} circles)`);
  await page.hover(`svg circle[aria-label*="${point.model.replace(/"/g, '')}"]`).catch(() => {});
  await shot('overview');

  await click('Spread by brand');
  ok(await page.$$eval('svg rect', (r) => r.length) > 0, 'brand spread (box) view draws');
  await click('Count by range');
  await waitText('Click a bar to filter to that range');
  ok((await text()).includes(overview.settings.hourRangeLabels.at(-1)), `range view labels the ranges (${overview.settings.hourRangeLabels.join(', ')})`);
  const tableButtons = await page.$$('button[aria-label^="View as table: engine hours"]');
  await tableButtons[0].click();
  await sleep(400);
  ok((await text()).toLowerCase().includes('range (hours)'), 'the main chart has a table view');
  await click('Show chart');
  await click('Each tractor');

  for (const tab of ['Models', 'Horsepower', 'Service history', 'Maintenance', 'Spare parts', 'Geography', 'Readings over time']) {
    await click(tab, '[role=tab]');
    await sleep(700);
  }
  await waitText('Readings saved');
  await waitText('Estimated hours a day');
  ok(true, 'every further-analytics tab opens (models, HP, service, maintenance, parts, geography, time)');
  await shot('trends');

  step('Filters and the records table');
  await page.goto(`${DASH}/usage?brand=${encodeURIComponent(brandKey)}&reading=current`, { waitUntil: 'networkidle0' });
  await waitText('Reset filters (2)');
  await waitText('Tractor records');
  await page.type('input[aria-label="Search tractors"]', tractor.registrationNumber ?? profile.tractor.customer.name);
  await sleep(1500);
  await waitText(`${next.toLocaleString('en-IN', { maximumFractionDigits: 1 })} h`);
  ok(true, `filtered by brand + "up to date", the table finds the tractor with ${next} h`);
  await shot('filtered');
  await click('Reset filters (2)');
  ok(!(await page.evaluate(() => location.search)).includes('brand='), 'reset clears the filters from the address');

  step('The tractor profile');
  await page.goto(`${DASH}/usage/tractors/${tractor.id}`, { waitUntil: 'networkidle0' });
  await waitText('Reading history');
  const t3 = await text();
  ok(t3.includes(profile.tractor.customer.name) && t3.includes(`${next.toLocaleString('en-IN', { maximumFractionDigits: 1 })} h`), 'profile shows the owner and the new reading');
  ok(t3.includes('Maintenance (upcoming and due)') && t3.includes('Service history') && t3.includes('Spare parts'), 'profile has maintenance, service and parts sections');
  await click('Correct');
  await waitText('Correct a reading');
  await click('Cancel');
  ok(true, 'the correction dialog opens and closes (nothing changed)');
  await shot('profile');

  ok(noProblems().length === 0, 'no console errors or failed API calls', noProblems().join('\n'));
} finally {
  await browser.close();
}
console.log(`\nAll ${checks} checks passed. Screenshots in storage/e2e/audit/ua-*.png`);
