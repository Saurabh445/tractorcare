/**
 * Drives a real Android app on the emulator (or a phone on USB) the way a person does: taps, typing and swipes sent with
 * `adb`, and what is on screen read from the accessibility tree with `uiautomator dump`. It has the same small interface as
 * flutter-driver.mjs (has, waitFor, click, typeInto, scrollToText, shot), so the journeys read the same.
 *
 *   ADB_PATH      adb executable (default: the SDK on D:)
 *   ANDROID_SERIAL  which device, when more than one is connected
 *
 * Flutter shows its labels in `content-desc` (and the typed text of a box in `text`). Only what is built near the screen is
 * in the tree, like in the browser build, so scrollToText() swipes until the text is comfortably on screen.
 * Text is typed with `input text`, which sends plain ASCII: keep apostrophes, quotes, & and | out of what is typed.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SHOTS = resolve(root, 'storage', 'e2e', 'android');
const ADB = process.env.ADB_PATH ?? 'D:/Android/Sdk/platform-tools/adb.exe';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function adb(...args) {
  return execFileSync(ADB, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}
const unxml = (s) =>
  s
    .replace(/&#10;/g, '\n')
    .replace(/&#13;/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** One accessibility node: its words, where it is, and what kind of thing it is. */
function parseNodes(xml) {
  const nodes = [];
  for (const tag of xml.match(/<node [^>]*>/g) ?? []) {
    const attr = (name) => {
      const m = tag.match(new RegExp(`${name}="([^"]*)"`));
      return m ? unxml(m[1]) : '';
    };
    const b = attr('bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (!b) continue;
    const [l, t, r, bt] = b.slice(1).map(Number);
    const text = attr('text');
    const desc = attr('content-desc');
    const hint = attr('hint'); // a text box's own label ("Year made (optional)"), which is how a box is told apart from the others
    nodes.push({
      text,
      desc,
      hint,
      label: [desc, text, hint].filter(Boolean).join(' ').trim(),
      cls: attr('class'),
      clickable: attr('clickable') === 'true',
      enabled: attr('enabled') !== 'false',
      bounds: { l, t, r, b: bt },
      cx: Math.round((l + r) / 2),
      cy: Math.round((t + bt) / 2),
      area: Math.max(0, r - l) * Math.max(0, bt - t),
    });
  }
  return nodes;
}

export function openAndroid({ screen = { width: 1080, height: 2400 } } = {}) {
  mkdirSync(SHOTS, { recursive: true });
  const api = {
    sleep,
    adb,

    /** Reads the screen. A first dump right after launch can be empty while Flutter turns its accessibility tree on, so retry. */
    async dump(tries = 4) {
      for (let i = 0; i < tries; i++) {
        try {
          adb('shell', 'uiautomator', 'dump', '/sdcard/tc-ui.xml');
          const nodes = parseNodes(adb('exec-out', 'cat', '/sdcard/tc-ui.xml'));
          if (nodes.some((n) => n.label)) return nodes;
        } catch {
          /* the dump can fail while the app redraws: try again */
        }
        await sleep(700);
      }
      return [];
    },
    async nodes() {
      return api.dump();
    },
    texts: async () => (await api.dump()).map((n) => n.label).filter(Boolean),
    has: async (text) => (await api.texts()).some((t) => t.includes(text)),

    async waitFor(text, timeout = 20000) {
      const end = Date.now() + timeout;
      let last = [];
      while (Date.now() < end) {
        last = await api.texts();
        if (last.some((t) => t.includes(text))) return true;
        await sleep(400);
      }
      throw new Error(`Timed out waiting for "${text}". On screen: ${last.slice(0, 25).map((t) => t.replace(/\n/g, ' / ').slice(0, 60)).join(' | ')}`);
    },

    tap(x, y) {
      adb('shell', 'input', 'tap', String(x), String(y));
    },

    /** Taps the innermost thing whose words contain `text` (an exact match wins over a longer one). */
    async click(text, { nth = 0, timeout = 20000 } = {}) {
      const end = Date.now() + timeout;
      let nodes = [];
      while (Date.now() < end) {
        nodes = (await api.dump()).filter((n) => n.label.includes(text) && n.area > 0 && n.enabled);
        if (nodes.length) break;
        await sleep(400);
      }
      if (!nodes.length) throw new Error(`Cannot tap "${text}": not on screen. On screen: ${(await api.texts()).slice(0, 18).map((t) => t.replace(/\n/g, ' / ').slice(0, 50)).join(' | ')}`);
      // A tappable thing beats plain text that happens to contain the words (a card, not the line of text inside a notice).
      const rank = (n) => (n.clickable ? 0 : 2) + (n.label === text ? 0 : 1);
      nodes.sort((p, q) => rank(p) - rank(q) || p.area - q.area);
      const n = nodes[nth] ?? nodes[0];
      api.tap(n.cx, n.cy);
      await sleep(900);
    },

    /**
     * Types into a text box, replacing what is in it. `which` is the box's number on screen (top to bottom, then left to
     * right) or, better, part of its label ("Registration number"), which does not change when the keyboard moves the page.
     */
    async typeInto(which, value) {
      const end = Date.now() + 15000;
      let boxes = [];
      let box;
      while (Date.now() < end) {
        boxes = (await api.dump())
          .filter((n) => /EditText/.test(n.cls) && n.area > 0)
          .sort((p, q) => p.bounds.t - q.bounds.t || p.bounds.l - q.bounds.l);
        box = typeof which === 'string' ? boxes.find((n) => n.hint.includes(which)) : boxes[which];
        if (box) break;
        await sleep(400);
      }
      if (!box) throw new Error(`No text box ${JSON.stringify(which)} on screen (boxes: ${boxes.map((n) => n.hint || '?').join(', ')}). On screen: ${(await api.texts()).slice(0, 18).map((t) => t.slice(0, 40)).join(' | ')}`);
      api.tap(box.cx, box.cy);
      await sleep(500);
      adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END');
      adb('shell', 'input', 'keyevent', ...Array(60).fill('KEYCODE_DEL'));
      if (value) adb('shell', 'input', 'text', `'${String(value).replace(/ /g, '%s')}'`);
      await sleep(500);
    },
    async typeIntoLast(value) {
      const boxes = (await api.dump()).filter((n) => /EditText/.test(n.cls) && n.area > 0);
      if (!boxes.length) throw new Error('No text box on screen.');
      return api.typeInto(boxes.length - 1, value);
    },

    /** Swipes the page: a positive `px` moves further down the page. */
    async scrollDown(px = 700) {
      const x = Math.round(screen.width / 2);
      const mid = Math.round(screen.height * 0.55);
      const half = Math.min(Math.round(Math.abs(px) / 2), Math.round(screen.height * 0.3));
      const [from, to] = px >= 0 ? [mid + half, mid - half] : [mid - half, mid + half];
      adb('shell', 'input', 'swipe', String(x), String(from), String(x), String(to), '350');
      await sleep(700);
    },

    /** Swipes until `text` is comfortably on screen (clear of the bars at the top and bottom). */
    async scrollToText(text, { max = 24 } = {}) {
      const top = 260;
      const bottom = screen.height - 380;
      let lastTop = null;
      for (let i = 0; i < max; i++) {
        const hit = (await api.dump()).filter((n) => n.label.includes(text) && n.area > 0).sort((p, q) => p.area - q.area)[0];
        if (hit && hit.bounds.t > top && hit.bounds.b < bottom) return;
        // It did not move since the last swipe: the page has no more room, so this is as visible as it will get. Fine, as long as it is on the screen.
        if (hit && lastTop === hit.bounds.t && hit.bounds.t > top && hit.bounds.b <= screen.height - 60) return;
        lastTop = hit ? hit.bounds.t : null;
        if (hit && hit.bounds.b >= bottom) await api.scrollDown(Math.min(900, hit.bounds.t - top));
        else if (hit && hit.bounds.t <= top) await api.scrollDown(-500);
        else await api.scrollDown(i < max / 2 ? 700 : -1400);
      }
      throw new Error(`Never found "${text}" on screen while scrolling. On screen: ${(await api.texts()).slice(0, 18).map((t) => t.slice(0, 40)).join(' | ')}`);
    },

    async keyboardShown() {
      return /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'));
    },
    /** Closes the on-screen keyboard if it is open (Back would otherwise leave the screen). */
    async hideKeyboard() {
      if (await api.keyboardShown()) {
        adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
        await sleep(500);
      }
    },
    back() {
      adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    },

    launch(pkg) {
      adb('shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1');
    },
    stop(pkg) {
      adb('shell', 'am', 'force-stop', pkg);
    },
    clearData(pkg) {
      adb('shell', 'pm', 'clear', pkg);
    },
    install(apk) {
      return adb('install', '-r', apk);
    },
    /** Any crash or Dart error the app logged since `clearLog()`. */
    clearLog() {
      adb('logcat', '-c');
    },
    problems(pkg) {
      const log = adb('logcat', '-d', '-s', 'flutter:E', 'AndroidRuntime:E');
      return log
        .split('\n')
        .filter((l) => l.trim() && (!pkg || l.includes(pkg) || /flutter|AndroidRuntime/.test(l)))
        .slice(0, 20);
    },

    shot(name) {
      const png = execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 });
      writeFileSync(resolve(SHOTS, `${name}.png`), png);
    },
  };
  return api;
}
