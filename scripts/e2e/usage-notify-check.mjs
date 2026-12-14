#!/usr/bin/env node
/**
 * The interactive usage workspace and its hand-over to the EXISTING notification system, end to end in a real browser:
 *
 *  1. A customer sends a new hour-meter reading (API, exactly as the app does).
 *  2. Dashboard /usage: the chart shows it; hovering the tractor's dot lifts it and shows the right details; clicking it
 *     opens the side panel, whose "View Complete Tractor Profile" goes to the existing profile page.
 *  3. Time range: "Last 7 days" and a custom range; the four counts and the table agree with the API.
 *  4. Selection: select all matching (with its confirmation), cleared when the filters change, select a page.
 *  5. Send Notification with two tractors of ONE customer: a standard CUSTOM template ("Booking reminder") is sent; the
 *     confirmation shows 2 tractors / 1 customer / 1 message; the confirm button is pressed twice but one message exists;
 *     the existing tracking page opens; the customer's inbox has exactly one copy.
 *  6. A standard RECOMMENDATION template ("Engine oil change reminder") is created and submitted for approval, then
 *     cancelled through the API (so this check never sends a recommendation by itself).
 *
 * WHAT IT CHANGES in the dev database (on purpose, every run): one reading (+2.5 h) on TICHECK0001; one custom message
 * sent to that tractor's owner (a demo customer); one cancelled recommendation. Titles carry a run tag.
 * Needs the API (:3001) and dashboard (:3000) on current builds. UA_CUSTOMER_PHONE: the owner of TICHECK0001 (default +919000000002).
 * Screenshots: storage/e2e/audit/un-*.png
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const TAG = `check ${Date.now().toString(36).slice(-5)}`;
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (s) => console.log(`\n== ${s}`);
let checks = 0;
const ok = (cond, msg, detail) => {
  checks++;
  if (!cond) throw new Error(`FAILED: ${msg}${detail === undefined ? '' : `\n   got: ${typeof detail === 'string' ? detail.slice(0, 700) : JSON.stringify(detail).slice(0, 700)}`}`);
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
/**
 * Sign-in codes are limited to 5 an hour per number, so the session is kept (storage/e2e, git-ignored) and refreshed on
 * the next run, the way the app keeps its own. A new code is asked for only when the saved session no longer works.
 */
const SESSION_FILE = resolve(OUT, '.un-customer-session.json');
async function customerSession(phone) {
  if (existsSync(SESSION_FILE)) {
    const saved = JSON.parse(readFileSync(SESSION_FILE, 'utf8'));
    if (saved.phone === phone) {
      const r = await call('POST', '/auth/refresh', { body: { refreshToken: saved.refreshToken } });
      if (r.status === 200 && r.json?.accessToken) {
        writeFileSync(SESSION_FILE, JSON.stringify({ phone, refreshToken: r.json.refreshToken }));
        console.log('  (reusing the saved customer session)');
        return r.json.accessToken;
      }
    }
  }
  const token = await newCustomerSession(phone);
  return token;
}
async function newCustomerSession(phone) {
  let req = await call('POST', '/auth/otp/request', { body: { phone } });
  if (req.status === 429 && req.json?.code === 'OTP_COOLDOWN') {
    const wait = Number(/(\d+) seconds/.exec(req.json.detail ?? '')?.[1] ?? 60);
    console.log(`  (one code a minute: waiting ${wait + 1}s)`);
    await sleep((wait + 1) * 1000);
    req = await call('POST', '/auth/otp/request', { body: { phone } });
  }
  if (req.status === 429) throw new Error(`No sign-in code for ${phone} (${req.json?.code}). Codes are limited to 5 an hour.`);
  const v = await call('POST', '/auth/otp/verify', { body: { phone, code: CODE, app: 'customer', deviceLabel: 'usage-notify-check' } });
  if (!v.json?.tokens?.accessToken) throw new Error(`Sign-in failed for ${phone}: ${v.status}`);
  writeFileSync(SESSION_FILE, JSON.stringify({ phone, refreshToken: v.json.tokens.refreshToken }));
  return v.json.tokens.accessToken;
}
const istDay = (offsetDays = 0) => new Date(Date.now() + 330 * 60_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);

