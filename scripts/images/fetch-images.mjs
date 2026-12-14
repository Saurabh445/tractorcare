#!/usr/bin/env node
/**
 * Downloads the platform's openly licensed photographs from Wikimedia Commons, records each one's author, licence and
 * source page, and writes optimised copies for the three interfaces:
 *
 *   packages/tractor_core/assets/images/<id>.jpg        (customer + mechanic apps)
 *   apps/admin_dashboard/public/images/<id>.jpg          (admin dashboard)
 *   packages/design_system/images/credits.json           (the credits every interface shows)
 *
 *   node scripts/images/fetch-images.mjs
 *
 * Only openly licensed files (CC0 / public domain / CC BY / CC BY-SA) are accepted: the script refuses anything else.
 * The resized copies are adaptations, so CC BY-SA ones stay under the same licence (recorded in credits.json).
 * Needs `curl` and the `sharp` package (already installed in the repo).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sharp = createRequire(join(root, 'package.json'))('sharp');
const UA = 'TractorMitraImageFetch/1.0 (openly licensed images; attribution recorded)';

/** id -> [Commons file, what it shows, where it is used, output width, crop focus] */
const IMAGES = {
  'hero-field': ['File:A Farmer Cultivating In Punjab.jpg', 'A tractor cultivating a field in Punjab', 'Admin dashboard welcome banner', 1600, 'attention'],
  'hero-plough': ['File:Field ploughing by tractor.jpg', 'A tractor ploughing a dry field', 'Customer app sign-in', 1200, 'attention'],
  'tractor-red': ['File:TRACTOR.jpg', 'A red Mahindra tractor parked on a farm', 'Customer app home banner', 1200, 'attention'],
  'workshop': ['File:A Faulty Tractor in the Mechanical Workshop for Repair.jpg', 'A tractor in a workshop for repair', 'Admin dashboard sign-in', 1600, 'attention'],
  'mechanic': ['File:India, Mumbai, artisan mechanic.jpg', 'A mechanic at work in his Mumbai workshop', 'Mechanic app sign-in', 1200, 'attention'],
  'service-servicing': ['File:Swaraj 735 FE.jpg', 'A Swaraj 735 FE tractor', 'Customer app: Servicing', 800, 'attention'],
  'service-repair': ['File:Worker repairing a large tractor tire in a farm workshop during the afternoon.jpg', 'A worker repairing a tractor tyre in a farm workshop', 'Customer app: Repair', 800, 'attention'],
  'service-parts': ['File:Engine oil filter cutaway.JPG', 'An engine oil filter, cut open', 'Customer app: Spare parts; mechanic parts finder', 800, 'centre'],
  'service-oil': ['File:Auto mechanic checking oil at home closeup. (51727929152).jpg', 'Checking the engine oil with the dipstick', 'Customer app: Oil & lubricants', 800, 'attention'],
  'service-other': ['File:Mahindra Arjun tractor with trailer.JPG', 'A Mahindra Arjun tractor pulling a loaded trailer', 'Customer app: Other work', 800, 'attention'],
  'tools': ['File:Mechanic tools and worn vehicle parts arranged on a stained workshop floor during repair work.jpg', 'Spanners and worn parts on a workshop floor', 'Mechanic app home banner', 1200, 'centre'],
  'engine': ['File:John Deere 3350 tractor cut engine angle.JPG', 'A cut-away tractor engine', 'Mechanic app: Tractor details', 1200, 'attention'],
};

const OPEN = /^(CC0|Public domain|CC BY(-SA)? [0-9.]+)$/i;
// Downloads are cached between runs so a retry after a rate limit does not fetch everything again.
const work = join(tmpdir(), 'tractorcare-image-cache');
mkdirSync(work, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const curl = (url, out) => execFileSync('curl', ['-sSfL', '-m', '120', '-A', UA, ...(out ? ['-o', out] : []), url], { maxBuffer: 1e8 });
const strip = (html) => String(html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const api = new URL('https://commons.wikimedia.org/w/api.php');
Object.entries({
  action: 'query', format: 'json', titles: Object.values(IMAGES).map((v) => v[0]).join('|'),
  prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '2000',
}).forEach(([k, v]) => api.searchParams.set(k, v));
const reply = JSON.parse(curl(api.toString()).toString());
const normal = Object.fromEntries((reply.query.normalized ?? []).map((n) => [n.from, n.to]));
const pages = Object.fromEntries(Object.values(reply.query.pages).map((p) => [p.title, p]));

const outApp = join(root, 'packages', 'tractor_core', 'assets', 'images');
const outWeb = join(root, 'apps', 'admin_dashboard', 'public', 'images');
mkdirSync(outApp, { recursive: true });
mkdirSync(outWeb, { recursive: true });

const credits = [];
for (const [id, [title, shows, usedIn, width, position]] of Object.entries(IMAGES)) {
  const page = pages[normal[title] ?? title];
  const info = page?.imageinfo?.[0];
  if (!info) throw new Error(`${title}: not found on Commons`);
  const meta = info.extmetadata ?? {};
  const licence = strip(meta.LicenseShortName?.value);
  if (!OPEN.test(licence)) throw new Error(`${title}: licence "${licence}" is not an accepted open licence`);
  const raw = join(work, `${id}.src`);
  for (let attempt = 1; !existsSync(raw); attempt++) {
    try {
      curl(info.thumburl ?? info.url, raw);
    } catch (e) {
      if (attempt >= 6) throw e;
      console.log(`${id}: busy, waiting (${attempt})`);
      await sleep(15000 * attempt);
    }
  }
  await sleep(3000); // be polite to the image servers
  const height = Math.round(width * 0.625); // one consistent 16:10 crop for every photo
  const jpg = await sharp(raw).rotate().resize(width, height, { fit: 'cover', position: position === 'centre' ? 'centre' : sharp.strategy.attention })
    .jpeg({ quality: 76, mozjpeg: true, progressive: true }).toBuffer();
  writeFileSync(join(outApp, `${id}.jpg`), jpg);
  writeFileSync(join(outWeb, `${id}.jpg`), jpg);
  credits.push({
    id, shows, usedIn, file: title.replace(/^File:/, ''),
    author: strip(meta.Artist?.value) || 'Unknown', licence, licenceUrl: meta.LicenseUrl?.value ?? null,
    source: info.descriptionurl, changes: `Cropped to 16:10 and resized to ${width}x${height}`,
  });
  console.log(`${id}: ${licence} by ${credits.at(-1).author} (${Math.round(jpg.length / 1024)} KB)`);
}
const creditsFile = join(root, 'packages', 'design_system', 'images', 'credits.json');
mkdirSync(dirname(creditsFile), { recursive: true });
const json = JSON.stringify({ $comment: 'Generated by scripts/images/fetch-images.mjs. Every photograph shown by the three interfaces, with its author and licence.', images: credits }, null, 2) + '\n';
writeFileSync(creditsFile, json);
// The apps and the dashboard read their own copy (a Flutter package and a Next.js app cannot reach outside themselves).
writeFileSync(join(outApp, 'credits.json'), json);
writeFileSync(join(root, 'apps', 'admin_dashboard', 'lib', 'image-credits.json'), json);
console.log(`wrote ${credits.length} images and credits.json`);
