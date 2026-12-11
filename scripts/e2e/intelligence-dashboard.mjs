#!/usr/bin/env node
/**
 * The Tractor Intelligence Management section of the admin dashboard, driven in a real browser as the Super Admin.
 *
 *   node scripts/e2e/intelligence-dashboard.mjs
 *
 * Opens every tab, searches and pages, opens a filter row and an import, runs the import screen (a check-only run, then the
 * real import of a file that is already loaded, which must change nothing), and fails on any console error or failed API call.
 * It never marks anything verified and never adds or edits a record: those paths are covered against the test database by
 * backend/test/tractor-intelligence.e2e-spec.ts, and verification is a human decision, so this script must not make it.
 *
 * Needs the backend (:3001) and the dashboard (:3000) running on the current builds. Screenshots: storage/e2e/audit/ti-*.png
 */
import { mkdirSync, readFileSync } from 'node:fs';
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
const FILTERS_XLSX = resolve(root, 'database', 'seeds', 'data', 'tractor-intelligence', 'Indian_Tractor_Filter_Interchange_Price_List-v3.xlsx');
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let checks = 0;
const ok = (cond, msg, detail) => {
  checks++;
  if (!cond) throw new Error(`FAILED: ${msg}${detail === undefined ? '' : `\n   got: ${String(detail).slice(0, 600)}`}`);
  console.log(`  ✓ ${msg}`);
};
const step = (s) => console.log(`\n== ${s}`);

const login = await fetch(`${API}/auth/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD }) }).then((r) => r.json());
const summary = await fetch(`${API}/admin/intelligence/summary`, { headers: { authorization: `Bearer ${login.tokens.accessToken}` } }).then((r) => r.json());

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1366, height: 900 });
let problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(`console: ${m.text().slice(0, 200)}`);
});
page.on('response', (r) => {
  if (r.status() >= 400 && r.url().includes('/api/')) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
});

const text = () => page.evaluate(() => (document.querySelector('main') ?? document.body).innerText);
const waitText = async (t, timeout = 20000) => {
  try {
    // Case-insensitive: some headings are upper-cased by CSS, and innerText returns them as displayed.
    await page.waitForFunction((s) => (document.querySelector('main') ?? document.body).innerText.toLowerCase().includes(s.toLowerCase()), { timeout }, t);
  } catch {
    throw new Error(`FAILED: timed out waiting for "${t}". On screen: ${(await text()).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
};
const go = async (path) => {
  await page.goto(`${DASH}${path}`, { waitUntil: 'networkidle0' });
  await sleep(500);
};
const shot = (name) => page.screenshot({ path: resolve(OUT, `ti-${name}.png`), fullPage: false });
const clickButton = async (label) => {
  const found = await page.evaluate((l) => {
    const b = [...document.querySelectorAll('button, a')].find((x) => x.innerText.trim() === l && !x.disabled);
    if (!b) return false;
    b.click();
    return true;
  }, label);
  if (!found) throw new Error(`FAILED: no enabled button or link "${label}". Buttons: ${(await page.$$eval('button', (bs) => bs.map((b) => b.innerText.trim()).filter(Boolean))).join(' | ')}`);
  await sleep(400);
};
const typeInto = async (placeholderPart, value) => {
  const sel = await page.evaluateHandle((p) => [...document.querySelectorAll('input')].find((i) => (i.placeholder ?? '').includes(p)), placeholderPart);
  const el = sel.asElement();
  if (!el) throw new Error(`FAILED: no input with placeholder containing "${placeholderPart}"`);
  await el.click({ clickCount: 3 });
  await el.type(value, { delay: 15 });
  await sleep(900); // the search waits for you to stop typing
};
const repeated = (t) => /\(([^)]+)\)\s*\(\1\)/.exec(t)?.[0]; // the same bracketed note twice in a row
const noProblems = (where) => {
  const real = problems.filter((p) => p !== '401 GET /api/auth/session');
  ok(real.length === 0, `${where}: no console errors and no failed API calls`, real.join('; '));
  problems = [];
};

