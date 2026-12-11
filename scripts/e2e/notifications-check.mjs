#!/usr/bin/env node
/**
 * Proves the notification centre in all three interfaces, in real browsers against the real backend: the unread count on the
 * bell, the list, tapping one (it is marked read and opens its booking), the count going down, "mark all read", and that
 * "read" survives a reload.
 *
 *   node scripts/e2e/notifications-check.mjs
 *
 * It READS notifications that earlier activity produced, so run a flow first (for example estimate-flow.mjs) and then this.
 * It marks those notifications read, so a second run with nothing unread stops and says so. It sends nothing and creates no
 * bookings. Needs the backend (:3001), the dashboard (:3000), the customer web build (:5001) and the mechanic web build (:5002).
 *
 * Environment: ESTIMATE_CUSTOMER_PHONE (default +919000000003), JOURNEY_MECHANIC_PHONE (default +919000000103): the browser
 * profiles those two flows already signed in, so no sign-in code is requested here (codes are limited to 5 per hour).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import puppeteer from 'puppeteer-core';
import { SHOTS, openApp, sleep } from './flutter-driver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const DASH = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3000';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const CUSTOMER_PHONE = process.env.ESTIMATE_CUSTOMER_PHONE ?? '+919000000003';
const MECHANIC_PHONE = process.env.JOURNEY_MECHANIC_PHONE ?? '+919000000103';

let failures = 0;
let skipped = 0;
const check = (ok, what, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !detail ? '' : `  [${detail}]`}`);
  if (!ok) failures++;
};
const problemsOf = (list) => list.filter((p) => !/\b404\b.*\/files\//.test(p));

// ---------------------------------------------------------------------------------------------------------- dashboard
async function dashboard() {
  console.log('\n== Admin dashboard');
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(`console: ${m.text().slice(0, 160)}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('/api/')) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  try {
    await page.setViewport({ width: 1366, height: 850 });
    await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
    await page.type('input[autocomplete="username"]', env.SUPER_ADMIN_EMAIL);
    await page.type('input[type=password]', env.SUPER_ADMIN_PASSWORD);
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);

    const badge = () => page.evaluate(() => Number(document.querySelector('[data-testid=unread-count]')?.textContent?.replace(/\D/g, '') || 0));
    const unreadDots = () => page.evaluate(() => document.querySelectorAll('main [aria-label=Unread]').length);

    await page.waitForSelector('nav[aria-label=Main] a[href="/notifications"]');
    check(true, 'the menu has a Notifications link');
    await page.goto(`${DASH}/notifications`, { waitUntil: 'networkidle0' });
    await sleep(500);
    const before = await unreadDots();
    const rows = await page.$$eval('main li button', (b) => b.length);
    if (before === 0) {
      console.log('  – nothing unread for the admin: run a flow first (for example estimate-flow.mjs), then this check');
      skipped++;
      return;
    }
    check(rows >= before, `the list shows ${rows} notification(s), ${before} unread`);
    check((await badge()) === before, 'the badge on the menu equals the number of unread ones', `badge ${await badge()} vs ${before}`);
    check(await page.evaluate(() => /New request BK-/.test(document.querySelector('main')?.innerText ?? '') || /Payment received/.test(document.querySelector('main')?.innerText ?? '')), 'it says what happened, in words (a new request or a payment)');
    await page.screenshot({ path: resolve(SHOTS, 'notifications-dashboard.png') });

    // Tapping an unread booking notification marks it read and opens that booking.
    const target = await page.evaluateHandle(() => [...document.querySelectorAll('main li button')].find((b) => b.querySelector('[aria-label=Unread]')));
    const title = await target.evaluate((b) => b.querySelector('span.text-sm')?.textContent ?? '');
    const no = title.match(/BK-\d{4}-\d+/)?.[0] ?? null;
    await Promise.all([page.waitForFunction(() => location.pathname.startsWith('/bookings/'), { timeout: 15000 }), target.click()]);
    await page.waitForNetworkIdle({ idleTime: 600 });
    check(true, `clicking "${title}" opened its booking page`);
    check(no === null || (await page.evaluate((n) => (document.querySelector('main')?.innerText ?? '').includes(n), no)), `and it is ${no ?? 'the booking'}`);

    await page.goto(`${DASH}/notifications`, { waitUntil: 'networkidle0' });
    await sleep(500);
    const after = await unreadDots();
    check(after === before - 1, 'that notification is now read, the others are untouched', `before ${before}, after ${after}`);
    check((await badge()) === after, 'and the badge went down with it');

    // Mobile width: the count rides on the Menu button.
    await page.setViewport({ width: 390, height: 800 });
    await sleep(300);
    const menuLabel = await page.evaluate(() => document.querySelector('header button')?.textContent ?? '');
    check(after === 0 ? menuLabel.trim() === 'Menu' : menuLabel.includes(`(${after})`), 'on a phone-width screen the unread count shows on the Menu button', menuLabel.trim());
    await page.setViewport({ width: 1366, height: 850 });

    if (after > 0) {
      await page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /Mark all as read/.test(b.textContent))?.click());
      await page.waitForFunction(() => document.querySelectorAll('main [aria-label=Unread]').length === 0, { timeout: 15000 });
      check(true, '"Mark all as read" clears them');
    }
    await page.reload({ waitUntil: 'networkidle0' });
    await sleep(500);
    check((await unreadDots()) === 0 && (await badge()) === 0, 'after a reload they are still read and the badge is gone');
    check(problemsOf(problems).length === 0, 'no browser errors and no failed API calls', problemsOf(problems).join('; '));
  } finally {
    await browser.close();
  }
}

// -------------------------------------------------------------------------------------------------------------- apps
const unreadFromBell = async (app) => {
  const labels = await app.texts();
  // The bell reads "Notifications, 10 unread" and then the badge digit on a new line.
  const bell = labels.find((t) => /^Notifications(, \d+ unread)?(\n|$)/.test(t));
  if (!bell) return null;
  return Number(bell.match(/(\d+) unread/)?.[1] ?? 0);
};

async function customerApp() {
  console.log('\n== Customer app');
  const app = await openApp('http://localhost:5001', { profile: `customer-${CUSTOMER_PHONE.slice(-4)}` });
  try {
    await sleep(1500);
    if (await app.has('Send code')) throw new Error('The customer browser profile is not signed in: run estimate-flow.mjs first.');
    await app.waitFor('What does your tractor need today?');
    const before = await unreadFromBell(app);
    if (!before) {
      console.log('  – nothing unread for the customer: run a flow first, then this check');
      skipped++;
      return;
    }
    check(before > 0, `the bell on Home shows ${before} unread`);
    await app.click('Notifications,');
    await app.waitFor('Mark all read');
    check(true, 'the bell opens the Notifications screen, with "Mark all read"');
    const texts = await app.texts();
    check(texts.some((t) => /^Unread\. /.test(t)), 'unread messages are marked as unread');
    check(!texts.some((t) => t.includes('123456')), 'no message shows the completion code');
    await app.shot('notifications-customer');

    const unreadTile = texts.find((t) => /^Unread\. /.test(t));
    const unreadTitle = unreadTile.replace(/^Unread\. /, '').split('. ')[0];
    await app.click(unreadTitle);
    await sleep(1500);
    check(await app.has('BK-'), `tapping "${unreadTitle}" opened the booking it is about`);
    // Back from the booking to the list, and from the list to Home: the bell must now count one fewer.
    await app.page.goBack();
    await sleep(1200);
    await app.page.goBack();
    await sleep(1500);
    await app.waitFor('What does your tractor need today?');
    const afterOne = await unreadFromBell(app);
    check(afterOne === before - 1, 'that message is now read: the bell counts one fewer', `before ${before}, after ${afterOne}`);

    await app.click('Notifications,');
    await app.waitFor('Mark all read');
    await app.click('Mark all read');
    await sleep(1200);
    check(!(await app.has('Mark all read')), '"Mark all read" clears everything and its button goes away');
    await app.page.goBack();
    await sleep(1500);
    await app.waitFor('What does your tractor need today?');
    check((await unreadFromBell(app)) === 0, 'back on Home the bell has no count');
    check(problemsOf(app.problems).length === 0, 'no browser errors and no failed API calls', problemsOf(app.problems).join('; '));
  } finally {
    await app.close();
  }
}

async function mechanicApp() {
  console.log('\n== Mechanic app');
  const app = await openApp('http://localhost:5002', { profile: `mechanic-${MECHANIC_PHONE.slice(-3)}` });
  try {
    await sleep(1500);
    if (await app.has('Send code')) throw new Error('The mechanic browser profile is not signed in: run estimate-flow.mjs first.');
    await app.waitFor('Jobs assigned to you');
    const before = await unreadFromBell(app);
    if (!before) {
      console.log('  – nothing unread for the mechanic: run a flow first, then this check');
      skipped++;
      return;
    }
    check(before > 0, `the bell on Jobs shows ${before} unread`);
    check(await app.has('New for you'), 'the Jobs screen shows what is new as cards');
    const cards = (await app.texts()).filter((t) => t === 'Got it').length;
    check(cards <= 3, `at most three cards (${cards}), the rest are behind "See all"`);
    await app.click('See all');
    await app.waitFor('Mark all read');
    check(true, '"See all" opens the full list');
    check((await app.texts()).some((t) => /^Unread\. /.test(t)), 'with unread ones marked');
    await app.shot('notifications-mechanic');
    await app.click('Mark all read');
    await sleep(1200);
    check(!(await app.has('Mark all read')), 'marking all read works');
    await app.page.goBack();
    await sleep(1200);
    check((await unreadFromBell(app)) === 0, 'back on Jobs the bell has no count');
    check(problemsOf(app.problems).length === 0, 'no browser errors and no failed API calls', problemsOf(app.problems).join('; '));
  } finally {
    await app.close();
  }
}

try {
  await dashboard();
  await customerApp();
  await mechanicApp();
} catch (e) {
  failures++;
  console.log(`  ✗ ${e.message}`);
}
console.log(failures ? `\nNotification check FAILED (${failures})` : skipped ? `\nNotification check passed, ${skipped} part(s) skipped: nothing unread` : '\nNotification check passed');
process.exit(failures ? 1 : 0);
