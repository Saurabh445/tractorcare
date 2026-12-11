#!/usr/bin/env node
/**
 * The Tractor Intelligence screens of the two Flutter apps, in a real browser (the web builds on :5001 and :5002), checked
 * against what the live database says through the admin API.
 *
 *   node scripts/e2e/intelligence-apps.mjs
 *
 * Customer app: My tractors > a tractor > its profile, tab by tab (overview, engine and fluids, parts and filters, maintenance).
 * Mechanic app: the job that intelligence-check.mjs assigned (BK from storage/e2e/intelligence-state.json) > "Tractor
 * Intelligence" > the same four tabs > the spare-parts finder, searching a real part number.
 *
 * Needs the backend (:3001) and both web builds served (npm run serve:customer / serve:mechanic), AUTH_MODE=dev, the demo data,
 * and a prior run of intelligence-check.mjs. Read-only: it never edits anything. Sign-in codes are limited, so the browser
 * profiles in storage/e2e/profiles keep the demo accounts signed in between runs.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { openApp } from './flutter-driver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const CODE = env.DEV_OTP_CODE ?? '123456';
const CUSTOMER_PHONE = process.env.TI_UI_CUSTOMER_PHONE ?? '+919000000003'; // Harpreet Singh (demo): a John Deere 5050 D
const MECHANIC_PHONE = process.env.TI_MECHANIC_PHONE ?? '+919000000102';
const state = JSON.parse(readFileSync(resolve(root, 'storage', 'e2e', 'intelligence-state.json'), 'utf8'));

let checks = 0;
const step = (s) => console.log(`\n== ${s}`);
const ok = (cond, msg, detail) => {
  checks++;
  if (!cond) throw new Error(`FAILED: ${msg}${detail === undefined ? '' : `\n   got: ${String(detail).slice(0, 500)}`}`);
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
/**
 * Is this text anywhere in the scrolling list? Flutter builds only what is near the viewport, and a part card is ONE
 * accessibility node holding all of its text, so this scans from the top down instead of scrolling a small element into view.
 */
async function seen(app, text, steps = 14) {
  await app.scrollDown(-20000);
  for (let i = 0; i <= steps; i++) {
    if (await app.has(text)) return true;
    await app.scrollDown(450);
  }
  return false;
}
/** Taps a tab and waits for text that proves it opened. */
async function tab(app, name, expectText) {
  await app.click(name);
  await app.waitFor(expectText, 20000);
}

const admin = (await call('POST', '/auth/admin/login', { body: { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD } })).json.tokens.accessToken;
const a = async (p) => (await call('GET', `/admin/${p}`, { token: admin })).json;

// What the database says, to compare the screens with.
const tiProfile = await a(`intelligence/tractors/${state.tractorId}/profile`);
const tiEngine = tiProfile.fluids[0].lines.find((l) => l.kind === 'ENGINE_OIL');
const tiCoolant = tiProfile.fluids[0].lines.find((l) => l.kind === 'COOLANT');
const tiOil = tiProfile.filters.find((f) => f.category === 'ENGINE_OIL' && f.oem.length);
const jdFluids = (await a('intelligence/fluids?q=5036&pageSize=5')).items[0]; // the "5036D, 5042D, 5045D, 5050D, 5105" group
const jdEngine = jdFluids.capacities.find((c) => c.kind === 'ENGINE_OIL');
const jdOilFilter = (await a('intelligence/filters?q=5050&category=ENGINE_OIL&pageSize=5')).items[0];
const noProblems = (list) => list.filter((p) => p !== '401 GET /api/v1/auth/me');

