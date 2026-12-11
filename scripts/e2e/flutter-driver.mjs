/**
 * Drives a Flutter *web* build in headless Chrome through its accessibility (semantics) tree, the way a screen reader
 * sees the app. Used by journey.mjs. Needs `puppeteer-core` (a devDependency of the repo) and Chrome.
 *
 *   CHROME_PATH   Chrome/Edge executable (default: the usual Windows install path)
 *
 * Browser storage is kept between runs in storage/e2e/profiles/<name> so a signed-in app stays signed in. That matters:
 * the backend only sends 5 sign-in codes per phone per hour (a protection we leave switched on).
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SHOTS = resolve(root, 'storage', 'e2e', 'shots');
const PROFILES = resolve(root, 'storage', 'e2e', 'profiles');
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openApp(url, { width = 390, height = 844, profile, apiOrigin = 'http://localhost:3001' } = {}) {
  mkdirSync(SHOTS, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox'],
    ...(profile ? { userDataDir: resolve(PROFILES, profile) } : {}),
  });
  await browser.defaultBrowserContext().overridePermissions(new URL(url).origin, ['geolocation']);
  const page = await browser.newPage();
  await page.setBypassServiceWorker(true); // always run the newest build, never a cached one
  await page.setCacheEnabled(false);
  await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: false });
  await page.setGeolocation({ latitude: 26.92, longitude: 75.8 });

  /** Anything the browser or the API complained about, for the final report. */
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource')) problems.push(`console: ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().startsWith(apiOrigin)) problems.push(`${r.status()} ${r.request().method()} ${r.url().replace(apiOrigin, '')}`);
  });

  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForSelector('flt-semantics-placeholder', { timeout: 30000 });
  await page.evaluate(() => document.querySelector('flt-semantics-placeholder')?.click());
  await page.waitForSelector('flt-semantics', { timeout: 30000 });
  await sleep(800);

  const api = {
    browser,
    page,
    problems,
    sleep,

    /** All semantic labels currently in the tree (the text on screen). */
    texts: () => page.evaluate(() => [...document.querySelectorAll('flt-semantics')].map((n) => (n.getAttribute('aria-label') || n.textContent || '').trim()).filter(Boolean)),
    has: async (text) => (await api.texts()).some((t) => t.includes(text)),

    async waitFor(text, timeout = 15000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        if (await api.has(text)) return true;
        await sleep(300);
      }
      throw new Error(`Timed out waiting for "${text}". On screen: ${(await api.texts()).slice(0, 25).join(' | ')}`);
    },

    /** Clicks the smallest visible element whose text contains `text` (the innermost match, not a container). */
    async click(text, { nth = 0 } = {}) {
      await api.waitFor(text);
      const box = await page.evaluate(
        (t, n) => {
          const hits = [...document.querySelectorAll('flt-semantics')]
            .filter((x) => ((x.getAttribute('aria-label') || '') + ' ' + (x.textContent || '')).includes(t) && x.getBoundingClientRect().width > 0)
            .map((x) => x.getBoundingClientRect())
            .sort((p, q) => p.width * p.height - q.width * q.height);
          const r = hits[n] ?? hits[0];
          return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
        },
        text,
        nth,
      );
      if (!box) throw new Error(`Cannot click "${text}": no visible element. On screen: ${(await api.texts()).slice(0, 15).join(' | ')}`);
      await page.mouse.click(box.x, box.y);
      await sleep(600);
    },

    /** Types into the n-th text field on screen, top to bottom. */
    async typeInto(index, value) {
      const box = await page.evaluate((i) => {
        const fields = [...document.querySelectorAll('flt-semantics input, flt-semantics textarea')]
          .filter((e) => e.getBoundingClientRect().width > 0)
          .sort((p, q) => p.getBoundingClientRect().y - q.getBoundingClientRect().y);
        const r = fields[i]?.getBoundingClientRect();
        return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
      }, index);
      if (!box) throw new Error(`No text field #${index} on screen. On screen: ${(await api.texts()).slice(0, 20).join(' | ')}`);
      await page.mouse.click(box.x, box.y);
      await sleep(300);
      await page.keyboard.down('Control');
      await page.keyboard.press('KeyA');
      await page.keyboard.up('Control');
      await page.keyboard.type(value, { delay: 20 });
      await sleep(300);
    },

    /** Types into the lowest text field on screen (the one nearest the bottom). */
    async typeIntoLast(value) {
      const n = await page.evaluate(() => [...document.querySelectorAll('flt-semantics input, flt-semantics textarea')].filter((e) => e.getBoundingClientRect().width > 0).length);
      if (n === 0) throw new Error(`No text field on screen. On screen: ${(await api.texts()).slice(0, 20).join(' | ')}`);
      return api.typeInto(n - 1, value);
    },

    async scrollDown(px = 400) {
      await page.mouse.move(195, 500);
      await page.mouse.wheel({ deltaY: px });
      await sleep(500);
    },
    /**
     * Scrolls until `text` is on screen. Flutter only builds what is near the viewport, so an item that is off screen is
     * not in the semantics tree at all: this starts from the top and goes down, so it also finds items above the viewport.
     */
    async scrollToText(text, { max = 24, step = 350 } = {}) {
      const viewportHeight = page.viewport()?.height ?? 844;
      const rectOf = () =>
        page.evaluate((t) => {
          const hits = [...document.querySelectorAll('flt-semantics')]
            .filter((x) => ((x.getAttribute('aria-label') || '') + ' ' + (x.textContent || '')).includes(t) && x.getBoundingClientRect().width > 0)
            .map((x) => x.getBoundingClientRect())
            .sort((p, q) => p.width * p.height - q.width * q.height);
          return hits[0] ? { y: hits[0].y, h: hits[0].height } : null;
        }, text);
      if (!(await rectOf())) await api.scrollDown(-20000); // not built yet: start from the top and come down
      for (let i = 0; i < max; i++) {
        const r = await rectOf();
        // Built is not the same as on screen: wait until it is comfortably inside the viewport so a tap will land on it.
        if (r && r.y > 80 && r.y + r.h < viewportHeight - 80) return;
        await api.scrollDown(r ? Math.round(r.y - viewportHeight * 0.45) : step);
      }
      throw new Error(`Never found "${text}" on screen while scrolling. On screen: ${(await api.texts()).slice(0, 20).join(' | ')}`);
    },
    shot: (name) => page.screenshot({ path: resolve(SHOTS, `${name}.png`) }),
    close: () => browser.close(),
  };
  return api;
}
