#!/usr/bin/env node
/**
 * Visual tour of the three interfaces after the redesign: opens every major screen in a real browser, signed in as the
 * demo customer, the demo mechanic and the admin, and saves a screenshot of each to storage/e2e/shots/tour-*.png.
 * Read-only: it opens screens and never books, changes or deletes anything.
 *
 *   node scripts/e2e/ui-tour.mjs [customer|mechanic|dashboard ...]     (default: all three)
 *
 * Needs the API (:3001), the dashboard (:3000), the customer web build (:5001) and the mechanic web build (:5002),
 * AUTH_MODE=dev and the demo data. Browser profiles are reused (storage/e2e/profiles) so sign-in codes are rarely needed.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { parse } from 'dotenv';
import { openApp, SHOTS, sleep } from './flutter-driver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const CODE = env.DEV_OTP_CODE ?? '123456';
const which = process.argv.slice(2);
const want = (n) => which.length === 0 || which.includes(n);
const report = [];
const note = (area, what, ok, extra = '') => report.push(`${ok ? 'ok  ' : 'FAIL'} ${area}: ${what}${extra ? ` (${extra})` : ''}`);

async function signInIfNeeded(app, phone10) {
  await sleep(1500);
  if (!(await app.has('Send code'))) return;
  await app.typeInto(0, phone10);
  await app.click('Send code');
  await app.waitFor('Enter the 6-digit code', 20000);
  await app.typeIntoLast(CODE);
  await sleep(2500);
}

async function step(app, area, what, fn) {
  try {
    await fn();
    await app.shot(`tour-${area}-${what.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`);
    note(area, what, true);
  } catch (e) {
    note(area, what, false, e.message.slice(0, 160));
    await app.shot(`tour-${area}-${what.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-FAILED`).catch(() => {});
  }
}

if (want('customer')) {
  // Signed out first (a throwaway profile) to see the sign-in screen.
  const fresh = await openApp('http://localhost:5001');
  await step(fresh, 'customer', 'sign-in', () => fresh.waitFor('Send code'));
  await fresh.browser.close();

  const app = await openApp('http://localhost:5001', { profile: 'customer-0003' });
  await signInIfNeeded(app, '9000000003');
  await step(app, 'customer', 'home', () => app.waitFor('Our services'));
  await step(app, 'customer', 'home scrolled', async () => { await app.scrollDown(520); await sleep(600); });
  await step(app, 'customer', 'home bottom', async () => { await app.scrollDown(700); await sleep(600); });
  await step(app, 'customer', 'my tractors', async () => { await app.click('My tractors'); await sleep(1200); });
  await step(app, 'customer', 'bookings', async () => { await app.click('Bookings'); await sleep(1500); });
  await step(app, 'customer', 'booking detail', async () => {
    const box = await app.page.evaluate(() => {
      const card = [...document.querySelectorAll('flt-semantics')].find((n) => /·/.test(n.getAttribute('aria-label') || n.textContent || '') && n.getBoundingClientRect().y > 120);
      const r = card?.getBoundingClientRect();
      return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
    if (!box) throw new Error('no booking card on the list');
    await app.page.mouse.click(box.x, box.y);
    await sleep(2000);
  });
  await step(app, 'customer', 'booking detail tracker', async () => { await app.scrollDown(600); await sleep(800); });
  await app.page.goBack().catch(() => {});
  await sleep(1200);
  await step(app, 'customer', 'book form', async () => { await app.click('Book'); await sleep(1800); });
  await app.page.goBack().catch(() => {});
  await sleep(1200);
  await step(app, 'customer', 'profile', async () => { await app.click('Profile'); await sleep(1500); });
  await step(app, 'customer', 'image credits', async () => { await app.scrollToText('Image credits'); await app.click('Image credits'); await sleep(1800); });
  if (app.problems.length) note('customer', 'browser/API problems', false, app.problems.slice(0, 5).join(' | '));
  await app.browser.close();
}

if (want('mechanic')) {
  const fresh = await openApp('http://localhost:5002');
  await step(fresh, 'mechanic', 'sign-in', () => fresh.waitFor('Send code'));
  await fresh.browser.close();

  const app = await openApp('http://localhost:5002', { profile: 'mechanic-102' });
  await signInIfNeeded(app, '9000000102');
  await step(app, 'mechanic', 'home', () => app.waitFor('Welcome'));
  await step(app, 'mechanic', 'home scrolled', async () => { await app.scrollDown(600); await sleep(600); });
  await step(app, 'mechanic', 'my jobs', async () => { await app.click('My jobs'); await sleep(1500); });
  await step(app, 'mechanic', 'history tab', async () => { await app.click('History'); await sleep(1500); });
  await step(app, 'mechanic', 'job detail', async () => {
    const box = await app.page.evaluate(() => {
      const card = [...document.querySelectorAll('flt-semantics')].find((n) => /·/.test(n.getAttribute('aria-label') || n.textContent || '') && n.getBoundingClientRect().y > 140);
      const r = card?.getBoundingClientRect();
      return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
    if (!box) throw new Error('no job card on the list');
    await app.page.mouse.click(box.x, box.y);
    await sleep(2000);
  });
  await app.page.goBack().catch(() => {});
  await sleep(1200);
  await step(app, 'mechanic', 'tractor details', async () => { await app.click('Tractors'); await sleep(1500); });
  await step(app, 'mechanic', 'parts finder', async () => { await app.click('Find spare parts'); await sleep(2000); });
  await app.page.goBack().catch(() => {});
  await sleep(1200);
  await step(app, 'mechanic', 'earnings', async () => { await app.click('Earnings'); await sleep(1500); });
  await step(app, 'mechanic', 'profile', async () => { await app.click('Profile'); await sleep(1500); });
  if (app.problems.length) note('mechanic', 'browser/API problems', false, app.problems.slice(0, 5).join(' | '));
  await app.browser.close();
}

if (want('dashboard')) {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('Failed to load resource') && problems.push(m.text()));
  await page.setViewport({ width: 1366, height: 900 });
  const base = 'http://127.0.0.1:3000';
  const shot = async (what, fn) => {
    try {
      await fn();
      await sleep(1400);
      await page.screenshot({ path: resolve(SHOTS, `tour-dashboard-${what.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`) });
      note('dashboard', what, true);
    } catch (e) {
      note('dashboard', what, false, e.message.slice(0, 160));
    }
  };
  await shot('sign-in', () => page.goto(`${base}/login`, { waitUntil: 'networkidle0' }));
  await shot('credits (public)', () => page.goto(`${base}/credits`, { waitUntil: 'networkidle0' }));
  await page.goto(`${base}/login`, { waitUntil: 'networkidle0' });
  await page.type('input[autocomplete="username"]', env.SUPER_ADMIN_EMAIL);
  await page.type('input[type="password"]', env.SUPER_ADMIN_PASSWORD);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type="submit"]')]);
  for (const [what, path] of [
    ['overview', '/'], ['bookings', '/bookings'], ['assignment queue', '/bookings?view=queue'], ['mechanics', '/mechanics'],
    ['customers', '/customers'], ['services and prices', '/catalogue'], ['tractor catalogue', '/tractors'], ['tractor intelligence', '/intelligence'],
    ['invoices', '/invoices'], ['payments', '/payments'], ['settlements', '/settlements'], ['notifications', '/notifications'], ['settings', '/settings'],
  ]) {
    await shot(what, () => page.goto(`${base}${path}`, { waitUntil: 'networkidle0' }));
  }
  await shot('booking detail', async () => {
    await page.goto(`${base}/bookings`, { waitUntil: 'networkidle0' });
    // Rows open the booking when clicked (the number is not a link in every view).
    const row = await page.$('tbody tr');
    if (!row) throw new Error('no booking row');
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}), row.click()]);
  });
  await shot('overview full page', async () => {
    await page.goto(`${base}/`, { waitUntil: 'networkidle0' });
    await sleep(1500);
    await page.screenshot({ path: resolve(SHOTS, 'tour-dashboard-overview-full.png'), fullPage: true });
  });
  await page.setViewport({ width: 390, height: 844 });
  await shot('overview on a phone', () => page.goto(`${base}/`, { waitUntil: 'networkidle0' }));
  if (problems.length) note('dashboard', 'browser problems', false, problems.slice(0, 5).join(' | '));
  await browser.close();
}

console.log(report.join('\n'));
console.log(`\nScreenshots: ${SHOTS}\\tour-*.png`);
process.exit(report.some((r) => r.startsWith('FAIL')) ? 1 : 0);