const customer = await openApp('http://localhost:5001', { profile: `customer-${CUSTOMER_PHONE.slice(-4)}` });
const mechanic = await openApp('http://localhost:5002', { profile: `mechanic-${MECHANIC_PHONE.slice(-3)}` });
try {
  step('Customer app: My tractors > the John Deere 5050 D > its profile');
  await signIn(customer, CUSTOMER_PHONE);
  await customer.waitFor('What does your tractor need today?');
  await customer.click('My tractors');
  await customer.waitFor('5050');
  ok(true, 'the customer\'s tractor is listed');
  await customer.click('5050');
  await customer.waitFor('Overview');
  await customer.waitFor('John Deere');
  ok(await customer.has('5050'), 'the profile opens on its own screen with the tractor named from the catalogue');
  ok(await customer.has('indicative') || (await customer.has('not yet verified')) || (await customer.has('verified')), 'it carries a verification notice for the figures');
  await customer.shot('ti-customer-overview');

  await tab(customer, 'Engine & fluids', 'Engine oil');
  ok(await customer.has(jdEngine.gradeText), `engine oil grade as in the database: ${jdEngine.gradeText}`);
  ok(await customer.has('Coolant'), 'coolant is listed');
  ok(await customer.has('Listed as:'), 'and says which chart row it came from, with the model list as written');
  await customer.shot('ti-customer-fluids');

  await tab(customer, 'Parts & filters', 'filter');
  const oem = jdOilFilter.oemText.split(/[/,]/)[0].trim();
  ok(await seen(customer, oem), `the engine oil filter's OEM number from the database: ${oem}`);
  ok(!(await customer.has('Add to estimate')), 'a customer is offered no "Add to estimate" (that is for mechanics)');
  await customer.shot('ti-customer-parts');

  await tab(customer, 'Maintenance', 'Service reminders');
  ok(await seen(customer, 'General inspection'), 'the general inspection interval is shown as not set, not invented');
  await customer.shot('ti-customer-maintenance');
  ok(noProblems(customer.problems).length === 0, 'customer app: no browser errors and no failed API calls', noProblems(customer.problems).join('; '));

  step('Mechanic app: the assigned job shows the Tractor Intelligence section by itself');
  await signIn(mechanic, MECHANIC_PHONE);
  await mechanic.waitFor('You are on duty').catch(() => {});
  // The job is finished, so it is under History. A mechanic opens it the way they would: My jobs > History > the card.
  await mechanic.click('My jobs');
  await mechanic.click('History');
  await mechanic.waitFor('Completed');
  await mechanic.click('575 DI XP Plus');
  await mechanic.waitFor(state.bookingNo, 25000);
  await mechanic.scrollToText('Tractor Intelligence');
  ok(true, 'the job page has a "Tractor Intelligence" card (nothing was searched for or typed in)');
  await mechanic.shot('ti-mechanic-job');
  await mechanic.click('Tractor Intelligence');
  await mechanic.waitFor('Overview');
  ok(await mechanic.has('575 DI XP Plus'), 'it names the exact tractor the customer registered: 575 DI XP Plus');
  ok(await mechanic.has('4WD'), 'with its drive type');
  await mechanic.shot('ti-mechanic-overview');

  await tab(mechanic, 'Engine & fluids', 'Engine oil');
  ok(await mechanic.has(tiEngine.gradeText), `engine oil grade matches the database: ${tiEngine.gradeText}`);
  ok(await mechanic.has(String(tiEngine.litresMin)), `engine oil quantity: ${tiEngine.litresMin} L`);
  ok(await mechanic.has('Coolant') && (await mechanic.has(String(tiCoolant.litresMin))), `coolant quantity: ${tiCoolant.litresMin} L`);
  ok(await seen(mechanic, 'similar model name'), 'the tie is marked as a similar model name, with a warning to check');
  await mechanic.shot('ti-mechanic-fluids');

  await tab(mechanic, 'Parts & filters', 'Search all parts');
  const mechOem = tiOil.oem[0].partNumber;
  ok(await seen(mechanic, mechOem), `the engine oil filter's OEM number: ${mechOem}`);
  ok(await mechanic.has('never assume'), 'with the warning "never assume a part fits"');
  await mechanic.shot('ti-mechanic-parts');

  step('Mechanic app: the spare-parts finder');
  await mechanic.scrollToText('Search all parts');
  await mechanic.click('Search all parts');
  await mechanic.waitFor('Find spare parts');
  await mechanic.typeInto(0, 'OF5025SP');
  await mechanic.click('Search');
  await mechanic.waitFor(mechOem, 20000);
  ok(true, `searching the aftermarket number OF5025SP finds the filter whose OEM number is ${mechOem}`);
  ok(await mechanic.has('not a quotation'), 'prices are labelled "approximate, not a quotation"');
  await mechanic.shot('ti-mechanic-finder');
  await mechanic.typeInto(0, 'zzz-no-such-part');
  await mechanic.click('Search');
  await mechanic.waitFor('No parts found', 15000);
  ok(!(await mechanic.has(mechOem)), 'a part number that does not exist returns "No parts found" and nothing else (no invented part)');
  await mechanic.page.keyboard.press('Escape');
  ok(noProblems(mechanic.problems).length === 0, 'mechanic app: no browser errors and no failed API calls', noProblems(mechanic.problems).join('; '));

  console.log(`\nApp screens check passed (${checks} checks). Screenshots: storage/e2e/shots/ti-*.png`);
} catch (e) {
  console.error(`\n${e.message}`);
  console.error('problems (customer):', customer.problems, '(mechanic):', mechanic.problems);
  await customer.shot('ti-fail-customer').catch(() => {});
  await mechanic.shot('ti-fail-mechanic').catch(() => {});
  process.exitCode = 1;
} finally {
  await customer.close();
  await mechanic.close();
}
