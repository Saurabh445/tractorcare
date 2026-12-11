#!/usr/bin/env node
/**
 * A repair with no agreed price, end to end through the real apps: inspection, findings, an estimate the customer
 * DECLINES, a revised estimate they approve, completion, payment, and the invoice.
 *
 *   node scripts/e2e/estimate-flow.mjs
 *
 * Needs the backend (:3001), the customer web build on :5001, the mechanic web build on :5002, AUTH_MODE=dev and the demo
 * data. Development database only. The customer asks for the repair IN THE APP (so no sign-in code is needed once the browser
 * profile is signed in), the request text says it is a test, and the admin assign demo mechanic +919000000102, and then everything else is done by tapping
 * through the two apps. After each step it asks the admin API what the 14-stage tracker says, so the screens and the
 * server's own account of the booking are checked against each other.
 *
 * Environment: ESTIMATE_CUSTOMER_PHONE (default +919000000003) and ESTIMATE_CUSTOMER_NAME (default Harpreet),
 * JOURNEY_MECHANIC_PHONE (default +919000000101), ESTIMATE_SLOT (default Morning: the app books for tomorrow and a finished job
 * keeps its slot, so pick another slot on a re-run).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { openApp } from './flutter-driver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const CODE = env.DEV_OTP_CODE ?? '123456';
// A demo customer, not the system-check one: sign-in codes are limited to 5 per phone per hour (a protection that stays on),
// and system-check.mjs and earlier runs of this script draw on that account's allowance.
const CUSTOMER_PHONE = process.env.ESTIMATE_CUSTOMER_PHONE ?? '+919000000003';
const MECHANIC_PHONE = process.env.JOURNEY_MECHANIC_PHONE ?? '+919000000101'; // Suresh Meena (demo): free on the mornings the other demo mechanics have old bookings
const CUSTOMER_NAME = process.env.ESTIMATE_CUSTOMER_NAME ?? 'Harpreet'; // the demo customer's first name, to find the request in the admin queue
const SLOT = process.env.ESTIMATE_SLOT ?? 'Morning'; // the app books for tomorrow; a finished job keeps its slot, so use another slot on a re-run
const NOTE = 'Estimate flow check (test): clutch slips under load';

// A real, decodable PNG for the photo steps (a solid green 96x96 square, built here so no binary file is kept in the repo).
// The server checks the picture's actual bytes, never the file name or type it is told, and the apps must be able to show it.
function solidPng(width, height, [r, g, b]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB, deflate, no filter, no interlace
  const row = Buffer.alloc(1 + width * 3); // filter byte 0, then the pixels
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
const PNG = resolve(tmpdir(), 'tractorcare-e2e-photo.png');
writeFileSync(PNG, solidPng(96, 96, [31, 107, 58]));

/** Taps an "add photo" button, chooses "Choose from gallery", and hands the browser's file chooser the test picture. */
async function pickImage(app, trigger) {
  await app.scrollToText(trigger);
  await app.click(trigger);
  await app.waitFor('Choose from gallery');
  const [chooser] = await Promise.all([app.page.waitForFileChooser({ timeout: 15000 }), app.click('Choose from gallery')]);
  await chooser.accept([PNG]);
  await app.sleep(1800);
}

const step = (s) => console.log(`\n== ${s}`);
const ok = (cond, msg) => {
  if (!cond) throw new Error(`FAILED: ${msg}`);
  console.log(`  ✓ ${msg}`);
};
async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
async function signIn(app, phone) {
  await app.sleep(1500);
  if (!(await app.has('Send code'))) return console.log('  (already signed in)');
  await app.typeInto(0, phone.replace('+91', ''));
  await app.click('Send code');
  await app.waitFor('Enter the 6-digit code');
  await app.typeInto(0, CODE);
}

const admin = (await call('POST', '/auth/admin/login', { body: { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD } })).json.tokens.accessToken;

let booking = null;
const customer = await openApp('http://localhost:5001', { profile: `customer-${CUSTOMER_PHONE.slice(-4)}` });
const mechanic = await openApp('http://localhost:5002', { profile: `mechanic-${MECHANIC_PHONE.slice(-3)}` });

const adminView = async () => (await call('GET', `/admin/bookings/${booking.id}`, { token: admin })).json;
const stageStates = (b) => Object.fromEntries(b.tracker.stages.map((s) => [s.key, s.state]));
const waitForStatus = async (status, ms = 30000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const b = await adminView();
    if (b.status === status) return b;
    await customer.sleep(700);
  }
  throw new Error(`The booking never reached ${status}; it is ${(await adminView()).status}`);
};

