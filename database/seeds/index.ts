import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../backend/src/generated/prisma/client.js';
import { seedReferenceData } from './seed.js';

/**
 * `npm run db:seed` (from the repo root). Safe to run repeatedly. It targets DATABASE_URL, which scripts/dev-run.mjs
 * loads from the root .env, and never prints the connection string (it contains the password).
 */
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is not set. Run through "npm run db:seed" so the root .env is loaded.');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
try {
  const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`select current_database() as db`;
  console.log(`Seeding reference data into database "${db}" ...`);
  const report = await seedReferenceData(prisma);

  const tables = new Set([...Object.keys(report.created), ...Object.keys(report.existing)]);
  for (const table of [...tables].sort()) {
    console.log(`  ${table.padEnd(20)} created ${report.created[table] ?? 0}, already present ${report.existing[table] ?? 0}`);
  }
  console.log('Done. Existing rows were left untouched.');
} finally {
  await prisma.$disconnect();
}