// =====================================================================================================================
step('1. The customer updates the engine hours');
const customer = await customerSession(PHONE);
const list = await must('GET', '/customer/tractors', { token: customer });
const tractor = (Array.isArray(list) ? list : list.items).find((t) => String(t.registrationNumber ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase() === REG);
ok(tractor, `the customer's test tractor ${REG} exists (made by scripts/e2e/intelligence-check.mjs)`);
const before = await must('GET', `/customer/tractors/${tractor.id}/hours`, { token: customer });
const next = Math.round(((before.current?.hours ?? 0) + 2.5) * 10) / 10;
const clientRef = `un-check-${randomUUID().slice(0, 12)}`;
let sent = await call('PUT', `/customer/tractors/${tractor.id}/hours`, { token: customer, body: { hours: next, clientRef } });
if (sent.status === 422 && sent.json?.code === 'HOURS_CONFIRM_REQUIRED') sent = await call('PUT', `/customer/tractors/${tractor.id}/hours`, { token: customer, body: { hours: next, clientRef, confirm: true } });
ok(sent.status === 200 && sent.json.reading.hours === next, `reading saved: ${next} h`, sent.text);
const history = await must('GET', `/customer/tractors/${tractor.id}/hours`, { token: customer });
ok(history.items[0]?.hours === next && history.items[0]?.previousHours === before.current?.hours, 'the backend kept it in the history with the previous reading');

const adminToken = (await must('POST', '/auth/admin/login', { body: { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD } })).tokens.accessToken;
const admin = (m, p, body) => must(m, p, { token: adminToken, body });
const owner = (await admin('GET', `/admin/usage-analytics/tractors/${tractor.id}`)).tractor;
const hoursLabel = `${next.toLocaleString('en-IN', { maximumFractionDigits: 1 })} h`;

// =====================================================================================================================
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000 });
let problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(`console: ${m.text().slice(0, 200)}`); });
page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
const text = (sel = 'main') => page.evaluate((s) => (document.querySelector(s) ?? document.body).innerText, sel);
const waitText = async (t, sel = 'body', timeout = 20000) => {
  try {
    await page.waitForFunction((s, q) => (document.querySelector(q) ?? document.body).innerText.toLowerCase().includes(s.toLowerCase()), { timeout }, t, sel);
  } catch {
    throw new Error(`FAILED: timed out waiting for "${t}". On screen: ${(await text(sel)).replace(/\s+/g, ' ').slice(0, 700)}`);
  }
};
const click = async (label, selector = 'button, a, [role=radio], [role=tab]') => {
  const found = await page.evaluate((l, s) => {
    const b = [...document.querySelectorAll(s)].find((x) => x.innerText.trim() === l && !x.disabled);
    if (!b) return false;
    b.click();
    return true;
  }, label, selector);
  if (!found) throw new Error(`FAILED: nothing clickable called "${label}". Buttons: ${(await page.$$eval('button', (bs) => bs.map((b) => b.innerText.trim()).filter(Boolean))).join(' | ').slice(0, 900)}`);
  await sleep(500);
};
/** Sets a React-controlled input's value the way a person typing would. */
const setInput = (selector, value) => page.$eval(selector, (el, v) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, value);
const shot = (name) => page.screenshot({ path: resolve(OUT, `un-${name}.png`), fullPage: true });
const barText = async () => (await page.$eval('[aria-label="Selected tractors"]', (e) => e.innerText).catch(() => '')).replace(/\s+/g, ' ');
const noProblems = () => problems.filter((p) => p !== '401 GET /api/v1/auth/me');
const tableTotal = async () => Number(((await text()).match(/([\d,]+) matching tractors?\./) ?? [])[1]?.replace(/,/g, '') ?? NaN);

