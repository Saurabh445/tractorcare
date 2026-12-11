#!/usr/bin/env node
/**
 * A mechanic turns an assigned job down, in the real mechanic app, against the real API and database.
 *
 *   node scripts/e2e/reject-flow.mjs
 *
 * Needs the backend (:3001), the MECHANIC web build on :5002 (`npm run serve:mechanic`), AUTH_MODE=dev and the demo data.
 * Development database only. It creates ONE booking for the "System Check Customer (check)" account, has the admin assign
 * it to demo mechanic +919000000102, has that mechanic refuse it in the app, checks what the admin and the customer can
 * then see, and finally cancels that one booking by its number.
 *
 * What it proves: the mechanic must give a reason; the booking returns to the admin queue; the admin can read the
 * reason but the customer cannot; the declining mechanic is flagged (not blocked) when the admin picks again.
 *
 * Environment: JOURNEY_MECHANIC_PHONE (default +919000000102), REJECT_DAY_OFFSET (days ahead, default 9).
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
const CUSTOMER_PHONE = '+919000009001'; // "System Check Customer (check)": already registered by system-check.mjs
const MECHANIC_PHONE = process.env.JOURNEY_MECHANIC_PHONE ?? '+919000000102';
const REASON = 'Too far from me';

const ok = (cond, msg) => {
  if (!cond) throw new Error(`FAILED: ${msg}`);
  console.log(`  ✓ ${msg}`);
};
async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const admin = (await call('POST', '/auth/admin/login', { body: { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD } })).json.tokens.accessToken;
const otp = await call('POST', '/auth/otp/request', { body: { phone: CUSTOMER_PHONE } });
if (otp.status === 429) throw new Error(`OTP limit reached for ${CUSTOMER_PHONE}; wait and retry.`);
const customer = (await call('POST', '/auth/otp/verify', { body: { phone: CUSTOMER_PHONE, code: CODE, app: 'customer', deviceLabel: 'reject-flow' } })).json.tokens.accessToken;

let booking = null;
const app = await openApp('http://localhost:5002', { profile: `mechanic-${MECHANIC_PHONE.slice(-3)}` });
try {
  console.log('\n== A request is placed and the admin assigns it');
  const tractors = (await call('GET', '/customer/tractors', { token: customer })).json;
  const tractorId = (tractors.items ?? tractors)[0]?.id;
  ok(Boolean(tractorId), 'the check customer has a tractor');
  const services = (await call('GET', `/catalogue/services?tractorId=${tractorId}`, { token: customer })).json;
  const slots = (await call('GET', '/catalogue/time-slots', { token: customer })).json;
  const day = new Date(Date.now() + Number(process.env.REJECT_DAY_OFFSET ?? 9) * 86_400_000).toISOString().slice(0, 10);
  const placed = await call('POST', '/bookings', { token: customer, body: { tractorId, serviceIds: [(services.items ?? services)[0].id], date: day, timeSlotId: (slots.items ?? slots)[0].id, serviceAddress: 'Reject check, Jaipur', serviceLat: 26.92, serviceLng: 75.8 } });
  ok(placed.status === 201, `request placed (${placed.json?.bookingNo}, ${placed.json?.status})`);
  booking = placed.json;

  const mechanics = (await call('GET', `/admin/mechanics?search=${MECHANIC_PHONE.slice(-6)}`, { token: admin })).json.items;
  const mech = mechanics.find((m) => (m.phone ?? '').endsWith(MECHANIC_PHONE.slice(-10)));
  ok(Boolean(mech) && mech.approvalStatus === 'APPROVED', `${mech?.fullName} is an approved mechanic`);
  const assigned = await call('POST', `/admin/bookings/${booking.id}/assign`, { token: admin, body: { mechanicId: mech.id } });
  ok(assigned.status === 200, 'admin assigned the mechanic');

  console.log('\n== The mechanic opens the job and turns it down in the app');
  await app.sleep(1500);
  if (await app.has('Send code')) {
    await app.typeInto(0, MECHANIC_PHONE.replace('+91', ''));
    await app.click('Send code');
    await app.waitFor('Enter the 6-digit code');
    await app.typeInto(0, CODE);
  }
  await app.waitFor('New job assigned', 25000);
  await app.click('Open job');
  await app.waitFor("I can't take this job");
  await app.shot('r01-job-assigned');
  await app.click("I can't take this job");
  await app.waitFor('Tell our team why');
  await app.shot('r02-reason-dialog');
  await app.click('Turn this job down');
  ok(await app.has('Please give a reason.'), 'no reason, no request: the app asks for one');
  await app.click(REASON);
  await app.click('Turn this job down');
  await app.waitFor('Our team will choose another mechanic', 15000);
  await app.shot('r03-after-reject');
  ok(true, 'the app confirmed the job was turned down');

  console.log('\n== What each person sees afterwards');
  const asAdmin = (await call('GET', `/admin/bookings/${booking.id}`, { token: admin })).json;
  ok(asAdmin.status === 'SEARCHING' && asAdmin.mechanic === null, 'the booking is back in the admin queue with nobody assigned');
  const row = asAdmin.assignments.find((a) => a.mechanicId === mech.id);
  ok(row?.status === 'REJECTED' && row.rejectReason === REASON, `the admin can read the reason: "${row?.rejectReason}"`);
  const queue = (await call('GET', '/admin/bookings?needsMechanic=true&limit=100', { token: admin })).json.items;
  ok(queue.some((b) => b.id === booking.id), 'it is listed in the "needs a mechanic" queue');
  const pick = (await call('GET', `/admin/bookings/${booking.id}/assignable-mechanics`, { token: admin })).json.mechanics.find((m) => m.id === mech.id);
  ok(pick.blocked === null && pick.warnings.some((w) => w.startsWith('Declined this job earlier')), 'the admin is warned about this mechanic but may still choose them');
  const asCustomer = (await call('GET', `/bookings/${booking.id}`, { token: customer })).json;
  ok(asCustomer.status === 'SEARCHING' && asCustomer.mechanic === null, 'the customer sees a mechanic is being found');
  ok(!JSON.stringify(asCustomer).includes(REASON), 'the customer is never shown the mechanic\'s reason');
  ok(app.problems.filter((p) => !p.startsWith('401 GET /api/v1/auth/me')).length === 0, 'no browser errors and no failed API calls in the app');
  console.log('\nReject flow passed.');
} catch (e) {
  console.error(`\n${e.message}`);
  console.error('app problems:', app.problems);
  await app.shot('r-fail').catch(() => {});
  process.exitCode = 1;
} finally {
  if (booking && process.env.REJECT_KEEP === '1') {
    console.log(`left ${booking.bookingNo} in place (REJECT_KEEP=1): cancel it by number when you are done looking at it`);
  } else if (booking) {
    // Tidy up: exactly this booking, by its id, never a filter.
    const c = await call('POST', `/admin/bookings/${booking.id}/cancel`, { token: admin, body: { reason: 'reject-flow check clean-up' } });
    console.log(`clean-up: ${booking.bookingNo} cancelled (HTTP ${c.status})`);
  }
  await app.close();
}
