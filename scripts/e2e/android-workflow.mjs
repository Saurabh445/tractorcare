#!/usr/bin/env node
/**
 * The whole booking workflow across the three REAL applications, as a person would do it:
 *
 *   Customer app (Android emulator)  >  backend + database  >  Admin dashboard (real browser)  >  Mechanic app (Android emulator)
 *
 *    1. the customer signs in                          8. the mechanic reads the customer and the tractor
 *    2. registers a tractor                             9. the mechanic inspects and sends an estimate
 *    3. submits a service (repair) request             10. the customer approves the estimate
 *    4. the admin sees the request                     11. the mechanic updates the progress
 *    5. the admin assigns the approved mechanic        12. the customer tracks the booking
 *    6. the mechanic receives the assignment           13. the mechanic completes the job with the customer's code
 *    7. the mechanic accepts it (confirms the visit)   14. the admin sees the completed booking
 *
 *   node scripts/e2e/android-workflow.mjs [--from N]
 *
 * Both apps use the demo accounts (node scripts/demo-accounts.mjs) and are already signed in (node scripts/e2e/android-login-check.mjs
 * signs them in; the sessions are kept, so this script asks for no sign-in code). After every step the script asks the server's own
 * 14-stage tracker where the booking is, so what the screens say is checked against what the server says.
 *
 * Needs: the backend :3001, the dashboard :3000, the emulator with both apps installed (and signed in), AUTH_MODE=dev.
 * Development database only. It leaves ONE completed test booking and one test tractor ("RJ14AD....") behind.
 * Re-runs: a finished job keeps its day/slot for the mechanic, so use ANDROID_SLOT (Morning, Midday, Afternoon, Evening) to pick another.
 * `--from N` resumes at step N using storage/e2e/android-workflow-state.json (a half-finished run keeps its booking).
 * Screenshots: storage/e2e/android/wf-*.png
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import puppeteer from 'puppeteer-core';
import { openAndroid, SHOTS } from './android-driver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const DASH = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3000';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const STATE_FILE = resolve(root, 'storage', 'e2e', 'android-workflow-state.json');
const DEMO_ADMIN = { email: 'admin@tractorcare.demo', password: 'Admin@12345' };
const CUSTOMER = { pkg: 'app.tractorcare.customer_app', phone: '9876543211', name: 'Demo Customer' };
const MECHANIC = { pkg: 'app.tractorcare.mechanic_app', phone: '9876543210', name: 'Demo Mechanic' };
const SLOT = process.env.ANDROID_SLOT ?? 'Morning';
const from = Number(process.argv[process.argv.indexOf('--from') + 1]) || 1;

mkdirSync(dirname(STATE_FILE), { recursive: true });
const state = existsSync(STATE_FILE) && from > 1 ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

const a = openAndroid();
const sleep = a.sleep;
let checks = 0;
const ok = (cond, msg, detail) => {
  checks++;
  if (!cond) throw new Error(`FAILED: ${msg}${detail === undefined ? '' : `\n   got: ${String(detail).slice(0, 700)}`}`);
  console.log(`  ✓ ${msg}`);
};
const step = (n, s) => console.log(`\n== ${n}. ${s}`);
const shot = (name) => a.shot(`wf-${name}`);

// --------------------------------------------------------------------------------------------------- the server's own account of things
async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const login = await call('POST', '/auth/admin/login', { body: DEMO_ADMIN });
if (login.status !== 200) throw new Error(`The demo admin cannot sign in (${login.status}). Run: node scripts/demo-accounts.mjs`);
const admin = login.json.tokens.accessToken;
const booking = async () => (await call('GET', `/admin/bookings/${state.bookingId}`, { token: admin })).json;
const stages = (b) => Object.fromEntries(b.tracker.stages.map((s) => [s.key, s.state]));
async function waitForStatus(status, ms = 40000) {
  const end = Date.now() + ms;
  let b;
  while (Date.now() < end) {
    b = await booking();
    if (b.status === status) return b;
    await sleep(1000);
  }
  throw new Error(`The booking never reached ${status}; the server says ${b?.status}`);
}

// --------------------------------------------------------------------------------------------------- getting around the apps
/** Starts an app from its home screen. Both apps keep their sign-in, so this never asks for a code. */
async function open(app, home) {
  a.stop(app.pkg);
  await sleep(800);
  a.launch(app.pkg);
  await a.waitFor(home, 60000);
  await sleep(600);
}
const openCustomer = () => open(CUSTOMER, 'What does your tractor need today?');
const openMechanic = () => open(MECHANIC, 'You are on duty');