try {
  await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
  await page.type('input[autocomplete="username"]', env.SUPER_ADMIN_EMAIL);
  await page.type('input[type=password]', env.SUPER_ADMIN_PASSWORD);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);
  problems = [];

  // ===================================================================================================================
  step('2. The chart: hover lifts the dot with the right details; a click opens the side panel');
  await page.goto(`${DASH}/usage`, { waitUntil: 'networkidle0' });
  await waitText('Engine hours across');
  const dot = `circle.tm-dot[data-id="${tractor.id}"]`;
  await page.waitForSelector(dot);
  await page.hover(dot);
  await sleep(400);
  ok(await page.$eval(dot, (c) => c.classList.contains('is-hot')), 'hovering lifts the dot (is-hot class: scale and shadow)');
  ok(await page.$('circle.tm-dot-top') !== null, 'a raised copy is drawn above the neighbouring dots');
  const tip = (await page.$eval('.tm-tip', (e) => e.innerText)).replace(/\s+/g, ' ');
  for (const part of [owner.brand, owner.model, hoursLabel, owner.customer.name, REG, 'Hour meter updated', 'Location']) ok(tip.includes(part), `tooltip shows "${part}"`, tip);
  const box = await page.$eval('.tm-tip', (e) => { const r = e.getBoundingClientRect(); const p = e.parentElement.getBoundingClientRect(); return { l: r.left - p.left, r: p.right - r.right }; });
  ok(box.l >= 0 && box.r >= 0, 'the tooltip stays inside the chart', box);
  ok(await page.evaluate(() => [...document.querySelectorAll('[aria-label="Legend"] li')].some((li) => li.className.includes('font-semibold'))), "the tractor's brand is highlighted in the legend");
  await shot('hover');
  await page.mouse.move(5, 5);
  await sleep(400);
  ok(!(await page.$eval(dot, (c) => c.classList.contains('is-hot'))), 'moving away lets the dot settle back');

  await page.click(dot);
  await page.waitForSelector('[role=dialog][aria-label="Tractor details"]');
  await waitText('Engine-hour history', '[role=dialog]');
  const drawer = (await text('[role=dialog]')).replace(/\s+/g, ' ');
  for (const part of [tractor.id, REG, owner.customer.name, hoursLabel, 'Upcoming maintenance', 'Service records', 'Spare parts', 'Bookings']) ok(drawer.toLowerCase().includes(part.toLowerCase()), `side panel shows "${part}"`);
  await shot('drawer');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), click('View Complete Tractor Profile', '[role=dialog] a')]);
  ok(page.url().endsWith(`/usage/tractors/${tractor.id}`), 'View Complete Tractor Profile opens the existing profile page');
  await waitText('Reading history');

  // ===================================================================================================================
  step('3. Time range: presets, custom dates, four separate counts');
  await page.goto(`${DASH}/usage`, { waitUntil: 'networkidle0' });
  await click('Last 7 days', '[role=radio]');
  await waitText('With a reading in the period');
  await sleep(1200);
  const sum = await admin('GET', `/admin/usage-analytics/period-summary?periodFrom=${istDay(6)}&periodTo=${istDay(0)}`);
  const cards = await page.$$eval('[aria-label="Which tractors"] [role=radio]', (bs) => bs.map((b) => b.innerText.replace(/\s+/g, ' ')));
  const n = (label) => Number((cards.find((c) => c.startsWith(label)) ?? '').replace(label, '').trim().split(' ')[0].replace(/,/g, ''));
  ok(n('Registered in the period') === sum.registered && n('With a reading in the period') === sum.withReading && n('Updated in the period') === sum.updated && n('Not updated in the period') === sum.notUpdated,
    `the four counts match the API (registered ${sum.registered}, with a reading ${sum.withReading}, updated ${sum.updated}, not updated ${sum.notUpdated})`, cards);
  ok(sum.updated >= 1, 'the reading sent in step 1 counts as an update in the last 7 days');
  await click(`Updated in the period ${sum.updated}`, '[aria-label="Which tractors"] [role=radio]').catch(async () => {
    await page.evaluate(() => [...document.querySelectorAll('[aria-label="Which tractors"] [role=radio]')].find((b) => b.innerText.startsWith('Updated in the period')).click());
  });
  await sleep(1500);
  ok(await tableTotal() === sum.updated, `the table lists the ${sum.updated} updated tractor(s)`, await tableTotal());
  ok(page.url().includes('periodBasis=updated') && page.url().includes(`periodFrom=${istDay(6)}`), 'the time range is in the address (bookmarkable)');
  await shot('period');

  await click('Custom range', '[role=radio]');
  await page.waitForSelector('input[aria-label="From date"]');
  await setInput('input[aria-label="From date"]', istDay(60));
  await setInput('input[aria-label="To date"]', istDay(30));
  await click('Apply');
  await sleep(1500);
  const old = await admin('GET', `/admin/usage-analytics/period-summary?periodFrom=${istDay(60)}&periodTo=${istDay(30)}`);
  ok(page.url().includes(`periodFrom=${istDay(60)}`) && page.url().includes(`periodTo=${istDay(30)}`), `custom range applied (${istDay(60)} to ${istDay(30)})`);
  ok(await tableTotal() === old.updated, `custom range: the table shows the ${old.updated} tractor(s) updated in it, and none from after it`);
  await click('All time', '[role=radio]');
  await sleep(1200);

  // ===================================================================================================================
  step('4. Selection');
  const all = await admin('GET', '/admin/usage-analytics/tractors/ids');
  await click(`Select all ${all.total} matching`);
  await waitText('Select every matching tractor?');
  await click(`Select ${all.total} tractors`);
  await sleep(800);
  ok((await barText()).includes(`${all.total} tractors selected`) && (await barText()).includes(`${all.customers} unique customer`), `select all matching: ${all.total} tractors, ${all.customers} customers (from the server)`, await barText());
  await page.select('select[aria-label="Sort by"]', 'hours');
  await sleep(1000);
  ok((await barText()).includes(`${all.total} tractors selected`), 'changing the sort order keeps the selection');
  await page.type('input[aria-label="Search tractors"]', 'Geeta');
  await sleep(1500);
  await waitText('The selection was cleared because the filters or the search changed');
  ok((await barText()) === '', 'a new search clears the selection, and says so');
  const geeta = await admin('GET', '/admin/usage-analytics/tractors/ids?q=Geeta');
  await click('Select this page');
  ok((await barText()).includes(`${geeta.total} tractor${geeta.total === 1 ? '' : 's'} selected`) && (await barText()).includes('1 unique customer'), `${geeta.total} tractors of one customer selected: 1 unique customer`, await barText());
  ok(geeta.total >= 2, 'the customer owns at least two tractors (so duplicate handling is really tested)', geeta.total);
  await shot('selection');

  // ===================================================================================================================
  step('5. Send Notification → standard template (custom message) → confirm → existing tracking');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), click('Send Notification')]);
  ok(page.url().includes('/messaging/campaigns/new?from=usage'), 'opens the existing message editor with the selection');
  await page.waitForSelector('[data-testid=choose-template]');
  ok((await text()).includes(`${geeta.total} selected tractors`), 'the template step shows the selected tractors');
  await page.click('[data-testid=template-booking-reminder]');
  await page.waitForSelector('[data-testid=editor-origin]');
  const title1 = `Book your next service, {customer} (${TAG})`;
  await setInput('input[maxlength="90"]', title1);
  await waitText('1 unique customer');
  ok((await page.$$eval('[data-testid=picked-tractors] > span', (c) => c.length)) === geeta.total, `the ${geeta.total} tractors arrive as "Chosen tractors"`);
  await click('Send now');
  await page.waitForSelector('[data-testid=confirm-send]');
  await sleep(800);
  const confirm = (await text('[role=dialog]')).replace(/\s+/g, ' ');
  ok(confirm.includes(`Selected tractors ${geeta.total}`) && confirm.includes('Unique customers 1') && confirm.includes('Messages to send (one per customer) 1'), 'confirmation: selected tractors, 1 unique customer, 1 message', confirm);
  ok(confirm.includes('each receives one message, not one per tractor'), 'the confirmation explains the duplicate handling');
  ok(confirm.includes(owner.customer.name), 'the recipient preview lists the customer');
  await shot('confirm');
  // Press confirm twice quickly: only one message may result.
  await page.$eval('[data-testid=confirm-send-button]', (b) => { b.click(); b.click(); });
  await page.waitForFunction(() => /\/messaging\/campaigns\/[0-9a-f-]{36}$/.test(location.pathname), { timeout: 20000 });
  const campaignId = page.url().split('/').pop();
  await waitText('Delivered');
  const found = await admin('GET', `/admin/messaging/campaigns?q=${encodeURIComponent(TAG)}`);
  ok(found.items.length === 1 && found.items[0].status === 'SENT', 'exactly one message was created and sent (the double press did not duplicate it)', found.items.map((c) => c.status));
  const detail = await admin('GET', `/admin/messaging/campaigns/${campaignId}`);
  ok(detail.stats?.sent === 1 || detail.lastRunSummary?.sent === 1, 'tracking: sent to 1 person', { stats: detail.stats, run: detail.lastRunSummary });
  ok((await text()).toLowerCase().includes('read') && (await text()).toLowerCase().includes('pressed the button'), 'the existing tracking page shows delivered / read / pressed');
  ok(detail.stats?.failed === 0 && (await text()).includes('0 failed'), 'tracking shows the failed count (0)', detail.stats);
  await shot('tracking');
  const inbox = await must('GET', '/me/notifications?limit=50', { token: customer });
  const mine = (inbox.items ?? inbox).filter((x) => String(x.title).includes(TAG));
  ok(mine.length === 1, `the customer's inbox has exactly one copy`, mine.length);
  ok(mine[0].title.startsWith('Book your next service, Geeta') || !mine[0].title.includes('{customer}'), `personalised: "${mine[0].title}"`);

  // ===================================================================================================================
  step('6. A standard recommendation template is created and submitted for approval (then cancelled)');
  await page.goto(`${DASH}/usage`, { waitUntil: 'networkidle0' });
  await page.type('input[aria-label="Search tractors"]', 'Geeta');
  await sleep(1500);
  await click('Select this page');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), click('Send Notification')]);
  await page.waitForSelector('[data-testid=template-engine-oil]');
  await page.click('[data-testid=template-engine-oil]');
  await page.waitForSelector('[data-testid=editor-origin]');
  ok((await text()).includes('Engine oil change reminder') && (await text()).includes('What it is based on'), 'the template opens as a recommendation tied to the engine-oil job');
  const title2 = `Engine oil change for your {tractor} (${TAG})`;
  await setInput('input[maxlength="90"]', title2);
  await sleep(1500);
  await click('Submit for approval');
  await page.waitForSelector('[data-testid=confirm-send]');
  await sleep(800);
  const confirm2 = (await text('[role=dialog]')).replace(/\s+/g, ' ');
  ok(confirm2.includes('Recommendations to send (one per suitable tractor)') && confirm2.includes('Unique customers 1'), 'confirmation counts one recommendation per suitable tractor, one customer', confirm2);
  await page.click('[data-testid=confirm-send-button]');
  await page.waitForFunction(() => /\/messaging\/campaigns\/[0-9a-f-]{36}$/.test(location.pathname), { timeout: 20000 });
  const recId = page.url().split('/').pop();
  const rec = await admin('GET', `/admin/messaging/campaigns/${recId}`);
  ok(rec.status === 'PENDING_APPROVAL' && rec.kind === 'RECOMMENDATION' && rec.maintenanceTask === 'ENGINE_OIL_CHANGE', 'saved and waiting for approval, nothing sent yet');
  await admin('POST', `/admin/messaging/campaigns/${recId}/cancel`, { reason: `usage-notify-check ${TAG}: test only` });
  ok((await admin('GET', `/admin/messaging/campaigns/${recId}`)).status === 'CANCELLED', 'cancelled again by this check (no recommendation goes out)');

  ok(noProblems().length === 0, 'no console errors or failed API calls', noProblems().join('\n'));
} finally {
  await browser.close();
}
console.log(`\nAll ${checks} checks passed. Screenshots in storage/e2e/audit/un-*.png`);
