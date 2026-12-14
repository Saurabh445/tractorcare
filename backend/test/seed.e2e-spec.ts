import { spawnSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { CommissionAppliesTo, CommissionScope, PrismaClient } from '../src/generated/prisma/client.js';
import { PLATFORM_SETTINGS, SERVICE_CATEGORIES, TIME_SLOTS, TRACTOR_BRANDS } from '../../database/seeds/reference-data.js';
import { seedReferenceData, type SeedClient } from '../../database/seeds/seed.js';
import { assertTestDatabase } from './support/test-database.js';

/** Thrown on purpose to roll the transaction back, so the test database never holds seed data. */
class Rollback extends Error {}

/**
 * These tests need a database that starts EMPTY (the seed only fills empty tables), which the shared test database
 * cannot promise: the HTTP suites commit real bookings, invoices and payments there, and the append-only triggers
 * mean those rows can never be removed. So this file builds its own scratch database, migrates it, and drops it.
 */
const SCRATCH_DB = 'tractor_platform_seed_test';

function scratchUrl(): string {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${SCRATCH_DB}`;
  return url.toString();
}

async function withMaintenanceConnection(run: (client: pg.Client) => Promise<void>) {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = '/postgres';
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

let prisma: PrismaClient;
beforeAll(async () => {
  assertTestDatabase(); // only ever launched through "npm run test:e2e"
  expect(SCRATCH_DB.endsWith('_test')).toBe(true);
  await withMaintenanceConnection(async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${SCRATCH_DB} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${SCRATCH_DB}`);
  });
  const migrate = spawnSync('npx prisma migrate deploy', {
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: scratchUrl() },
  });
  if (migrate.status !== 0) throw new Error(`Could not migrate the scratch database:
${migrate.stdout}
${migrate.stderr}`);
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: scratchUrl() }) });
}, 120_000);
afterAll(async () => {
  await prisma?.$disconnect();
  await withMaintenanceConnection((client) => client.query(`DROP DATABASE IF EXISTS ${SCRATCH_DB} WITH (FORCE)`).then(() => undefined));
}, 60_000);

/** Runs `body` against a transaction client and always rolls back. */
async function inRolledBackTransaction(body: (tx: SeedClient & Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]) => Promise<void>) {
  await expect(
    prisma.$transaction(
      async (tx) => {
        await body(tx);
        throw new Rollback();
      },
      { timeout: 60_000, maxWait: 10_000 },
    ),
  ).rejects.toBeInstanceOf(Rollback);
}