/** Scrolls so `text` is on screen, then taps it. */
async function tapAt(text, opts) {
  await a.scrollToText(text);
  await a.click(text, opts);
}
/** Types into a labelled box, then puts the keyboard away so the next tap lands where it was meant to. */
async function fill(label, value) {
  await a.scrollToText(label);
  await a.typeInto(label, value);
  await a.hideKeyboard();
}
async function customerOpensTheBooking() {
  await openCustomer();
  await a.click('Bookings');
  await a.waitFor(state.bookingNo, 20000);
  await a.click(state.bookingNo);
  await a.waitFor('Progress', 20000);
}
async function mechanicOpensTheJob() {
  await openMechanic();
  await a.waitFor(state.bookingNo, 40000); // the job list refreshes by itself, within seconds
  await a.click(state.bookingNo);
  await a.waitFor('Tractor', 20000);
}
/** The customer page refreshes every few seconds: wait for the words to appear without leaving the page. */
const waitOnScreen = (text, ms = 45000) => a.waitFor(text, ms);

// --------------------------------------------------------------------------------------------------- the dashboard, in a real browser
let browser;
let page;
async function dashboard() {
  if (page) return page;
  browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], defaultViewport: { width: 1360, height: 1000 } });
  page = await (await browser.createBrowserContext()).newPage();
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(String(e)));
  page.on('response', (r) => r.status() >= 400 && r.url().includes('/api/') && !r.url().includes('/auth/me') && page.problems.push(`${r.status()} ${r.url()}`));
  await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
  await page.type('input[autocomplete="username"]', DEMO_ADMIN.email);
  await page.type('input[type="password"]', DEMO_ADMIN.password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0', timeout: 30000 }), page.click('button[type="submit"]')]);
  return page;
}
const pageText = () => page.evaluate(() => document.body.innerText);
async function clickText(selector, text) {
  const el = (await page.evaluateHandle((sel, t) => [...document.querySelectorAll(sel)].find((e) => (e.textContent ?? '').includes(t)) ?? null, selector, text)).asElement();
  if (!el) throw new Error(`Dashboard: nothing like ${selector} contains "${text}". Page: ${(await pageText()).replace(/\s+/g, ' ').slice(0, 300)}`);
  await el.click();
}
async function waitForPageText(re, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (re.test(await pageText())) return;
    await sleep(500);
  }
  throw new Error(`Dashboard: never saw ${re}. Page: ${(await pageText()).replace(/\s+/g, ' ').slice(0, 400)}`);
}

