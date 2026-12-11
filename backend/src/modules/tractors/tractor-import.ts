import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { isHttpsUrl, parseSpecInput, SPEC_FIELDS, specColumns, type SpecInput } from './spec-fields.js';

/**
 * Loads a tractor dataset (brands > models > variants > specification) into the catalogue. Used by the admin import
 * endpoint and by `npm run db:seed:tractors`, so both follow the same rules:
 *
 *  - Matching is by name (brand, then model within the brand, then variant within the model). Nothing is ever
 *    deleted, and an existing brand, model or variant keeps every value an admin has set (blank fields are filled).
 *  - A specification is created when the variant has none. When it has one, a VERIFIED specification is never
 *    touched; an unverified one is only overwritten in `refreshUnverified` mode.
 *  - Imported specifications are UNVERIFIED unless the variant says `verified: true`, and then it MUST carry `sourceUrl`
 *    (the manufacturer's page the figures were read from) and `checkedOn` (the day it was read). A verified entry
 *    REPLACES the whole specification, so a figure the page does not state is left blank rather than kept from an earlier
 *    unverified guess. It never overwrites a specification someone verified against a different link.
 */
export type ImportClient = Pick<PrismaClient, 'tractorBrand' | 'tractorModel' | 'tractorVariant' | 'tractorSpec'>;

export interface DatasetVariant {
  name: string;
  driveType?: string;
  yearFrom?: number;
  yearTo?: number;
  spec?: Record<string, unknown>;
  /** True: the figures were read from `sourceUrl` on `checkedOn`. Requires both. */
  verified?: boolean;
  sourceUrl?: string;
  /** YYYY-MM-DD: the day the page at `sourceUrl` was read. */
  checkedOn?: string;
}
export interface DatasetModel {
  name: string;
  horsepower?: number;
  category?: string;
  /** Omitted: one variant called "Standard" is created, so every model can be picked. */
  variants?: DatasetVariant[];
}
export interface Dataset {
  version: 1;
  /** Where the numbers came from. Stored on each specification and shown with the "unverified" notice. */
  source: string;
  brands: { name: string; models: DatasetModel[] }[];
}

export type ImportMode = 'missing' | 'refreshUnverified';

export interface ImportReport {
  brandsCreated: number;
  modelsCreated: number;
  variantsCreated: number;
  specsCreated: number;
  /** Specifications written as VERIFIED from a dataset entry that carries its source link. */
  specsVerified: number;
  specsRefreshed: number;
  /** Specifications left alone because a person had verified them. */
  specsKeptVerified: number;
  /** Specifications left alone because one already exists (mode "missing"). */
  specsAlreadyPresent: number;
}

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;
/** A real calendar day written YYYY-MM-DD that is not in the future. */
const pastDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(v) && t.getTime() <= Date.now();
};
const year = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1950 && v <= 2100;

/** Checks the shape of a dataset and returns it cleaned, or throws 422 listing every problem found. */
export function parseDataset(raw: unknown): Dataset {
  const errors: { field: string; messages: string[] }[] = [];
  const bad = (field: string, message: string) => errors.push({ field, messages: [message] });
  const root = raw as Record<string, unknown> | null;
  if (typeof root !== 'object' || root === null) throw new UnprocessableEntityException({ code: 'DATASET_INVALID', message: 'The dataset must be an object.' });
  if (root.version !== 1) bad('version', 'must be 1');
  if (!str(root.source, 200)) bad('source', 'is required: say where these numbers come from');
  if (!Array.isArray(root.brands) || root.brands.length === 0) bad('brands', 'must be a non-empty list');

  const brands: Dataset['brands'] = [];
  (Array.isArray(root.brands) ? root.brands : []).forEach((b: Record<string, unknown>, bi: number) => {
    const bp = `brands[${bi}]`;
    if (!str(b?.name, 80)) return bad(`${bp}.name`, 'is required');
    const models: DatasetModel[] = [];
    (Array.isArray(b.models) ? b.models : []).forEach((m: Record<string, unknown>, mi: number) => {
      const mp = `${bp}.models[${mi}]`;
      if (!str(m?.name, 80)) return bad(`${mp}.name`, 'is required');
      if (m.horsepower !== undefined && !(typeof m.horsepower === 'number' && m.horsepower > 0 && m.horsepower <= 500)) bad(`${mp}.horsepower`, 'must be a number up to 500');
      if (m.category !== undefined && !str(m.category, 60)) bad(`${mp}.category`, 'must be short text');
      const variants: DatasetVariant[] = [];
      (m.variants === undefined ? [] : Array.isArray(m.variants) ? m.variants : (bad(`${mp}.variants`, 'must be a list'), [])).forEach((v: Record<string, unknown>, vi: number) => {
        const vp = `${mp}.variants[${vi}]`;
        if (!str(v?.name, 80)) return bad(`${vp}.name`, 'is required');
        if (v.driveType !== undefined && !str(v.driveType, 20)) bad(`${vp}.driveType`, 'must be short text');
        if (v.yearFrom !== undefined && !year(v.yearFrom)) bad(`${vp}.yearFrom`, 'must be a year');
        if (v.yearTo !== undefined && !year(v.yearTo)) bad(`${vp}.yearTo`, 'must be a year');
        if (typeof v.yearFrom === 'number' && typeof v.yearTo === 'number' && v.yearTo < v.yearFrom) bad(`${vp}.yearTo`, 'is before yearFrom');
        if (v.verified !== undefined && typeof v.verified !== 'boolean') bad(`${vp}.verified`, 'must be true or false');
        if (v.sourceUrl !== undefined && !(typeof v.sourceUrl === 'string' && isHttpsUrl(v.sourceUrl.trim()))) bad(`${vp}.sourceUrl`, 'must be a full https:// link');
        if (v.checkedOn !== undefined && !pastDate(v.checkedOn)) bad(`${vp}.checkedOn`, 'must be a real date like 2026-12-09, not in the future');
        if (v.verified === true) {
          if (v.sourceUrl === undefined) bad(`${vp}.sourceUrl`, 'is required when verified is true: link the page the figures were read from');
          if (v.checkedOn === undefined) bad(`${vp}.checkedOn`, 'is required when verified is true: the day the page was read');
          if (v.spec === undefined) bad(`${vp}.spec`, 'is required when verified is true');
        }
        if (v.spec !== undefined) {
          try {
            parseSpecInput(v.spec);
          } catch (e) {
            const detail = (e as { getResponse?: () => { errors?: { field: string; messages: string[] }[] } }).getResponse?.().errors ?? [];
            for (const d of detail) bad(`${vp}.spec.${d.field}`, d.messages.join('; '));
          }
        }
        variants.push({ verified: v.verified === true ? true : undefined, sourceUrl: typeof v.sourceUrl === 'string' ? v.sourceUrl.trim() : undefined, checkedOn: v.checkedOn as string | undefined, name: (v.name as string).trim(), driveType: v.driveType as string | undefined, yearFrom: v.yearFrom as number | undefined, yearTo: v.yearTo as number | undefined, spec: v.spec as Record<string, unknown> | undefined });
      });
      models.push({ name: (m.name as string).trim(), horsepower: m.horsepower as number | undefined, category: m.category as string | undefined, variants });
    });
    brands.push({ name: (b.name as string).trim(), models });
  });

  if (errors.length > 0) {
    throw new UnprocessableEntityException({ code: 'DATASET_INVALID', message: `The dataset has ${errors.length} problem${errors.length === 1 ? '' : 's'}.`, errors: errors.slice(0, 50) });
  }
  return { version: 1, source: (root.source as string).trim(), brands };
}

