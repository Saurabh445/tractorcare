#!/usr/bin/env node
/**
 * Smart recommendations and custom notifications, end to end across the REAL interfaces:
 *
 *   Admin dashboard (real browser)  >  backend + database  >  Customer app (Android emulator)  >  booking  >  dashboard figures
 *
 *    1. the admin finds the customer's tractor by its technical details and opens its full profile
 *    2. writes a recommendation for that tractor, checks the phone preview, submits it, and approves it
 *    3. writes a custom message (with a button) to that customer and sends it now
 *    4. the customer sees the advice on Home and both messages in the inbox, with the source label and the unread counts
 *    5. opens the custom message (read), presses "Book service" on the recommendation (click) and sends the booking
 *    6. the dashboard shows delivered, read, pressed and "booked after" for the recommendation
 *
 *   node scripts/e2e/messaging-flow.mjs
 *
 * Uses the Super Admin from .env and the customer who is already signed in on the emulator (default: the seed demo customer
 * Ramesh Yadav, +919000000001, tractor RJ14DM0001; override with MSG_CUSTOMER_PHONE, MSG_CUSTOMER_NAME, MSG_TRACTOR_REG). Development database only. It leaves two sent messages and one
 * REQUESTED servicing booking for that customer. Screenshots: storage/e2e/android/msg-*.png and storage/e2e/audit/msg-*.png
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import puppeteer from 'puppeteer-core';
import { openAndroid } from './android-driver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const DASH = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3000';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = resolve(root, 'storage', 'e2e', 'audit');
mkdirSync(OUT, { recursive: true });
// Whoever is signed in to the customer app on the emulator (seed demo customer Ramesh Yadav by default).
const CUSTOMER = { pkg: 'app.tractorcare.customer_app', phone: process.env.MSG_CUSTOMER_PHONE ?? '+919000000001', name: process.env.MSG_CUSTOMER_NAME ?? 'Ramesh Yadav' };
const REG = process.env.MSG_TRACTOR_REG ?? 'RJ14DM0001';
const SLOT = process.env.ANDROID_SLOT ?? 'Afternoon';
const STAMP = new Date().toISOString().slice(11, 16).replace(':', '');
const REC_TITLE = `Engine oil check for your tractor (${STAMP})`;
const MSG_TITLE = `Free service camp this Sunday (${STAMP})`;

const a = openAndroid();
const sleep = a.sleep;
let checks = 0;
const ok = (cond, msg, detail) => {
  checks++;
  if (!cond) throw new Error(`FAILED: ${msg}${detail === undefined ? '' : `\n   got: ${String(detail).slice(0, 700)}`}`);
  console.log(`  ✓ ${msg}`);
};
const step = (s) => console.log(`\n== ${s}`);

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const login = await call('POST', '/auth/admin/login', { body: { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD } });
if (login.status !== 200) throw new Error(`The Super Admin cannot sign in (${login.status}).`);
const admin = login.json.tokens.accessToken;

// ------------------------------------------------------------------------------------------------------------- browser
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], defaultViewport: { width: 1440, height: 1000 } });
const page = await browser.newPage();
let problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('response', (r) => {
  if (r.status() >= 400 && r.url().includes('/api/') && !r.url().includes('/auth/session')) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
});
const text = () => page.evaluate(() => (document.querySelector('main') ?? document.body).innerText);
const waitText = async (t, timeout = 20000) => {
  try {
    await page.waitForFunction((s) => (document.querySelector('main') ?? document.body).innerText.toLowerCase().includes(s.toLowerCase()), { timeout }, t);
  } catch {
    throw new Error(`FAILED: timed out waiting for "${t}". On screen: ${(await text()).replace(/\s+/g, ' ').slice(0, 600)}`);
  }
};
const go = async (path) => {
  await page.goto(`${DASH}${path}`, { waitUntil: 'networkidle0' });
  await sleep(400);
};
const dshot = (name) => page.screenshot({ path: resolve(OUT, `msg-${name}.png`) });
const clickButton = async (label, { within } = {}) => {
  const found = await page.evaluate((l, w) => {
    const scope = w ? document.querySelector(w) : document;
    const b = [...(scope ?? document).querySelectorAll('button, a')].find((x) => x.innerText.trim() === l && !x.disabled);
    if (!b) return false;
    b.click();
    return true;
  }, label, within ?? null);
  if (!found) throw new Error(`FAILED: no enabled button "${label}". Buttons: ${(await page.$$eval('button', (bs) => bs.map((b) => b.innerText.trim()).filter(Boolean))).join(' | ')}`);
  await sleep(500);
};
/** The form control a <label> belongs to, found by the start of the label's words. */
const control = async (labelStart) => {
  const id = await page.evaluate((l) => [...document.querySelectorAll('label')].find((x) => x.innerText.trim().startsWith(l))?.htmlFor ?? null, labelStart);
  if (!id) throw new Error(`FAILED: no field labelled "${labelStart}"`);
  return `[id="${id}"]`;
};
const fillField = async (labelStart, value) => {
  const sel = await control(labelStart);
  await page.click(sel, { clickCount: 3 });
  await page.type(sel, value, { delay: 5 });
};
const choose = async (labelStart, value) => page.select(await control(labelStart), value);
/** Picks the option whose words start with `words`. */
const chooseText = async (labelStart, words) => {
  const sel = await control(labelStart);
  const value = await page.$eval(sel, (el, w) => [...el.options].find((o) => o.text.startsWith(w))?.value ?? null, words);
  if (value === null) throw new Error(`FAILED: "${labelStart}" has no option "${words}"`);
  await page.select(sel, value);
};
const noProblems = (where) => {
  ok(problems.length === 0, `${where}: no console errors and no failed API calls`, problems.join('; '));
  problems = [];
};

