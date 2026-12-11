// Screenshots of the animated sign-in scene in both web apps: two frames each on a phone, one on a wide screen.
// Usage: node scripts/e2e/login-scene-shots.mjs   (apps served on :5001 and :5002)
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../../storage/e2e/shots');
mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (const [name, port] of [['customer', 5001], ['mechanic', 5002]]) {
    for (const [label, vp] of [['phone', { width: 390, height: 844, deviceScaleFactor: 2 }], ['small', { width: 360, height: 640, deviceScaleFactor: 2 }], ['wide', { width: 1280, height: 800 }]]) {
      const page = await browser.newPage();
      await page.setViewport(vp);
      await page.goto(`http://localhost:${port}/`, { waitUntil: 'networkidle0' });
      await wait(4000);
      await page.screenshot({ path: `${out}/scene-${name}-${label}-a.png` });
      if (label === 'phone') { await wait(3000); await page.screenshot({ path: `${out}/scene-${name}-${label}-b.png` }); }
      await page.close();
    }
  }
  console.log('Screenshots:', `${out}/scene-*.png`);
} finally {
  await browser.close();
}