export async function importTractorDataset(db: ImportClient, dataset: Dataset, mode: ImportMode = 'missing'): Promise<ImportReport> {
  const report: ImportReport = { brandsCreated: 0, modelsCreated: 0, variantsCreated: 0, specsCreated: 0, specsVerified: 0, specsRefreshed: 0, specsKeptVerified: 0, specsAlreadyPresent: 0 };

  for (const b of dataset.brands) {
    let brand = await db.tractorBrand.findFirst({ where: { name: { equals: b.name, mode: 'insensitive' } } });
    if (!brand) {
      brand = await db.tractorBrand.create({ data: { name: b.name } });
      report.brandsCreated++;
    }
    for (const m of b.models) {
      let model = await db.tractorModel.findFirst({ where: { brandId: brand.id, name: { equals: m.name, mode: 'insensitive' } } });
      if (!model) {
        model = await db.tractorModel.create({ data: { brandId: brand.id, name: m.name, horsepower: m.horsepower, category: m.category } });
        report.modelsCreated++;
      } else if ((model.horsepower === null && m.horsepower !== undefined) || (model.category === null && m.category !== undefined)) {
        model = await db.tractorModel.update({ where: { id: model.id }, data: { horsepower: model.horsepower ?? m.horsepower, category: model.category ?? m.category } });
      }

      for (const v of m.variants && m.variants.length > 0 ? m.variants : [{ name: 'Standard' } as DatasetVariant]) {
        let variant = await db.tractorVariant.findFirst({ where: { modelId: model.id, name: { equals: v.name, mode: 'insensitive' } } });
        if (!variant) {
          variant = await db.tractorVariant.create({ data: { modelId: model.id, name: v.name, driveType: v.driveType, yearFrom: v.yearFrom, yearTo: v.yearTo } });
          report.variantsCreated++;
        } else if ((variant.driveType === null && v.driveType) || (variant.yearFrom === null && v.yearFrom !== undefined) || (variant.yearTo === null && v.yearTo !== undefined)) {
          variant = await db.tractorVariant.update({ where: { id: variant.id }, data: { driveType: variant.driveType ?? v.driveType, yearFrom: variant.yearFrom ?? v.yearFrom, yearTo: variant.yearTo ?? v.yearTo } });
        }
        if (!v.spec) continue;

        const input: SpecInput = { ...parseSpecInput(v.spec) };
        input.source ??= dataset.source;
        if (v.sourceUrl) input.sourceUrl ??= v.sourceUrl;
        const existing = await db.tractorSpec.findUnique({ where: { variantId: variant.id } });
        if (v.verified && v.sourceUrl && v.checkedOn) {
          if (existing?.isVerified && existing.sourceUrl !== v.sourceUrl) {
            report.specsKeptVerified++;
            continue;
          }
          const blank = Object.fromEntries(SPEC_FIELDS.map((f) => [f.key, null]));
          const data = { ...blank, ...specColumns(input), extra: input.extra ?? Prisma.DbNull, notes: input.notes ?? null, isVerified: true, verifiedAt: new Date(`${v.checkedOn}T00:00:00Z`) } as Prisma.TractorSpecUncheckedUpdateInput;
          if (existing) await db.tractorSpec.update({ where: { id: existing.id }, data });
          else await db.tractorSpec.create({ data: { variantId: variant.id, ...(data as object) } });
          report.specsVerified++;
          continue;
        }
        if (!existing) {
          await db.tractorSpec.create({ data: { variantId: variant.id, ...(specColumns(input) as object), isVerified: false } });
          report.specsCreated++;
        } else if (existing.isVerified) {
          report.specsKeptVerified++;
        } else if (mode === 'refreshUnverified') {
          await db.tractorSpec.update({ where: { id: existing.id }, data: specColumns(input) });
          report.specsRefreshed++;
        } else {
          report.specsAlreadyPresent++;
        }
      }
    }
  }
  return report;
}