const tractor = (await call('GET', `/admin/messaging/tractors?q=${REG}`, { token: admin })).json.items.find((t) => t.registration === REG);
if (!tractor) throw new Error(`No tractor ${REG}: run android-workflow.mjs first, or set MSG_TRACTOR_REG.`);
let recId;
let msgId;

try {
  step('1. The admin finds the tractor by its technical details and reads its full profile (dashboard)');
  await go('/login');
  await page.type('input[autocomplete="username"]', env.SUPER_ADMIN_EMAIL);
  await page.type('input[type=password]', env.SUPER_ADMIN_PASSWORD);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);
  const nav = await page.$$eval('nav[aria-label=Main] a', (as) => as.map((x) => x.textContent.trim()));
  ok(nav.includes('Recommendations'), 'the side menu has "Recommendations"');
  problems = [];
  await go('/messaging');
  await waitText('Recommendations & messages');
  await dshot('overview');
  noProblems('overview');

  await go('/messaging/tractors');
  await waitText('Engine hours');
  await chooseText('Brand', tractor.name.split(' ')[0]);
  await sleep(1500);
  if (tractor.horsepower) await fillField('HP from', String(tractor.horsepower - 2));
  await fillField('Search', REG);
  await sleep(1500);
  await waitText(REG);
  ok((await text()).includes(tractor.customer.name), `filtering by brand${tractor.horsepower ? ', horsepower' : ''} and registration finds ${tractor.name} (${REG}) of ${tractor.customer.name}`);
  await page.evaluate((r) => [...document.querySelectorAll('tbody tr')].find((tr) => tr.innerText.includes(r))?.click(), REG);
  await waitText('Maintenance', 20000);
  await waitText('Service history');
  const modal = await text();
  ok(/Specification/.test(modal) && /Oil and coolant/.test(modal) && /Compatible filters/.test(modal), 'the profile shows specification, oil and coolant, compatible filters, maintenance and history');
  await dshot('tractor-profile');
  noProblems('tractor profile');

  step('2. A recommendation for that tractor: preview, submit, approve (dashboard)');
  await clickButton('Recommend for this tractor');
  await waitText('New recommendation');
  await waitText(tractor.name);
  await choose('Maintenance job', 'ENGINE_OIL_CHANGE');
  await sleep(1500);
  await waitText('will receive it');
  let summary = await page.$eval('[data-testid=audience-summary]', (e) => e.innerText);
  if (/^0 tractors/.test(summary.trim())) {
    console.log(`  (this model has no oil-change rule: ${summary.replace(/\s+/g, ' ')}; the recommendation goes without a job)`);
    await choose('Maintenance job', '');
    await sleep(1500);
    summary = await page.$eval('[data-testid=audience-summary]', (e) => e.innerText);
  }
  ok(/^1 tractor will receive it/.test(summary.trim()), 'the live audience count says exactly this one tractor will receive it', summary);
  await choose('Category', 'ENGINE_OIL');
  await choose('Priority', 'HIGH');
  await fillField('Title', REC_TITLE);
  await fillField('Message', 'Hello {customer}, your {tractor} is at {hours}. Book an engine oil change with us and a mechanic will come to your farm.');
  await choose('Button', 'BOOK_SERVICE');
  await sleep(500);
  const preview = await page.$$eval('main aside', (els) => els.at(-1)?.innerText ?? '');
  ok(preview.includes('Engine oil check for your tractor') && preview.includes(tractor.name) && preview.includes('Book service'), 'the phone preview fills in the customer, the tractor and the hours, with the Book service button', preview.replace(/\s+/g, ' '));
  await dshot('recommendation-editor');
  await clickButton('Submit for approval');
  await page.waitForFunction(() => /\/messaging\/campaigns\/[0-9a-f-]{36}$/.test(location.pathname), { timeout: 20000 });
  recId = page.url().split('/').pop();
  await waitText('Waiting for approval');
  ok(true, 'it is saved and waits for approval: nothing is sent yet');
  ok((await call('GET', `/admin/messaging/campaigns/${recId}`, { token: admin })).json.status === 'PENDING_APPROVAL', 'the server agrees: PENDING_APPROVAL');
  await clickButton('Approve and send');
  await sleep(400);
  await clickButton('Approve and send', { within: '[role=dialog]' });
  await waitText('Sent', 30000);
  const rec = (await call('GET', `/admin/messaging/campaigns/${recId}`, { token: admin })).json;
  ok(rec.status === 'SENT' && rec.stats.sent === 1, `approved and sent to exactly one tractor (basis: ${rec.basis})`, JSON.stringify(rec.stats));
  await dshot('recommendation-sent');
  noProblems('recommendation');

  step('3. A custom message to that customer, sent now (dashboard)');
  await go('/messaging/campaigns/new?kind=CUSTOM');
  await waitText('Write a message');
  await fillField('Find a customer', CUSTOMER.name.split(' ')[0]);
  await sleep(1500);
  await waitText(CUSTOMER.phone);
  await page.evaluate((p) => [...document.querySelectorAll('li')].find((li) => li.innerText.includes(p))?.querySelector('button')?.click(), CUSTOMER.phone);
  await sleep(1500);
  await waitText('customer will receive it');
  await choose('Category', 'SERVICE_CAMP');
  await fillField('Title', MSG_TITLE);
  await fillField('Message', 'Bring your {tractor} to the village square on Sunday, 9 am to 4 pm. Free check-up by our mechanics.');
  await choose('Button', 'VIEW_DETAILS');
  await page.click(await control('This is promotional').catch(() => 'input[type=checkbox]'));
  await dshot('custom-editor');
  await clickButton('Send now');
  await page.waitForFunction(() => /\/messaging\/campaigns\/[0-9a-f-]{36}$/.test(location.pathname), { timeout: 20000 });
  msgId = page.url().split('/').pop();
  await waitText('Sent', 30000);
  const msg = (await call('GET', `/admin/messaging/campaigns/${msgId}`, { token: admin })).json;
  ok(msg.status === 'SENT' && msg.stats.sent === 1, 'the custom message is sent to the one customer', JSON.stringify(msg.stats));
  noProblems('custom message');

  step('4. The customer sees them on Home and in the inbox (Android)');
  a.stop(CUSTOMER.pkg);
  await sleep(800);
  a.launch(CUSTOMER.pkg);
  await a.waitFor('What does your tractor need today?', 60000);
  await a.scrollToText('For your tractor');
  await a.scrollToText(REC_TITLE.slice(0, 30));
  ok(true, 'Home shows the new advice under "For your tractor"');
  a.shot('msg-01-home');
  a.stop(CUSTOMER.pkg);
  await sleep(800);
  a.launch(CUSTOMER.pkg);
  await a.waitFor('What does your tractor need today?', 60000);
  // The bell: Android reads it out as its unread count, so find the number at the top right of Home.
  let bell;
  for (let i = 0; i < 30 && !bell; i++) {
    bell = (await a.dump()).filter((n) => /^\d+$/.test(n.label) && n.bounds.t < 400).sort((p, q) => q.bounds.l - p.bounds.l)[0];
    if (!bell) await sleep(700); // the count shows once the app has fetched the inbox
  }
  if (!bell) throw new Error('No bell with an unread count at the top of Home.');
  ok(Number(bell.label) >= 2, `the bell counts ${bell.label} unread`);
  a.tap(bell.cx, bell.cy);
  await sleep(900);
  await a.waitFor('Maintenance', 20000);
  await a.waitFor(MSG_TITLE.slice(0, 25), 20000);
  ok(true, 'the inbox opens, with its category tabs');
  await a.waitFor(REC_TITLE.slice(0, 30), 20000);
  const inbox = (await a.texts()).join(' | ');
  ok(/From supplied data|Verified for your tractor|From our service team/.test(inbox), 'the recommendation says where its advice comes from', inbox.slice(0, 600));
  ok(inbox.includes('Important'), 'and that it is important (high priority)');
  a.shot('msg-02-inbox');
  const delivered = (await call('GET', `/admin/messaging/campaigns/${recId}`, { token: admin })).json.stats;
  ok(delivered.delivered === 1, 'the dashboard counts the recommendation as delivered once the app has shown it', JSON.stringify(delivered));

  step('5. Read the message, press "Book service" and send the booking (Android)');
  await a.waitFor(MSG_TITLE.slice(0, 25), 20000);
  await a.click('View details'); // the top one: the newest message, ours
  await a.waitFor('village square', 15000);
  a.shot('msg-03-detail');
  a.back();
  await sleep(800);
  await a.scrollToText('Book service');
  await a.click('Book service');
  await a.waitFor('1. Which tractor?', 20000);
  await a.waitFor(REG, 15000);
  ok(true, 'Book service opens the booking form with the tractor');
  await a.scrollToText(SLOT);
  await a.click(SLOT);
  await a.scrollToText('Address or landmark');
  await a.typeInto('Address or landmark', 'Near the water tank, Demo village, Jaipur');
  await a.hideKeyboard();
  await a.scrollToText('Use my current location');
  await a.click('Use my current location');
  await a.waitFor('Current location saved', 20000);
  a.shot('msg-04-booking-form');
  await a.scrollToText('Send request');
  await a.click('Send request');
  await a.waitFor('we are choosing a mechanic', 30000);
  ok(true, 'the servicing request is sent');
  a.shot('msg-05-booked');

  step('6. The dashboard shows what happened (dashboard)');
  const after = (await call('GET', `/admin/messaging/campaigns/${recId}`, { token: admin })).json.stats;
  ok(after.read === 1 && after.clicked === 1, 'the recommendation is read and its button was pressed', JSON.stringify(after));
  ok(after.booked === 1, 'and a booking followed the press ("booked after")', JSON.stringify(after));
  const readMsg = (await call('GET', `/admin/messaging/campaigns/${msgId}`, { token: admin })).json.stats;
  ok(readMsg.read === 1 && readMsg.clicked === 1, 'the custom message is read and its View details was pressed', JSON.stringify(readMsg));
  await go(`/messaging/campaigns/${recId}`);
  await waitText('Who received it');
  await waitText('Booked after');
  const detail = await text();
  ok(detail.includes(CUSTOMER.name) && /Book service/.test(detail), 'the deliveries table shows the customer and that they pressed Book service');
  await dshot('recommendation-results');
  noProblems('results');

  console.log(`\nAll ${checks} checks passed. Recommendation ${recId}, message ${msgId}.`);
} finally {
  await browser.close();
}