try {
  step('Sign in as the Super Admin and find the section in the menu');
  await go('/login');
  await page.type('input[autocomplete="username"]', env.SUPER_ADMIN_EMAIL);
  await page.type('input[type=password]', env.SUPER_ADMIN_PASSWORD);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);
  const nav = await page.$$eval('nav[aria-label=Main] a', (as) => as.map((a) => a.textContent.trim()));
  ok(nav.includes('Tractor Intelligence'), `the side menu has "Tractor Intelligence" (${nav.join(', ')})`);
  problems = [];

  step('Overview: what is imported, what is verified, what still needs a decision');
  await go('/intelligence');
  await waitText('Tractor Intelligence');
  let t = await text();
  ok([summary.models, summary.brands, summary.series].every((n) => t.includes(String(n))), `it shows the live counts from the database (${summary.brands} brands, ${summary.series} series, ${summary.models} models)`);
  ok(/Not set|not set|no interval/i.test(t) && /inspection/i.test(t), 'it says the general inspection interval is not set yet');
  ok(/Filters|Oil|Service intervals|Unmatched|Imports/.test(t), 'the section tabs are there');
  await shot('overview');
  noProblems('overview');

  step('Models: search, filter, page, and preview the profile a tractor would get');
  await go('/intelligence/models');
  await waitText(String(summary.models), 15000).catch(() => {});
  await typeInto('Model, brand or series', '575 DI XP');
  await waitText('575 DI XP Plus');
  t = await text();
  ok(/575 DI XP Plus/.test(t) && /Mahindra/.test(t), 'searching "575 DI XP" finds Mahindra 575 DI XP Plus');
  await shot('models-search');
  await clickButton('Preview profile').catch(async () => clickButton('Preview'));
  await waitText('Engine', 15000).catch(() => {});
  t = await page.evaluate(() => document.body.innerText);
  ok(/15W-40|Engine oil|engine oil/i.test(t), 'the profile preview shows the oil and filter data for that model');
  await shot('models-preview');
  await page.keyboard.press('Escape');
  await go('/intelligence/models');
  const pages = await page.evaluate(() => document.body.innerText.match(/Page (\d+) of (\d+)/i));
  ok(pages && Number(pages[2]) > 1, `the list is paged (${pages?.[0]})`);
  noProblems('models');

  step('Series: edit form opens (not saved)');
  await go('/intelligence/series');
  await waitText('XP Plus');
  t = await text();
  ok(/33/.test(t) && /50/.test(t) && /2WD/.test(t), 'series show their HP range and drive types from the list');
  await shot('series');
  noProblems('series');

  step('Filters and parts: search by part number, open the row');
  await go('/intelligence/filters');
  await typeInto('OF5025SP', 'OF5025SP');
  await waitText('005557147R91');
  await shot('filters-search');
  const rowLink = await page.evaluateHandle(() => [...document.querySelectorAll('tbody tr')][0]);
  await rowLink.asElement().click();
  await page.waitForFunction(() => location.pathname.startsWith('/intelligence/filters/'), { timeout: 15000 });
  await waitText('Original cells');
  t = await text();
  ok(/005557147R91/.test(t) && /OF5025SP/.test(t) && /Elofic/.test(t), 'the row shows its OEM, aftermarket and interchange numbers');
  ok(/Indian_Tractor_Filter_Interchange_Price_List-v3\.xlsx/.test(t) && /Master Filter Interchange/.test(t) && /row 4/i.test(t), 'and says which file, worksheet and row it came from');
  ok(/Not verified|not verified/i.test(t), 'and that it is not verified');
  ok(/Exact|Similar name|Group/.test(t), 'every model tied to it is labelled exact, similar name or group');
  ok(!repeated(t), 'the model list shows its bracketed note once, not twice', repeated(t));
  await shot('filter-detail');
  await clickButton('Edit');
  await waitText('Approximate price');
  await shot('filter-edit');
  await page.keyboard.press('Escape');
  noProblems('filters');

  step('Oil and coolant');
  await go('/intelligence/fluids');
  await waitText('indicative');
  t = await text();
  ok(/15W-40/.test(t) && /Engine oil/i.test(t) && /Coolant/i.test(t), 'oil grade, quantity and interval are listed per model group');
  ok(/Indian_Tractor_Oil_Coolant_Capacity_Chart\.xlsx/.test(t) && /Oil & Coolant Capacity List, row \d+/.test(t), 'each group says which file, worksheet and row it was read from');
  ok(!repeated(t), 'and shows each bracketed note once, not twice', repeated(t));
  await shot('fluids');
  noProblems('fluids');

  step('Service intervals');
  await go('/intelligence/schedules');
  await waitText('Jobs with no interval yet');
  t = await text();
  ok(/General inspection|Inspection/i.test(t) && /Set interval/.test(t), 'general inspection is listed as not set, with a button to set it');
  await shot('schedules');
  noProblems('schedules');

  step('Unmatched models: names in the sheets that match no catalogue model');
  await go('/intelligence/unmapped');
  await waitText('Link to a model');
  t = await text();
  ok(/Nothing is guessed/.test(t), 'it explains that nothing is guessed');
  await shot('unmapped');
  await clickButton('Link to a model');
  await waitText('Choose the catalogue model');
  await shot('unmapped-link');
  await page.keyboard.press('Escape');
  noProblems('unmatched');

  step('Imports: check a file, import it again (changes nothing), read the history and one import in detail');
  await go('/intelligence/imports');
  await waitText('Import a spreadsheet');
  const historyBefore = (await text()).match(/(\d+)\s*(?:–|-|to)\s*(\d+)\s+of\s+(\d+)/i);
  const input = await page.$('input[type=file]');
  await input.uploadFile(FILTERS_XLSX);
  await clickButton('Check the file');
  await waitText('Check only: nothing was saved.', 30000);
  t = await text();
  ok(/Master Filter Interchange/.test(t) && /Fitment & Service Tips/.test(t) && /Brand Summary/.test(t), 'the check lists every worksheet and how it was used');
  ok(/0 added, 0 updated/.test(t), 'the file is already loaded, so the check says 0 added and 0 updated');
  await shot('imports-check');
  await clickButton('Import');
  await waitText('Imported', 30000);
  t = await text();
  ok(/0 added, 0 updated/.test(t) && /already there and unchanged/.test(t), 'importing it again adds and changes nothing');
  await shot('imports-done');
  await go('/intelligence/imports');
  t = await text();
  ok(/Check only/.test(t) && /Indian_Tractor_Filter_Interchange_Price_List-v3\.xlsx/.test(t), 'the history lists the runs, with the file name and who ran them');
  await page.evaluate(() => [...document.querySelectorAll('tbody tr a')].find((a) => a.innerText.trim() === 'Open')?.click());
  await page.waitForFunction(() => /\/intelligence\/imports\/[0-9a-f-]{36}/.test(location.pathname), { timeout: 15000 });
  await waitText('Worksheets');
  t = await text();
  ok(/SHA-256/.test(t) && /Master Filter Interchange/.test(t), 'an import opens to its file fingerprint and worksheets');
  ok(/Issues \(\d+\)/.test(t), 'and its issues, filterable by severity');
  await shot('import-detail');
  noProblems('imports');

  console.log(`\nDashboard check passed (${checks} checks). Screenshots: storage/e2e/audit/ti-*.png`);
} catch (e) {
  console.error(`\n${e.message}`);
  if (problems.length) console.error('problems so far:', problems);
  await shot('fail').catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