describe('reference-data seed', () => {
  it('starts from an empty database (the scratch database is built fresh for this file)', async () => {
    expect(await prisma.serviceCategory.count()).toBe(0);
    expect(await prisma.platformSetting.count()).toBe(0);
  });

  it('inserts the brief\'s 13 categories in order, plus brands, slots, settings and the starter commission', async () => {
    await inRolledBackTransaction(async (tx) => {
      const report = await seedReferenceData(tx);

      expect(report.created).toEqual({
        service_categories: 13,
        tractor_brands: TRACTOR_BRANDS.length,
        time_slots: TIME_SLOTS.length,
        platform_settings: PLATFORM_SETTINGS.length,
        commission_rules: 1,
      });
      expect(report.existing).toEqual({});

      const categories = await tx.serviceCategory.findMany({ orderBy: { sortOrder: 'asc' } });
      expect(categories.map((c) => c.name)).toEqual([...SERVICE_CATEGORIES]);
      expect(categories.map((c) => c.sortOrder)).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
      expect(categories.every((c) => c.isActive)).toBe(true);
    });
  });

  it('is idempotent: a second run inserts nothing', async () => {
    await inRolledBackTransaction(async (tx) => {
      await seedReferenceData(tx);
      const second = await seedReferenceData(tx);

      expect(second.created).toEqual({});
      expect(second.existing).toMatchObject({ service_categories: 13, commission_rules: 1 });
      expect(await tx.serviceCategory.count()).toBe(13);
      expect(await tx.commissionRule.count()).toBe(1);
    });
  });

  it('never reverts or resurrects anything an admin changed, when re-run', async () => {
    await inRolledBackTransaction(async (tx) => {
      await seedReferenceData(tx);

      // The admin edits a setting, renames + deactivates a category, removes a brand, and changes the commission.
      await tx.platformSetting.update({ where: { key: 'brand.name' }, data: { value: 'Renamed Brand', isProvisional: false } });
      await tx.serviceCategory.update({ where: { name: 'Oil change' }, data: { name: 'Engine oil change', isActive: false } });
      await tx.tractorBrand.delete({ where: { name: 'Captain' } });
      await tx.commissionRule.updateMany({ where: { scope: CommissionScope.GLOBAL }, data: { percent: '20', isProvisional: false } });

      const rerun = await seedReferenceData(tx);
      expect(rerun.created).toEqual({});

      const brand = await tx.platformSetting.findUniqueOrThrow({ where: { key: 'brand.name' } });
      expect(brand.value).toBe('Renamed Brand');
      expect(brand.isProvisional).toBe(false);

      // Not resurrected under the old name: still exactly 13 categories, and the renamed one is untouched.
      expect(await tx.serviceCategory.count()).toBe(13);
      expect(await tx.serviceCategory.findUnique({ where: { name: 'Oil change' } })).toBeNull();
      expect((await tx.serviceCategory.findUniqueOrThrow({ where: { name: 'Engine oil change' } })).isActive).toBe(false);
      expect(await tx.tractorBrand.findUnique({ where: { name: 'Captain' } })).toBeNull();

      const rules = await tx.commissionRule.findMany({ where: { scope: CommissionScope.GLOBAL } });
      expect(rules).toHaveLength(1);
      expect(rules[0]!.percent.toString()).toBe('20');
    });
  });

  it('adds a newly introduced setting to an existing database without touching the others', async () => {
    await inRolledBackTransaction(async (tx) => {
      await seedReferenceData(tx);
      await tx.platformSetting.delete({ where: { key: 'dispatch.offer_ttl_seconds' } });
      await tx.platformSetting.update({ where: { key: 'brand.name' }, data: { value: 'Edited' } });

      const rerun = await seedReferenceData(tx);
      expect(rerun.created).toEqual({ platform_settings: 1 });
      expect((await tx.platformSetting.findUniqueOrThrow({ where: { key: 'brand.name' } })).value).toBe('Edited');
    });
  });

  it('flags every stand-in business value as provisional and invents no prices, taxes or money records', async () => {
    await inRolledBackTransaction(async (tx) => {
      await seedReferenceData(tx);

      const settings = await tx.platformSetting.findMany();
      expect(settings.length).toBeGreaterThan(0);
      // dispatch.mode is an owner decision (manual assignment for the first version), not a stand-in value.
      expect(settings.filter((s) => s.key !== 'dispatch.mode').every((s) => s.isProvisional)).toBe(true);
      expect(settings.every((s) => s.description && s.description.length > 0)).toBe(true);
      expect((await tx.platformSetting.findUniqueOrThrow({ where: { key: 'brand.name' } })).value).toBe('TractorMitra');
      expect((await tx.platformSetting.findUniqueOrThrow({ where: { key: 'dispatch.offer_ttl_seconds' } })).value).toBe(120);

      const rule = await tx.commissionRule.findFirstOrThrow();
      expect(rule).toMatchObject({ scope: CommissionScope.GLOBAL, appliesTo: CommissionAppliesTo.LABOUR_AND_SERVICE, isProvisional: true });
      expect(rule.percent.toString()).toBe('15');
      expect(rule.serviceCategoryId).toBeNull();
      expect(rule.mechanicId).toBeNull();

      expect(await tx.servicePricing.count()).toBe(0);
      expect(await tx.taxRate.count()).toBe(0);
      expect(await tx.payment.count()).toBe(0);
      expect(await tx.user.count()).toBe(0);
      expect(await tx.tractorModel.count()).toBe(0);
    });
  });

  it('stores time slots as real times of day', async () => {
    await inRolledBackTransaction(async (tx) => {
      await seedReferenceData(tx);
      const slots = await tx.timeSlot.findMany({ orderBy: { startTime: 'asc' } });
      expect(slots.map((s) => s.startTime.toISOString().slice(11, 16))).toEqual(TIME_SLOTS.map((s) => s.start));
      expect(slots.map((s) => s.endTime.toISOString().slice(11, 16))).toEqual(TIME_SLOTS.map((s) => s.end));
    });
  });

  it('leaves the scratch database empty afterwards (every test rolled back)', async () => {
    expect(await prisma.serviceCategory.count()).toBe(0);
    expect(await prisma.commissionRule.count()).toBe(0);
  });
});