// --------------------------------------------------------------------------------------------------- the steps
const NOTE_STAMP = new Date().toISOString().slice(11, 19).replace(/:/g, '');
const steps = [
  [1, 'The customer signs in (Android)', async () => {
    await openCustomer();
    ok(true, 'the customer app opens straight on its home screen: the demo customer is signed in (no code asked)');
    const found = (await call('GET', `/admin/customers?search=${CUSTOMER.phone}`, { token: admin })).json;
    ok((found.items ?? []).some((c) => (c.phone ?? '').endsWith(CUSTOMER.phone)), 'the server knows this customer: the account is in the one shared database');
    shot('01-customer-home');
  }],

  [2, 'The customer registers a tractor (Android)', async () => {
    state.reg = `RJ14AD${String(Date.now()).slice(-4)}`;
    save();
    await openCustomer(); // always from the home screen, whatever an earlier step left open
    await a.click('My tractors');
    await a.waitFor('Add tractor');
    await a.click('Add tractor');
    await a.waitFor('1. Brand');
    await a.click('Mahindra');
    await a.waitFor('2. Series');
    await a.click('XP Plus / SP Plus');
    await a.scrollToText('575 DI XP Plus');
    await a.click('575 DI XP Plus');
    await a.waitFor('2WD or 4WD?');
    await a.click('4WD');
    await fill('Year you bought it', '2023');
    await fill('Year made', '2022');
    await fill('Engine hours', '1250');
    await fill('Registration number', state.reg);
    shot('02-tractor-form');
    await a.scrollToText('Use my current location as its place');
    await a.click('Use my current location as its place');
    if (await a.has('Location Accuracy')) await a.click('Turn on'); // the emulator asks once for device location
    await a.waitFor('Location saved', 20000);
    await a.scrollToText('Save tractor');
    await a.click('Save tractor');
    await a.waitFor('Mahindra 575 DI XP Plus', 30000);
    await a.waitFor('Overview', 20000);
    ok(true, `the tractor is saved and its profile opens: Mahindra 575 DI XP Plus (${state.reg})`);
    shot('02-tractor-profile');
  }],

  [3, 'The customer submits a repair request (Android)', async () => {
    state.note = `Android workflow check (test ${NOTE_STAMP}): clutch slips under load`;
    save();
    await openCustomer();
    await a.click('Repair');
    await a.waitFor('1. Which tractor?');
    await a.waitFor(state.reg, 15000);
    await a.click(state.reg); // choose the tractor just registered
    await fill('What is wrong with the tractor?', state.note);
    await tapAt(SLOT);
    await fill('Address or landmark', 'Near the water tank, Demo village, Jaipur');
    await tapAt('Use my current location');
    await a.waitFor('Current location saved', 20000);
    shot('03-request-form');
    await tapAt('Send request');
    await a.waitFor('we are choosing a mechanic', 30000);
    ok(true, 'the request is sent and the customer is told that the team is choosing a mechanic');
    shot('03-request-sent');
    const queue = (await call('GET', '/admin/bookings?needsMechanic=true&limit=50', { token: admin })).json;
    const mine = queue.items.filter((b) => b.customerName.startsWith(CUSTOMER.name) && b.status === 'REQUESTED');
    const full = await Promise.all(mine.map((b) => call('GET', `/admin/bookings/${b.id}`, { token: admin }).then((r) => r.json)));
    const hit = full.find((b) => b.customerNotes === state.note);
    ok(Boolean(hit), `the server has the request: ${hit?.bookingNo}, with the customer's own words`);
    state.bookingId = hit.id;
    state.bookingNo = hit.bookingNo;
    save();
    ok(hit.quote === null && hit.mechanic === null, 'no price and nobody assigned: nothing was dispatched automatically');
    ok(JSON.stringify(hit).includes(state.reg.replace(/\W/g, '')) || JSON.stringify(hit).includes('575 DI XP Plus'), 'the booking carries the tractor the customer registered');
  }],

  [4, 'The admin sees the request (dashboard)', async () => {
    await dashboard();
    await page.goto(`${DASH}/bookings`, { waitUntil: 'networkidle0' });
    await waitForPageText(new RegExp(state.bookingNo));
    ok(true, `${state.bookingNo} is in the admin's bookings list`);
    await clickText('tr', state.bookingNo);
    await page.waitForNetworkIdle({ idleTime: 600 });
    await waitForPageText(/New request/);
    const text = await pageText();
    ok(text.includes(CUSTOMER.name) && text.includes('575 DI XP Plus'), 'the booking page shows the customer and the tractor');
    ok(text.includes(state.note), "and the customer's own words");
    ok(/Assign mechanic/.test(text), 'and offers "Assign mechanic" (assignment is the admin\'s choice)');
    await page.screenshot({ path: resolve(SHOTS, 'wf-04-admin-request.png') });
  }],

  [5, 'The admin assigns the approved mechanic by hand (dashboard)', async () => {
    await dashboard();
    await page.goto(`${DASH}/bookings`, { waitUntil: 'networkidle0' });
    await clickText('tr', state.bookingNo);
    await waitForPageText(/Assign mechanic/);
    await clickText('button', 'Assign mechanic');
    await waitForPageText(/Assign a mechanic/);
    await waitForPageText(new RegExp(MECHANIC.name));
    ok(true, `${MECHANIC.name} is offered, as an approved mechanic`);
    await clickText('label', MECHANIC.name);
    await page.screenshot({ path: resolve(SHOTS, 'wf-05-admin-assign.png') });
    await clickText('button', `Assign ${MECHANIC.name}`);
    await waitForPageText(/Mechanic\s+Demo Mechanic/i);
    const b = await waitForStatus('ASSIGNED');
    ok(b.mechanic?.fullName?.startsWith(MECHANIC.name) && stages(b).assigned === 'done', 'server: ASSIGNED to the demo mechanic; the tracker shows "Mechanic assigned" as done');
    ok(b.assignments.some((x) => x.assignedByAdmin), 'and the assignment is recorded as chosen by an admin');
    state.mechanicId = b.mechanic.id;
    save();
  }],

  [6, 'The mechanic receives the assignment (Android)', async () => {
    await openMechanic();
    await a.waitFor(state.bookingNo, 40000);
    ok(true, `the job ${state.bookingNo} appears in the mechanic's Jobs list within seconds, with no action from the mechanic`);
    ok(await a.has('New job assigned'), 'and a "New job assigned" notice tells the mechanic');
    shot('06-mechanic-jobs');
    await a.click(await a.has('Open job') ? 'Open job' : state.bookingNo);
    await a.waitFor('I have spoken to the customer', 20000);
    shot('06-mechanic-job');
  }],

  [7, 'The mechanic accepts the job: confirms the visit with the customer (Android)', async () => {
    await a.waitFor('I have spoken to the customer', 20000);
    await a.click('I have spoken to the customer');
    await a.waitFor('Confirmed with the customer?');
    await a.typeInto(0, 'Arriving at 10, meet at the water tank');
    await a.hideKeyboard();
    await a.click('Yes, confirmed');
    await a.waitFor('You confirmed this visit', 20000);
    await a.waitFor("I'm on my way", 20000);
    ok(true, 'the mechanic confirmed the visit; the next step is "I\'m on my way"');
    const b = await booking();
    ok(Boolean(b.job?.visitConfirmedAt ?? b.job?.confirmedAt ?? JSON.stringify(b).includes('confirmed')), 'server: the visit is recorded as confirmed');
    shot('07-mechanic-confirmed');
  }],

  [8, 'The mechanic reads the customer and the tractor (Android)', async () => {
    await a.scrollDown(-3000);
    const seen = new Set();
    for (let i = 0; i < 6; i++) {
      for (const t of await a.texts()) seen.add(t);
      await a.scrollDown(900);
    }
    const all = [...seen].join('\n');
    ok(all.includes(CUSTOMER.name), "the job page shows the customer's name");
    ok(all.includes(state.note), 'and what the customer wrote');
    ok(all.includes('575 DI XP Plus') && /4WD/.test(all), 'and the tractor the customer registered: Mahindra 575 DI XP Plus, 4WD');
    ok(all.replace(/\W/g, '').includes(state.reg), `and its registration number ${state.reg}`);
    ok(/Open in maps/.test(all), 'and a way to open the place in maps');
    ok(/Tractor Intelligence/.test(all), 'and the Tractor Intelligence card, with no search needed');
    await a.scrollDown(-6000);
    shot('08-mechanic-details');
  }],

  [9, 'The mechanic inspects and sends an estimate (Android)', async () => {
    await a.click("I'm on my way");
    await a.waitFor("I've arrived");
    await a.click("I've arrived");
    await a.waitFor('Start inspection');
    ok(!(await a.has('Start work')), 'there is no "Start work": the job has no agreed price yet, and the app says so');
    await a.click('Start inspection');
    await a.waitFor('Record what I found');
    let b = await waitForStatus('INSPECTING');
    ok(b.tracker.currentKey === 'estimate', 'server: INSPECTING, and the estimate is the next stage');
    await a.click('Record what I found');
    await a.waitFor('What did you find?');
    const boxes = (await a.dump()).filter((n) => /EditText/.test(n.cls)).map((n) => n.hint);
    console.log(`     (findings boxes: ${boxes.join(' | ')})`);
    await a.typeInto(0, 'Clutch plate worn through. Pressure plate is fine.');
    await a.typeInto(1, 'Clutch plate');
    await a.typeInto(2, 'Worn to the rivets');
    await a.hideKeyboard();
    shot('09-findings');
    await a.click('Save findings');
    await a.waitFor('Edit what I found', 20000);
    await a.click('Send estimate to customer');
    await a.waitFor('Estimate for the customer');
    const est = (await a.dump()).filter((n) => /EditText/.test(n.cls)).map((n) => n.hint);
    console.log(`     (estimate boxes: ${est.join(' | ')})`);
    const lines = [['Clutch overhaul', '2', '300'], ['Clutch plate', '1', '1850']];
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) {
        await a.scrollToText('Add another line');
        await a.click('Add another line');
      }
      for (let k = 0; k < 3; k++) {
        await a.typeInto(i * 3 + k, lines[i][k]);
        await a.hideKeyboard();
      }
    }
    ok(await a.has('2,450.00'), 'the preview total is ₹2,450.00 (2 hours at 300, a plate at 1850)');
    shot('09-estimate');
    await tapAt('Send to customer');
    await a.waitFor('Send this to the customer?');
    await a.click('Send estimate');
    await a.waitFor('Waiting for the customer to answer your estimate', 25000);
    b = await waitForStatus('AWAITING_APPROVAL');
    ok(b.estimates.length === 1 && b.estimates[0].status === 'SENT' && b.estimates[0].grandTotal === '2450.00', 'server: estimate #1 is SENT for 2450.00 and the booking waits for the customer');
    ok(b.tracker.currentKey === 'approval', 'tracker: "Customer approval pending" is the current stage');
  }],

  [10, 'The customer approves the estimate (Android)', async () => {
    await customerOpensTheBooking();
    await waitOnScreen('Your mechanic sent an estimate');
    ok(await a.has('2,450.00'), 'the customer sees the estimate total ₹2,450.00');
    shot('10-customer-estimate');
    await tapAt('Approve');
    await a.waitFor('Approve this estimate?');
    await a.click('Approve', { nth: 0 });
    await a.waitFor('Approved. The mechanic can start.', 20000);
    const b = await waitForStatus('IN_PROGRESS');
    ok(b.estimates[0].status === 'APPROVED' && b.quote?.grandTotal === '2450.00', 'server: the estimate is APPROVED and is now the agreed price (2450.00)');
    ok(b.tracker.currentKey === 'in_progress', 'tracker: "Repair or service in progress" is current');
  }],

  [11, 'The mechanic updates the progress (Android)', async () => {
    await mechanicOpensTheJob();
    await tapAt('Post an update');
    await a.waitFor('Update for the customer');
    await a.typeInto(0, 'Old clutch plate removed, fitting the new one');
    await a.hideKeyboard();
    await a.click('Send update');
    await a.waitFor('Update sent.', 20000);
    ok(true, 'the mechanic posted "Old clutch plate removed, fitting the new one"');
    const b = await booking();
    ok(JSON.stringify(b).includes('Old clutch plate removed'), 'server: the update is on the booking');
    shot('11-mechanic-update');
  }],

  [12, 'The customer tracks the booking (Android)', async () => {
    await customerOpensTheBooking();
    await waitOnScreen('Updates from your mechanic');
    const seen = new Set();
    for (let i = 0; i < 6; i++) {
      for (const t of await a.texts()) seen.add(t);
      await a.scrollDown(800);
    }
    const all = [...seen].join('\n');
    ok(all.includes('Old clutch plate removed, fitting the new one'), "the customer reads the mechanic's update");
    ok(/in progress/i.test(all), 'and the tracker says the work is in progress');
    ok(all.includes('Demo Mechanic'), 'and sees who their mechanic is');
    await a.scrollDown(-6000);
    shot('12-customer-tracking');
    const b = await booking();
    ok(b.tracker.currentKey === 'in_progress', 'server: "in progress", the same as the screen');
  }],

  [13, 'The mechanic completes the job with the customer\'s code (Android)', async () => {
    await mechanicOpensTheJob();
    await tapAt('Work is finished');
    await a.waitFor('Finish work');
    await a.typeInto(0, 'Replaced the clutch plate and adjusted the pedal free play');
    await a.hideKeyboard();
    await a.click('Finish work');
    await a.waitFor('Enter customer code', 20000);
    ok(true, 'the work is marked finished; the mechanic now needs the customer\'s code');
    await customerOpensTheBooking();
    await waitOnScreen('The work is finished');
    const code = (await a.texts()).join('\n').match(/(?:^|\n)(\d{6})(?:\n|$)/)?.[1];
    ok(Boolean(code), `the customer's app shows a 6-digit code (${code})`);
    shot('13-customer-code');
    await mechanicOpensTheJob();
    await tapAt('Enter customer code');
    await a.waitFor('Customer code');
    await a.typeInto(0, code);
    await a.hideKeyboard();
    await a.click('Complete job');
    await a.waitFor('Completed', 25000);
    const b = await waitForStatus('COMPLETED');
    ok(b.invoice?.grandTotal === '2450.00', `server: COMPLETED, and the invoice is ${b.invoice?.grandTotal}, exactly what the customer approved`);
    shot('13-mechanic-completed');
  }],

  [14, 'The admin sees the completed booking (dashboard)', async () => {
    await dashboard();
    await page.goto(`${DASH}/bookings`, { waitUntil: 'networkidle0' });
    await waitForPageText(new RegExp(state.bookingNo));
    await clickText('tr', state.bookingNo);
    await waitForPageText(/Completed/);
    const text = await pageText();
    ok(/Completed/.test(text) && text.includes(state.bookingNo), `the booking page shows ${state.bookingNo} as Completed`);
    ok(/2,450\.00/.test(text), 'with the invoice total ₹2,450.00');
    ok(text.includes(CUSTOMER.name) && text.includes(MECHANIC.name), 'and both the customer and the mechanic');
    await page.screenshot({ path: resolve(SHOTS, 'wf-14-admin-completed.png') });
    ok(page.problems.length === 0, 'no browser errors and no failed API calls on the dashboard', page.problems.join(' | '));
  }],
];

try {
  a.clearLog();
  a.adb('emu', 'geo', 'fix', '75.8', '26.92');
  for (const [n, title, fn] of steps) {
    if (n < from) continue;
    step(n, title);
    await fn();
  }
  const problems = [...a.problems(CUSTOMER.pkg), ...a.problems(MECHANIC.pkg)].filter((l) => !/DEBUG|keyboard|Choreographer|skipped/i.test(l));
  ok(problems.length === 0, 'no crash or Dart error was logged by either app', problems.join(' | '));
  console.log(`\nWorkflow passed (${checks} checks): ${state.bookingNo}, from the customer's Android app to the mechanic's and back to the admin dashboard.`);
} catch (e) {
  console.error(`\n${e.message}`);
  if (state.bookingNo) console.error(`The booking is ${state.bookingNo}; resume with --from <step> or leave it. Nothing was cancelled.`);
  try {
    a.shot('wf-FAILED');
    if (page) await page.screenshot({ path: resolve(SHOTS, 'wf-FAILED-dashboard.png') });
  } catch {
    /* no screenshot */
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
}
