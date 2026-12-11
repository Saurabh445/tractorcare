#!/usr/bin/env node
/**
 * One real job, end to end, across the CUSTOMER app, the MECHANIC app and the API.
 *
 *   node scripts/e2e/journey.mjs
 *
 * Needs (all running): the backend on :3001, the customer web build on :5001 and the mechanic web build on :5002
 * (`npm run serve:customer`, `npm run serve:mechanic`), and the demo data (`npm run db:seed:demo`). Development database
 * only: it creates a booking and takes it all the way to a paid invoice.
 *
 * Assignment is MANUAL (setting dispatch.mode = manual, the default): the admin picks the mechanic. This script does that
 * through the same API calls the dashboard's "Assign mechanic" dialog makes.
 *
 * Steps: the customer sends a servicing request for an engine oil change; the admin assigns the mechanic; the mechanic is
 * notified, reads the customer / tractor / location, confirms with the customer, then travels, arrives, starts and asks for
 * an extra part; the customer approves it; the mechanic finishes and types the customer's 6-digit code; the customer pays
 * (simulated); the mechanic sees the earnings entry; finally the admin API is asked whether the invoice equals the pinned
 * price plus the approved part.
 *
 * Environment:
 *   JOURNEY_SLOT             which time slot to book, default "Midday". A finished job keeps its time window occupied for that
 *                            mechanic, so the same (date, slot) can be used once per mechanic. Pick another slot or mechanic, or run it
 *                            on another day (the app books for tomorrow, so the slots free up daily).
 *   JOURNEY_MECHANIC_PHONE   demo mechanic who takes the job, default +919000000101
 *   JOURNEY_MECHANIC_NAME    the name the customer should then see, default "Suresh Meena"
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { openApp } from './flutter-driver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const SLOT = process.env.JOURNEY_SLOT ?? 'Midday';
const PART_PRICE = 450;
const CUSTOMER_PHONE = '+919000000001'; // Ramesh Yadav (demo)
const MECHANIC_PHONE = process.env.JOURNEY_MECHANIC_PHONE ?? '+919000000101'; // Suresh Meena (demo)
const MECHANIC_NAME = process.env.JOURNEY_MECHANIC_NAME ?? 'Suresh Meena';

const step = (s) => console.log(`\n== ${s}`);
const ok = (cond, msg) => {
  if (!cond) throw new Error(`FAILED: ${msg}`);
  console.log(`  ✓ ${msg}`);
};

async function signIn(app, phone) {
  await app.sleep(1500);
  if (!(await app.has('Send code'))) return console.log('  (already signed in)');
  await app.typeInto(0, phone.replace('+91', ''));
  await app.click('Send code');
  await app.waitFor('Enter the 6-digit code');
  await app.typeInto(0, env.DEV_OTP_CODE ?? '123456');
}

const customer = await openApp('http://localhost:5001', { profile: 'customer-ramesh' });
const mechanic = await openApp('http://localhost:5002', { profile: `mechanic-${MECHANIC_PHONE.slice(-3)}` });
try {
  step('Customer signs in and sends a servicing request');
  await signIn(customer, CUSTOMER_PHONE);
  await customer.waitFor('What does your tractor need today?');
  ok(await customer.has('Spare parts') && (await customer.has('Engine oil')), 'the first screen offers the five kinds of need');
  await customer.shot('j00-customer-home');
  await customer.click('Servicing');
  await customer.waitFor('1. Which tractor?');
  await customer.waitFor('Engine oil change');
  await customer.shot('j01a-customer-request-top');
  await customer.click('Engine oil change');
  await customer.scrollDown(700);
  await customer.waitFor('3. When should the mechanic come?'); // the notes box sits just above this heading
  await customer.typeInto(0, 'Journey test: oil level looks low');
  await customer.scrollDown(450); // focusing the notes box moves the list; bring the time chips fully on screen
  await customer.shot('j01b-after-note');
  await customer.click(SLOT);
  await customer.scrollDown(500);
  await customer.typeIntoLast('Near the water tank, Demo village, Jaipur');
  await customer.click('Use my current location');
  await customer.waitFor('Current location saved');
  await customer.scrollDown(600);
  await customer.waitFor('This price is locked');
  await customer.shot('j01-customer-book');
  const totalRe = /Total\s*₹([\d,]+\.\d{2})/;
  const priceText = (await customer.texts()).find((t) => totalRe.test(t));
  const servicePrice = Number(priceText.match(totalRe)[1].replace(/,/g, ''));
  ok(servicePrice > 0, `price preview shows the locked price ₹${servicePrice.toFixed(2)}`);
  await customer.scrollDown(800);
  await customer.click('Send request');
  await customer.waitFor('we are choosing a mechanic');
  await customer.shot('j02-customer-requested');
  ok(true, 'request sent, customer sees that the team is choosing a mechanic');

  step('Mechanic opens the app and clears notices left over from earlier runs');
  await signIn(mechanic, MECHANIC_PHONE);
  await mechanic.waitFor('You are on duty');
  if (await mechanic.has('Clear all')) await mechanic.click('Clear all');
  else if (await mechanic.has('Got it')) await mechanic.click('Got it');
  await mechanic.sleep(1500);
  ok(!(await mechanic.has('Open job')), 'no old "Open job" notice is left, so the next one is the new assignment');

  step('Admin sees it in the queue and assigns the mechanic');
  const login = await (
    await fetch(`${API}/auth/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD }) })
  ).json();
  const auth = { authorization: `Bearer ${login.tokens.accessToken}`, 'content-type': 'application/json' };
  const queue = await (await fetch(`${API}/admin/bookings?needsMechanic=true&limit=25`, { headers: auth })).json();
  const waiting = queue.items.find((b) => b.customerName.startsWith('Ramesh') && b.services.includes('Engine oil change') && b.status === 'REQUESTED');
  ok(Boolean(waiting), `the request ${waiting?.bookingNo} is waiting in the admin queue as "REQUESTED" (nobody was assigned automatically)`);
  const candidates = await (await fetch(`${API}/admin/bookings/${waiting.id}/assignable-mechanics`, { headers: auth })).json();
  const chosen = candidates.mechanics.find((c) => c.fullName.startsWith(MECHANIC_NAME));
  ok(Boolean(chosen) && !chosen.blocked, `${MECHANIC_NAME} is offered as assignable${chosen?.distanceKm != null ? ` (${chosen.distanceKm} km away)` : ''}`);
  const assigned = await fetch(`${API}/admin/bookings/${waiting.id}/assign`, { method: 'POST', headers: auth, body: JSON.stringify({ mechanicId: chosen.id }) });
  ok(assigned.status === 200, `admin assigned ${MECHANIC_NAME} (HTTP ${assigned.status})`);

  step('Mechanic is notified and reads everything about the job');
  await mechanic.waitFor('New job assigned', 25000);
  await mechanic.shot('j03-mechanic-notified');
  await mechanic.click('Open job');
  await mechanic.waitFor('I have spoken to the customer');
  await mechanic.shot('j03a-mechanic-job-top');
  ok(await mechanic.has('Ramesh'), 'mechanic sees the customer\'s name');
  ok(await mechanic.has('Journey test: oil level looks low'), 'mechanic sees what the customer wrote');
  await mechanic.scrollDown(500);
  ok(await mechanic.has('Open in maps'), 'mechanic can open the location in maps');
  await mechanic.shot('j03b-mechanic-job-middle');
  await mechanic.scrollDown(500);
  await mechanic.shot('j03c-mechanic-job-bottom');
  ok(await mechanic.has('Specification and parts') || (await mechanic.has('not in our catalogue')), 'mechanic gets the tractor specification (or is told there is none on file)');
  await mechanic.scrollDown(-1500);
  await mechanic.click('I have spoken to the customer');
  await mechanic.waitFor('Confirmed with the customer?');
  await mechanic.typeInto(0, 'Arriving at 10, meet at the water tank');
  await mechanic.click('Yes, confirmed');
  await mechanic.waitFor('You confirmed this visit');
  await mechanic.waitFor("I'm on my way");
  ok(true, 'mechanic confirmed the visit; first step is now "I\'m on my way"');

  step('Customer sees the mechanic assigned and confirmed');
  await customer.sleep(7000);
  await customer.waitFor('Your mechanic');
  await customer.shot('j04-customer-assigned');
  ok(await customer.has(MECHANIC_NAME), `customer sees ${MECHANIC_NAME} as their mechanic`);
  await customer.waitFor('confirmed the visit', 20000); // the customer screen refreshes every 6 seconds
  ok(true, 'customer is told the mechanic spoke to them and confirmed the visit');

  step('Mechanic: on my way, arrived, start work');
  await mechanic.click("I'm on my way");
  await mechanic.waitFor("I've arrived");
  await mechanic.click("I've arrived");
  await mechanic.waitFor('Start work');
  await mechanic.click('Start work');
  await mechanic.waitFor('Work is finished');
  ok(true, 'job is in progress');

  step('Mechanic asks for an extra part');
  await mechanic.click('I need an extra part');
  await mechanic.waitFor('Extra part needed');
  await mechanic.typeInto(0, 'Oil seal kit');
  await mechanic.typeInto(2, String(PART_PRICE));
  await mechanic.shot('j05-mechanic-part-dialog');
  await mechanic.click('Ask customer');
  // The next-step banner at the top of the job page. (The list of proposed parts is further down, below the tractor and
  // specification cards, so it is not on screen: Flutter only builds what is near the visible area.)
  await mechanic.waitFor('The customer has to approve the extra part');

  step('Customer approves the extra part');
  await customer.sleep(7000);
  await customer.waitFor('The mechanic needs an extra part');
  await customer.shot('j06-customer-approve-part');
  await customer.click('Approve');
  await customer.waitFor('Work in progress');
  ok(true, 'customer approved; booking back to "Work in progress"');

  step('Mechanic finishes the work');
  await mechanic.sleep(7000);
  await mechanic.waitFor('Work is finished');
  await mechanic.click('Work is finished');
  await mechanic.waitFor('Finish work');
  await mechanic.typeInto(0, 'Changed engine oil, oil filter and the oil seal');
  await mechanic.click('Finish work');
  await mechanic.waitFor('Enter customer code');

  step('Customer reads the code; mechanic enters it');
  await customer.sleep(7000);
  await customer.waitFor('The work is finished');
  const code = (await customer.texts()).join('\n').match(/(?:^|\n)(\d{6})(?:\n|$)/)?.[1];
  ok(Boolean(code), `customer sees a 6-digit code (${code})`);
  await customer.shot('j07-customer-code');
  await mechanic.click('Enter customer code');
  await mechanic.waitFor('Customer code');
  await mechanic.typeInto(0, code);
  await mechanic.click('Complete job');
  await mechanic.waitFor('Completed');
  await mechanic.shot('j08-mechanic-done');
  ok(true, 'mechanic completed the job with the customer code');

  step('Customer sees the bill and pays (simulated)');
  await customer.sleep(7000);
  await customer.waitFor('Pay for this job');
  await customer.shot('j09-customer-bill');
  ok(await customer.has('Oil seal kit'), 'bill includes the approved extra part');
  await customer.scrollDown(900);
  await customer.click('online');
  await customer.waitFor('Paid');
  await customer.shot('j10-customer-paid');
  ok(true, 'customer paid online (test mode)');

  step('Mechanic checks earnings');
  if (await mechanic.has('Back')) await mechanic.click('Back'); // leave the job screen
  await mechanic.click('Earnings');
  await mechanic.waitFor('The platform owes you');
  await mechanic.shot('j11-mechanic-earnings');
  ok(await mechanic.has('Online payment: owed to you'), 'earnings show the online payment entry');

  step('Admin API agrees');
  const bookings = await (await fetch(`${API}/admin/bookings?limit=5`, { headers: { authorization: `Bearer ${login.tokens.accessToken}` } })).json();
  const mine = bookings.items.find((b) => b.customerName.startsWith('Ramesh') && b.services.includes('Engine oil change') && b.status === 'COMPLETED');
  ok(Boolean(mine), `admin sees the completed booking ${mine?.bookingNo}`);
  const expected = (servicePrice + PART_PRICE).toFixed(2);
  ok(mine.invoiceTotal === expected, `invoice total is ${mine.invoiceTotal} (locked price ${servicePrice.toFixed(2)} + approved part ${PART_PRICE}.00)`);
  // A saved session whose access token has expired gets one 401 on auth/me and then refreshes silently: that is normal.
  const noise = (p) => p.filter((x) => x !== '401 GET /api/v1/auth/me');
  ok(noise(customer.problems).length === 0 && noise(mechanic.problems).length === 0, 'no browser errors and no failed API calls');
  console.log('\nJourney passed.');
} catch (e) {
  console.error(`\n${e.message}`);
  console.error('problems (customer):', customer.problems, '(mechanic):', mechanic.problems);
  await customer.shot('fail-customer').catch(() => {});
  await mechanic.shot('fail-mechanic').catch(() => {});
  process.exitCode = 1;
} finally {
  await customer.close();
  await mechanic.close();
}
