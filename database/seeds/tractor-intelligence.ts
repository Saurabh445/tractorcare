import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../backend/src/generated/prisma/client.js';
import { importWorkbook, type ImportReport } from '../../backend/src/modules/tractor-intelligence/intelligence-import.js';

/**
 * `npm run db:seed:intelligence [-- --dry-run] [--file a.xlsx --file b.xlsx]`
 *
 * Loads the Tractor Intelligence workbooks (brands and models, oil and coolant, filter interchange and prices) into the
 * database. By default it reads the three files in database/seeds/data/tractor-intelligence/, in the order the data needs:
 * brands and models first (it builds the catalogue the other two are tied to), then fluids, then filters.
 *
 * Safe to repeat: records are matched by what the source says, an unchanged file changes nothing, nothing is deleted, and a
 * record a person has verified is never changed. `--dry-run` does all of the work, prints what it would do, and rolls back.
 * Every run is recorded in import_runs (visible in the dashboard under Tractor Intelligence > Imports).
 */
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is not set. Run through "npm run db:seed:intelligence" so the root .env is loaded.');
  process.exit(1);
}
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const files = args.flatMap((a, i) => (a === '--file' && args[i + 1] ? [args[i + 1]!] : []));
const dataDir = fileURLToPath(new URL('./data/tractor-intelligence/', import.meta.url));
const ORDER = ['Brands_And_Models', 'Oil_Coolant', 'Filter_Interchange'];

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
let failed = false;
try {
  const names = files.length ? files : (await readdir(dataDir)).filter((f) => f.toLowerCase().endsWith('.xlsx')).sort((a, b) => ORDER.findIndex((k) => a.includes(k)) - ORDER.findIndex((k) => b.includes(k))).map((f) => join(dataDir, f));
  if (names.length === 0) throw new Error(`No .xlsx files found in ${dataDir}`);
  const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`select current_database() as db`;
  console.log(`${dryRun ? 'Dry run: ' : ''}Loading ${names.length} workbook(s) into database "${db}" ...`);
  for (const path of names) {
    const report: ImportReport = await importWorkbook(prisma, new Uint8Array(await readFile(path)), { sourceFile: basename(path), dryRun });
    failed ||= report.status === 'FAILED';
    console.log(`\n${basename(path)}  [${report.dataset}]  ${report.status}${dryRun ? '  (nothing was saved)' : ''}`);
    for (const s of report.sheets) console.log(`  sheet "${s.sheet}": ${s.role}, ${s.rowsWithData} rows with content, ${s.rowsImported} used`);
    for (const [kind, t] of Object.entries(report.details)) console.log(`  ${kind.padEnd(44)} created ${t.created}, updated ${t.updated}, unchanged ${t.unchanged}, skipped (verified) ${t.skippedVerified}`);
    const f = report.fitments;
    if (f.EXACT + f.FAMILY + f.GROUP + f.UNMATCHED > 0) console.log(`  models tied to the catalogue: exact ${f.EXACT}, family ${f.FAMILY}, group ${f.GROUP}, not found ${f.UNMATCHED}`);
    const counts = { INFO: 0, WARNING: 0, ERROR: 0 };
    for (const i of report.issues) counts[i.severity]++;
    console.log(`  issues: ${counts.ERROR} error, ${counts.WARNING} warning, ${counts.INFO} info${report.runId ? `  (run ${report.runId})` : ''}`);
    for (const i of report.issues.filter((x) => x.severity === 'ERROR')) console.log(`    ERROR ${i.sheet}${i.row ? ` row ${i.row}` : ''}: ${i.message}`);
  }
  if (dryRun && names.length > 1) {
    console.log('\nNote: a dry run rolls back each file before the next one is read, so the second and third files are checked against a catalogue that does not yet contain the models the first one would add. Expect more "not found" ties here than in a real run.');
  }
  console.log(failed ? '\nFinished with errors.' : '\nDone. Specifications, prices and intervals loaded here are UNVERIFIED until someone verifies them in the dashboard.');
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  failed = true;
} finally {
  await prisma.$disconnect();
}
if (failed) process.exitCode = 1;
