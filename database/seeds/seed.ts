import type { PrismaClient } from '../../backend/src/generated/prisma/client.js';
import { CommissionAppliesTo, CommissionScope } from '../../backend/src/generated/prisma/client.js';
import {
  DEFAULT_COMMISSION,
  PLATFORM_SETTINGS,
  SERVICE_CATEGORIES,
  TIME_SLOTS,
  TRACTOR_BRANDS,
} from './reference-data.js';

/** Works with the real client and with a transaction client, so tests can seed inside a rolled-back transaction. */
export type SeedClient = Pick<
  PrismaClient,
  'serviceCategory' | 'tractorBrand' | 'timeSlot' | 'platformSetting' | 'commissionRule'
>;

export interface SeedReport {
  /** Rows this run inserted, by table. Tables where nothing was inserted are absent. */
  created: Record<string, number>;
  /** Rows already present that were left untouched, by table. */
  existing: Record<string, number>;
}

const timeOfDay = (hhmm: string): Date => new Date(`1970-01-01T${hhmm}:00.000Z`);

/**
 * Seeds the reference data that is missing and never touches what an admin has since changed:
 *
 *  - categories, brands, time slots: seeded only into an EMPTY table. They are matched by display name, which an
 *    admin may rename, so a per-row "insert if missing" would resurrect "Oil change" next to the renamed row.
 *  - platform settings: inserted per key (keys are stable identifiers), so new settings reach existing databases
 *    but an edited value is never reverted.
 *  - commission: the starter rule is created only when no GLOBAL rule exists at all.
 *
 * Running it twice therefore changes nothing.
 */
export async function seedReferenceData(db: SeedClient): Promise<SeedReport> {
  const report: SeedReport = { created: {}, existing: {} };
  const record = (table: string, created: number, existing: number) => {
    if (created > 0) report.created[table] = created;
    if (existing > 0) report.existing[table] = existing;
  };

  const categories = await db.serviceCategory.count();
  if (categories === 0) {
    await db.serviceCategory.createMany({ data: SERVICE_CATEGORIES.map((name, i) => ({ name, sortOrder: i + 1 })) });
    record('service_categories', SERVICE_CATEGORIES.length, 0);
  } else {
    record('service_categories', 0, categories);
  }

  const brands = await db.tractorBrand.count();
  if (brands === 0) {
    await db.tractorBrand.createMany({ data: TRACTOR_BRANDS.map((name) => ({ name })) });
    record('tractor_brands', TRACTOR_BRANDS.length, 0);
  } else {
    record('tractor_brands', 0, brands);
  }

  const slots = await db.timeSlot.count();
  if (slots === 0) {
    await db.timeSlot.createMany({
      data: TIME_SLOTS.map((s) => ({ label: s.label, startTime: timeOfDay(s.start), endTime: timeOfDay(s.end) })),
    });
    record('time_slots', TIME_SLOTS.length, 0);
  } else {
    record('time_slots', 0, slots);
  }

  let settingsCreated = 0;
  let settingsExisting = 0;
  for (const setting of PLATFORM_SETTINGS) {
    if (await db.platformSetting.findUnique({ where: { key: setting.key } })) {
      settingsExisting++;
      continue;
    }
    await db.platformSetting.create({
      data: { key: setting.key, value: setting.value, description: setting.description, isProvisional: setting.provisional },
    });
    settingsCreated++;
  }
  record('platform_settings', settingsCreated, settingsExisting);

  const globalRules = await db.commissionRule.count({ where: { scope: CommissionScope.GLOBAL } });
  if (globalRules === 0) {
    await db.commissionRule.create({
      data: {
        scope: CommissionScope.GLOBAL,
        percent: DEFAULT_COMMISSION.percent,
        appliesTo: CommissionAppliesTo[DEFAULT_COMMISSION.appliesTo],
        effectiveFrom: new Date(),
        isProvisional: true,
        notes: DEFAULT_COMMISSION.notes,
      },
    });
    record('commission_rules', 1, 0);
  } else {
    record('commission_rules', 0, globalRules);
  }

  return report;
}
