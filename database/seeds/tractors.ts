import { readFile } from 'node:fs/promises';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../backend/src/generated/prisma/client.js';
import { importTractorDataset, parseDataset, type ImportMode } from '../../backend/src/modules/tractors/tractor-import.js';

/**
 * `npm run db:seed:tractors [-- --file path.json] [--refresh-unverified]`
 *
 * Loads the tractor catalogue (brands, models, variants, specifications) from a JSON file, by default
 * database/seeds/data/tractors-india.json. Safe to repeat: it only adds what is missing, never deletes, and never
 * touches a specification a person has verified. Specifications it creates are UNVERIFIED, except entries that say
 * `verified: true` together with their `sourceUrl` and `checkedOn` (see data/tractors-verified.json): those replace the
 * specification wholesale with only what the manufacturer's page states.
 * `--refresh-unverified` also overwrites specifications nobody has verified yet.
 */
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is not set. Run through "npm run db:seed:tractors" so the root .env is loaded.');
  process.exit(1);
}
const args = process.argv.slice(2);
const fileFlag = args.indexOf('--file');
const file = fileFlag >= 0 && args[fileFlag + 1] ? args[fileFlag + 1]! : new URL('./data/tractors-india.json', import.meta.url);
const mode: ImportMode = args.includes('--refresh-unverified') ? 'refreshUnverified' : 'missing';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
try {
  const dataset = parseDataset(JSON.parse(await readFile(file, 'utf8')));
  const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`select current_database() as db`;
  console.log(`Loading ${dataset.brands.length} brands into database "${db}" (mode: ${mode}) ...`);
  const report = await prisma.$transaction((tx) => importTractorDataset(tx, dataset, mode), { timeout: 120_000, maxWait: 10_000 });
  for (const [key, value] of Object.entries(report)) console.log(`  ${key.padEnd(20)} ${value}`);
  console.log(
    report.specsVerified > 0
      ? `Done. ${report.specsVerified} specification(s) were written as VERIFIED because the file gives each one's source link and check date; any others stay unverified until someone verifies them in the dashboard.`
      : 'Done. Specifications loaded here are unverified until someone marks them verified in the dashboard.',
  );
} finally {
  await prisma.$disconnect();
}