/** Fills the estimate builder: lines of [description, quantity, price], the first line already on the page. */
async function fillEstimate(app, lines) {
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) {
      await app.click('Add another line');
      await app.sleep(400);
    }
    const [description, qty, price] = lines[i];
    await app.typeInto(i * 3, description);
    await app.typeInto(i * 3 + 1, qty);
    await app.typeInto(i * 3 + 2, price);
  }
}

try {
  step('The customer asks for a repair in the app (no service picked, so no price) and the admin assigns a mechanic');
  await signIn(customer, CUSTOMER_PHONE);
  await customer.waitFor('What does your tractor need today?');
  await customer.click('Repair');
  await customer.waitFor('1. Which tractor?');
  // Fill the whole form in a viewport tall enough to show all of it. Flutter's browser build unloads a text box that scrolls far
  // out of view, and in the accessibility mode this driver needs, an unloaded box comes back empty. (A real Flutter test confirms
  // the app itself keeps the text; see "what the customer typed is still there" in customer_app_test.dart.)
  await customer.page.setViewport({ width: 390, height: 3400, deviceScaleFactor: 1, isMobile: false });
  await customer.sleep(1500);
  await customer.typeInto(0, NOTE); // the topmost text field on screen is the notes box
  await pickImage(customer, 'Add a photo of the problem'); // chosen in the request form itself (the tractor has its own "Add a photo")
  await customer.waitFor('Remove this photo');
  ok(true, 'a photo of the problem was chosen in the request form and is shown with a way to remove it');
  await customer.click(SLOT);
  await customer.typeIntoLast('Estimate flow check (test), near the water tank');
  await customer.click('Use my current location');
  await customer.waitFor('Current location saved');
  await customer.shot('e00-customer-repair-request');
  await customer.click('Send request');
  await customer.waitFor('we are choosing a mechanic');
  ok(true, 'request sent from the customer app');
  await customer.page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: false });
  await customer.sleep(1200);
  const queue = (await call('GET', '/admin/bookings?needsMechanic=true&limit=50', { token: admin })).json;
  const found = queue.items.filter((x) => x.customerName.startsWith(CUSTOMER_NAME) && x.status === 'REQUESTED');
  ok(found.length === 1, `exactly one new request from ${CUSTOMER_NAME} is waiting in the admin queue (${found.map((x) => x.bookingNo).join(', ') || 'none'})`);
  booking = found[0];
  let b = await adminView();
  ok(b.quote === null && b.estimates.length === 0 && b.customerNotes === NOTE, 'it has no price and no estimate yet, and carries the customer own words');
  ok(b.tracker.stages.length === 14 && b.tracker.currentKey === 'review', 'the tracker has 14 stages and says "Under admin review"');
  ok(b.photos.length === 1 && b.photos[0].purpose === 'REQUEST' && b.photos[0].by === 'CUSTOMER', "the request carries the customer's photo, uploaded by the app right after the request was created");
  const first = await fetch(`${API}${b.photos[0].url}`, { headers: { authorization: `Bearer ${admin}` } });
  ok(first.status === 200 && /^image\/(png|jpeg)$/.test(first.headers.get('content-type') ?? '') && (await first.arrayBuffer()).byteLength > 20, 'the admin can open that photo, and it is a real image');
  const mechs = (await call('GET', `/admin/mechanics?search=${MECHANIC_PHONE.slice(-6)}`, { token: admin })).json.items;
  const mech = mechs.find((m) => (m.phone ?? '').endsWith(MECHANIC_PHONE.slice(-10)));
  ok(mech?.approvalStatus === 'APPROVED', `${mech?.fullName} is an approved mechanic`);

  await signIn(mechanic, MECHANIC_PHONE);
  await mechanic.waitFor('You are on duty');
  if (await mechanic.has('Clear all')) await mechanic.click('Clear all');
  else if (await mechanic.has('Got it')) await mechanic.click('Got it');
  await mechanic.sleep(1200);
  ok((await call('POST', `/admin/bookings/${booking.id}/assign`, { token: admin, body: { mechanicId: mech.id } })).status === 200, 'admin assigned the mechanic');
  ok(stageStates(await adminView()).assigned === 'done', 'the tracker shows "Mechanic assigned" as done');

  step('Mechanic travels and arrives, then can only inspect (nothing is agreed, so there is nothing to start)');
  await mechanic.waitFor('New job assigned', 25000);
  await mechanic.click('Open job');
  await mechanic.waitFor("I'm on my way");
  await mechanic.click("I'm on my way");
  await mechanic.waitFor("I've arrived");
  await mechanic.click("I've arrived");
  await mechanic.waitFor('Start inspection');
  ok(!(await mechanic.has('Start work')), 'there is no "Start work" button on a job with no agreed price');
  ok(await mechanic.has('no agreed price yet'), 'the app explains why');
  await mechanic.shot('e01-mechanic-arrived');
  await mechanic.click('Start inspection');
  await mechanic.waitFor('Record what I found');
  b = await waitForStatus('INSPECTING');
  ok(b.tracker.currentKey === 'estimate' && stageStates(b).inspection === 'done', 'server: INSPECTING, tracker says inspection done and the estimate is next');

  step("Mechanic sees the customer's photo, adds an inspection photo, and the server records both");
  await mechanic.scrollToText("Customer's photos of the problem");
  ok(true, "the mechanic's job page shows the customer's photos of the problem");
  ok(!(await mechanic.has('Add an "after" photo')), 'no "after" button yet: the server only offers the kinds this stage allows');
  await pickImage(mechanic, 'Add an inspection photo');
  b = await adminView();
  ok(b.photos.map((p) => `${p.purpose}/${p.by}`).join(',') === 'REQUEST/CUSTOMER,INSPECTION/MECHANIC', 'server: REQUEST/CUSTOMER and INSPECTION/MECHANIC');
  await mechanic.scrollDown(-20000);

  step('Mechanic records what they found');
  await mechanic.click('Record what I found');
  await mechanic.waitFor('What did you find?');
  await mechanic.typeInto(0, 'Clutch plate worn through. Pressure plate is fine.');
  await mechanic.typeInto(1, 'Clutch plate');
  await mechanic.typeInto(2, 'Worn to the rivets');
  await mechanic.shot('e02-findings-dialog');
  await mechanic.click('Save findings');
  await mechanic.waitFor('Edit what I found'); // the button at the top changes once findings exist (the findings card itself is further down, off screen)
  b = await adminView();
  ok(b.job.inspectionSummary?.startsWith('Clutch plate worn through') && b.job.faultyComponents[0]?.component === 'Clutch plate', 'the admin API holds the summary and the faulty part');

  step('Mechanic writes the first estimate: 2 hours of labour at 300 and a clutch plate at 1850');
  await mechanic.click('Send estimate to customer');
  await mechanic.waitFor('Estimate for the customer');
  await mechanic.click('Send to customer'); // empty: refused on the phone
  await mechanic.waitFor('Line 1: say what it is for.');
  ok(true, 'an empty estimate is refused in the app with the line named');
  await fillEstimate(mechanic, [['Clutch overhaul', '2', '300'], ['Clutch plate', '1', '1850']]);
  ok(await mechanic.has('₹2,450.00'), 'the preview total is ₹2,450.00');
  await mechanic.shot('e03-estimate-builder');
  await mechanic.scrollDown(800);
  await mechanic.click('Send to customer');
  await mechanic.waitFor('Send this to the customer?');
  await mechanic.click('Send estimate');
  await mechanic.waitFor('Waiting for the customer to answer your estimate');
  b = await waitForStatus('AWAITING_APPROVAL');
  ok(b.estimates.length === 1 && b.estimates[0].status === 'SENT' && b.estimates[0].grandTotal === '2450.00', 'server: estimate #1 is SENT for 2450.00 and the booking waits for the customer');
  ok(b.tracker.currentKey === 'approval' && stageStates(b).estimate === 'done', 'tracker: "Customer approval pending" is the current stage');

  step('Customer reads the estimate and DECLINES it with a reason');
  await customer.waitFor(booking.bookingNo); // sending a request opens that booking, so the customer is already on its page
  await customer.waitFor('Your mechanic sent an estimate', 25000);
  ok(await customer.has('₹2,450.00'), 'the customer sees the total ₹2,450.00');
  ok(await customer.has('Clutch overhaul') && (await customer.has('Clutch plate')), 'and both lines');
  await customer.shot('e04-customer-estimate');
  await customer.scrollDown(700);
  ok(await customer.has('What the mechanic found'), 'the customer can read what the mechanic found');
  await customer.scrollDown(-1500);
  await customer.click('Decline');
  await customer.waitFor('Decline this estimate?');
  await customer.typeInto(0, 'Too expensive, please quote a cheaper plate');
  await customer.shot('e05-customer-decline-dialog');
  await customer.click('Decline');
  await customer.waitFor('Declined. The mechanic has been told.');
  b = await waitForStatus('INSPECTING');
  ok(b.estimates[0].status === 'REJECTED' && b.estimates[0].decisionNote?.startsWith('Too expensive'), 'server: estimate #1 is REJECTED with the customer\'s reason');
  ok(b.job.startedAt === null && b.tracker.currentKey === 'estimate', 'no work started; the tracker says the mechanic owes a new estimate');

  step('Mechanic sees the refusal and sends a cheaper, revised estimate');
  await mechanic.sleep(7000);
  await mechanic.waitFor('Send estimate to customer', 20000);
  await mechanic.click('Send estimate to customer');
  await mechanic.waitFor('Estimate for the customer');
  await fillEstimate(mechanic, [['Clutch overhaul', '2', '300'], ['Clutch plate, economy', '1', '1200']]);
  ok(await mechanic.has('₹1,800.00'), 'the preview total is ₹1,800.00');
  await mechanic.scrollDown(800);
  await mechanic.click('Send to customer');
  await mechanic.waitFor('Send this to the customer?');
  await mechanic.click('Send estimate');
  await mechanic.waitFor('Waiting for the customer to answer your estimate');
  b = await waitForStatus('AWAITING_APPROVAL');
  ok(b.estimates.map((e) => `${e.revisionNo}:${e.status}`).join(' ') === '1:SUPERSEDED 2:SENT', 'server: version 1 is replaced, version 2 is waiting');

  step('Customer approves version 2');
  await customer.sleep(7000);
  await customer.waitFor('Your mechanic sent an estimate', 25000);
  ok(await customer.has('₹1,800.00'), 'the customer sees ₹1,800.00');
  await customer.shot('e06-customer-estimate-v2');
  await customer.click('Approve');
  await customer.waitFor('Approve this estimate?');
  await customer.click('Approve');
  await customer.waitFor('Approved. The mechanic can start.');
  b = await waitForStatus('IN_PROGRESS');
  ok(b.estimates[1].status === 'APPROVED' && b.quote?.grandTotal === '1800.00', 'server: version 2 is APPROVED and is now the agreed price (1800.00)');
  ok(b.tracker.currentKey === 'in_progress' && stageStates(b).approval === 'done', 'tracker: "Repair or service in progress" is current');

  step('Mechanic finishes, the customer gives the code, the mechanic closes the job');
  await mechanic.sleep(7000);
  await mechanic.waitFor('Work is finished', 20000);
  await pickImage(mechanic, 'Add an "after" photo');
  b = await adminView();
  ok(b.photos.at(-1)?.purpose === 'AFTER' && b.photos.length === 3, 'server: the "after" photo is recorded (3 pictures on the booking)');
  await mechanic.scrollDown(-20000);
  await mechanic.click('Work is finished');
  await mechanic.waitFor('Finish work');
  await mechanic.typeInto(0, 'Replaced the clutch plate (economy), adjusted the pedal free play');
  await mechanic.click('Finish work');
  await mechanic.waitFor('Enter customer code');
  await customer.sleep(7000);
  await customer.waitFor('The work is finished', 25000);
  const code = (await customer.texts()).join('\n').match(/(?:^|\n)(\d{6})(?:\n|$)/)?.[1];
  ok(Boolean(code), `the customer sees a 6-digit code (${code})`);
  await mechanic.click('Enter customer code');
  await mechanic.waitFor('Customer code');
  await mechanic.typeInto(0, code);
  await mechanic.click('Complete job');
  await mechanic.waitFor('Completed');
  b = await waitForStatus('COMPLETED');
  ok(b.invoice?.grandTotal === '1800.00', `server: the invoice is ${b.invoice?.grandTotal}: exactly what the customer approved`);
  ok(b.invoice.lines.map((l) => l.description).join('|') === 'Clutch overhaul|Clutch plate, economy', 'and it lists the revised lines, not the declined ones');
  ok(b.tracker.currentKey === 'payment_pending', 'tracker: "Payment pending"');

  step('Customer pays (test mode)');
  await customer.sleep(7000);
  await customer.waitFor('Pay for this job', 25000);
  await customer.scrollDown(900);
  await customer.click('online');
  await customer.waitFor('Paid');
  await customer.shot('e07-customer-paid');
  b = await adminView();
  ok(b.tracker.currentKey === null && Object.values(stageStates(b)).filter((s) => s === 'done').length === 13, 'tracker: all 13 stages this job needed are done');
  ok(stageStates(b).confirmed === 'skipped', '"Mechanic confirmed" is shown as not needed, since the mechanic never confirmed separately');

  await customer.scrollToText('After the work');
  ok(true, "the customer's own booking page shows the mechanic's \"After the work\" photo");
  await customer.shot('e08-customer-photos');

  const noise = (p) => p.filter((x) => x !== '401 GET /api/v1/auth/me');
  ok(noise(customer.problems).length === 0 && noise(mechanic.problems).length === 0, 'no browser errors and no failed API calls');
  console.log(`\nEstimate flow passed (${booking.bookingNo}).`);
} catch (e) {
  console.error(`\n${e.message}`);
  console.error('problems (customer):', customer.problems, '(mechanic):', mechanic.problems);
  if (booking) console.error(`the booking is ${booking.bookingNo}; it was left as it is for inspection`);
  await customer.shot('fail-customer').catch(() => {});
  await mechanic.shot('fail-mechanic').catch(() => {});
  process.exitCode = 1;
} finally {
  await customer.close();
  await mechanic.close();
}
