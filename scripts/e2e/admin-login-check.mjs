#!/usr/bin/env node
/**
 * The admin dashboard sign-in, driven in a real browser.
 *
 *   node scripts/e2e/admin-login-check.mjs
 *
 * Covers the reported failure (a number typed where the email goes used to be stopped by the browser's own
 * "Please include an '@'" pop-up, which never said what to type) and the working path with the demo admin
 * (admin@tractorcare.demo, made by `node scripts/demo-accounts.mjs`).
 *
 * Needs the backend (:3001) and the dashboard (:3000) running on the current builds. Screenshots: storage/e2e/audit/login-*.png
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import puppeteer from 'puppeteer-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const DASH = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3000';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = resolve(root, 'storage', 'e2e', 'audit');
const DEMO = { email: process.env.DEMO_ADMIN_EMAIL ?? 'admin@tractorcare.demo', password: process.env.DEMO_ADMIN_PASSWORD ?? 'Admin@12345' };
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let checks = 0;
const ok = (cond, msg, detail) => {
  checks++;
  if (!cond) throw new Error(`FAILED: ${msg}${detail === undefined ? '' : `\n   got: ${String(detail).slice(0, 600)}`}`);
  console.log(`  ✓ ${msg}`);
};
const step = (s) => console.log(`\n== ${s}`);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--window-size=1280,900'], defaultViewport: { width: 1280, height: 900 } });
try {
  async function freshPage() {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const loginCalls = [];
    const consoleErrors = [];
    page.on('request', (r) => r.url().includes('/api/auth/login') && loginCalls.push(r.postData()));
    page.on('console', (m) => m.type() === 'error' && !m.text().includes('401') && consoleErrors.push(m.text()));
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    return { ctx, page, loginCalls, consoleErrors };
  }
  /** Empties a box (Ctrl+A, Delete: a triple click does not select the text in headless Chrome) and types into it. */
  const typeInto = async (page, selector, text) => {
    await page.click(selector);
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    const left = await page.$eval(selector, (e) => e.value);
    if (left !== '') throw new Error(`Could not empty ${selector}: "${left}" is left`);
    if (text) await page.type(selector, text);
  };
  const fill = async (page, email, password) => {
    await page.waitForSelector('input[autocomplete="username"]');
    await typeInto(page, 'input[autocomplete="username"]', email);
    await typeInto(page, 'input[type="password"]', password);
  };
  const alertText = async (page) => {
    await page.waitForSelector('[role="alert"]', { timeout: 8000 });
    return page.$eval('[role="alert"]', (e) => e.textContent ?? '');
  };

  step('1. A number typed where the email goes: explained in words, by the page, before anything is sent');
  {
    const { ctx, page, loginCalls } = await freshPage();
    await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
    // The card used to collapse to a ~66 px strip: the design tokens define --spacing-sm, which Tailwind v4 prefers over its
    // own container sizes, so `max-w-sm` meant 0.5rem.
    const card = await page.$eval('form', (f) => f.getBoundingClientRect().width);
    ok(card >= 320 && card <= 420, `the sign-in card is a normal width (${Math.round(card)} px), not a sliver`, card);
    const field = await page.$eval('input[autocomplete="username"]', (e) => ({ type: e.type, inputMode: e.inputMode }));
    ok(field.type === 'text' && field.inputMode === 'email', 'the email field is a text box that opens the email keyboard (no browser "@" pop-up)', JSON.stringify(field));
    await fill(page, '10001', 'whatever-it-is');
    await page.click('button[type="submit"]');
    const msg = await alertText(page);
    ok(/not an email address/i.test(msg) && /number or a username does not work/i.test(msg), 'the page says why: it wants an email address, not a number', msg);
    ok(/10001/.test(msg), 'and shows what was typed');
    ok(loginCalls.length === 0, 'nothing was sent to the server');
    const native = await page.$eval('input[autocomplete="username"]', (e) => e.validationMessage);
    ok(native === '', 'the browser raised no pop-up of its own', native);
    ok(page.url().endsWith('/login'), 'still on the sign-in page');
    await page.screenshot({ path: resolve(OUT, 'login-number-typed.png') });

    await fill(page, '  ', '');
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => /Enter the email address/i.test(document.querySelector('[role="alert"]')?.textContent ?? ''), { timeout: 8000 }).catch(() => {});
    const emptyMsg = await alertText(page);
    ok(/Enter the email address/i.test(emptyMsg), 'an empty email is asked for', emptyMsg);
    await ctx.close();
  }

  step('2. A wrong password is refused by the server, in words');
  {
    const { ctx, page, loginCalls } = await freshPage();
    await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
    await fill(page, DEMO.email, 'not-the-password');
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent?.length > 0, { timeout: 15000 });
    const msg = await alertText(page);
    ok(loginCalls.length === 1 && /email or password|incorrect|invalid/i.test(msg), 'the server refuses it and the page shows the reason', msg);
    ok(page.url().endsWith('/login'), 'still on the sign-in page');
    await ctx.close();
  }

  step(`3. The demo admin (${DEMO.email}) signs in and lands on the dashboard`);
  {
    const { ctx, page, loginCalls, consoleErrors } = await freshPage();
    await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
    await fill(page, `  ${DEMO.email.toUpperCase()}  `, DEMO.password); // spaces and capitals are forgiven
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0', timeout: 30000 }), page.click('button[type="submit"]')]);
    ok(!page.url().includes('/login'), 'redirected away from the sign-in page', page.url());
    const sent = loginCalls.length === 1 ? JSON.parse(loginCalls[0]).email : null;
    ok(sent === DEMO.email.toUpperCase(), 'the page sent the address without the spaces around it (the server forgives the capitals, which is why this signed in)', sent);
    const text = await page.evaluate(() => document.body.innerText);
    ok(/Bookings/.test(text) && /Mechanics/.test(text) && /Tractor Intelligence/.test(text), 'the existing dashboard is there, with its menu (Bookings, Mechanics, Tractor Intelligence)');
    await page.screenshot({ path: resolve(OUT, 'login-demo-admin-dashboard.png') });

    // Pages the demo admin may open really load data (it holds a role with every permission, not Super Admin).
    for (const [path, expect] of [['/bookings', /Booking/i], ['/mechanics', /Mechanic/i], ['/intelligence', /Intelligence/i]]) {
      await page.goto(`${DASH}${path}`, { waitUntil: 'networkidle0' });
      ok(!page.url().includes('/login') && expect.test(await page.evaluate(() => document.body.innerText)), `${path} opens for the demo admin`);
    }
    await page.reload({ waitUntil: 'networkidle0' });
    ok(!page.url().includes('/login'), 'the session survives a reload');
    ok(consoleErrors.length === 0, 'no browser errors', consoleErrors.join(' | '));
    await ctx.close();
  }

  step('4. The existing owner login still works (nothing else was changed)');
  {
    const { ctx, page } = await freshPage();
    await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
    await fill(page, env.SUPER_ADMIN_EMAIL, env.SUPER_ADMIN_PASSWORD);
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0', timeout: 30000 }), page.click('button[type="submit"]')]);
    ok(!page.url().includes('/login'), 'the owner account signs in as before');
    await ctx.close();
  }

  console.log(`\nAdmin login check passed (${checks} checks). Screenshots: storage/e2e/audit/login-*.png`);
} catch (e) {
  console.error(`\n${e.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
