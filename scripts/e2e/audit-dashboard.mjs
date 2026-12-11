#!/usr/bin/env node
/**
 * Visual and functional audit of the admin dashboard: signs in, opens every menu section at desktop and tablet size, and
 * records for each page: console errors, failed API calls, how much text it shows, whether it says "No ... yet" (empty),
 * the buttons it offers, and a screenshot in storage/e2e/audit/.
 *
 *   node scripts/e2e/audit-dashboard.mjs
 *
 * Read-only: it never clicks a button. Needs the backend (:3001) and the dashboard (:3000) running.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import puppeteer from 'puppeteer-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const DASH = process.env.DASHBOARD_URL ?? 'http://127.0.0.1:3000';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = resolve(root, 'storage', 'e2e', 'audit');
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
let problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(`console: ${m.text().slice(0, 160)}`);
});
page.on('response', (r) => {
  if (r.status() >= 400 && r.url().includes('/api/')) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
});

const report = [];
try {
  await page.setViewport({ width: 1366, height: 850 });
  await page.goto(`${DASH}/login`, { waitUntil: 'networkidle0' });
  await page.type('input[autocomplete="username"]', env.SUPER_ADMIN_EMAIL);
  await page.type('input[type=password]', env.SUPER_ADMIN_PASSWORD);
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('button[type=submit]')]);

  const links = await page.$$eval('nav[aria-label=Main] a', (as) => as.map((a) => ({ href: a.getAttribute('href'), label: a.textContent.trim() })));
  for (const { href, label } of links) {
    for (const [size, w, h] of [['desktop', 1366, 850], ['tablet', 820, 1100]]) {
      problems = [];
      await page.setViewport({ width: w, height: h });
      await page.goto(`${DASH}${href}`, { waitUntil: 'networkidle0' });
      await new Promise((r) => setTimeout(r, 700));
      const info = await page.evaluate(() => {
        const main = document.querySelector('main') ?? document.body;
        const text = main.innerText.trim();
        return {
          chars: text.length,
          empty: /\b(no|nothing)\b[^.\n]{0,40}\b(yet|found)\b/i.test(text),
          buttons: [...main.querySelectorAll('button, a[role=button]')].map((b) => b.innerText.trim()).filter(Boolean).slice(0, 12),
          tables: main.querySelectorAll('table').length,
          rows: main.querySelectorAll('tbody tr').length,
          images: [...main.querySelectorAll('img')].length,
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
          comingSoon: /coming soon|not implemented|todo|lorem ipsum/i.test(text),
        };
      });
      const file = `${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${size}.png`;
      await page.screenshot({ path: resolve(OUT, file) });
      report.push({ section: label, href, size, ...info, problems: [...problems], file });
      console.log(`${size.padEnd(8)} ${label.padEnd(20)} chars=${String(info.chars).padStart(5)} rows=${String(info.rows).padStart(3)} imgs=${info.images} ${info.empty ? 'EMPTY ' : ''}${info.overflowX ? 'H-SCROLL ' : ''}${info.comingSoon ? 'PLACEHOLDER ' : ''}${problems.length ? `PROBLEMS: ${problems.join('; ')}` : ''}`);
    }
  }
  writeFileSync(resolve(OUT, 'report.json'), JSON.stringify(report, null, 1));
} finally {
  await browser.close();
}
