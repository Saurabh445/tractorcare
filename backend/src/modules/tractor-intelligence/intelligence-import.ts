import { createHash } from 'node:crypto';
import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { brandInfo, brandsOfCell } from './brand-aliases.js';
import {
  detectDataset,
  parseWorkbook,
  type Dataset,
  type FilterRecord,
  type FluidRecord,
  type Issue,
  type ScheduleRecord,
  type SeriesRecord,
  type SheetStat,
} from './dataset-parsers.js';
import { ModelMatcher, type CatalogueModel, type Match, type Tier } from './model-matcher.js';
import { normKey, parseModelCell, type ModelToken } from './text-parsers.js';
import { readXlsx } from './xlsx-reader.js';

/**
 * Loads a parsed workbook into the database. Used by the admin upload and by `npm run db:seed:intelligence`, so both follow
 * the same rules:
 *
 *  - Records are found by what the source says (brand + series, brand + model name, the original text of a filter or fluid
 *    row), never by position, so a re-import updates in place and a second import of the same file changes nothing.
 *  - Nothing is ever deleted. A record whose `verification_status` is VERIFIED is never changed by an import (it is counted as
 *    "skipped (verified)"); a model or brand an admin created or edited keeps its values and only gains what it lacked.
 *  - Every record the import creates says where it came from (file, worksheet, row) and which run created or last updated it.
 *  - Specifications, horsepower and prices are never invented: where the source has no figure the column stays empty.
 *  - A dry run does all the work inside a transaction and rolls it back, so its numbers are exactly what a real run would do.
 */
export interface Tally {
  created: number;
  updated: number;
  unchanged: number;
  skippedVerified: number;
}
export interface ImportReport {
  runId: string | null;
  dataset: Dataset;
  sourceFile: string;
  status: 'COMPLETED' | 'COMPLETED_WITH_ISSUES' | 'FAILED';
  dryRun: boolean;
  rowsRead: number;
  created: number;
  updated: number;
  unchanged: number;
  skippedVerified: number;
  issueCount: number;
  /** Per kind of record: series, models, filter entries, and so on. */
  details: Record<string, Tally>;
  /** How the models named in the workbook were tied to the catalogue (filters and fluids). */
  fitments: Record<Tier, number>;
  sheets: SheetStat[];
  issues: Issue[];
}
export interface ImportOptions {
  /** Shown as the source of every record ("Indian_Tractor_Filter_Interchange_Price_List-v3.xlsx"). */
  sourceFile: string;
  actorUserId?: string | null;
  dryRun?: boolean;
}

type Db = Prisma.TransactionClient;
type Ctx = { db: Db; runId: string | null; file: string; issues: Issue[]; details: Record<string, Tally>; fitments: Record<Tier, number>; brandsSeen: Set<string> };

class DryRunRollback extends Error {}

const tally = (ctx: Ctx, key: string): Tally => (ctx.details[key] ??= { created: 0, updated: 0, unchanged: 0, skippedVerified: 0 });
const num = (d: Prisma.Decimal | number | null | undefined): number | null => (d === null || d === undefined ? null : Number(d));
const plain = (v: unknown): unknown => (v instanceof Prisma.Decimal ? Number(v) : v === undefined ? null : v);

/** The keys of `want` whose value differs from `have`. */
function differing(have: Record<string, unknown>, want: Record<string, unknown>): string[] {
  return Object.keys(want).filter((k) => plain(have[k]) !== plain(want[k]));
}

// ---------------------------------------------------------------------------------------------------------------- entry

export async function importWorkbook(prisma: PrismaClient, bytes: Uint8Array, opts: ImportOptions): Promise<ImportReport> {
  const sheets = readXlsx(bytes);
  const dataset = detectDataset(sheets);
  if (!dataset) {
    throw new UnprocessableEntityException({
      code: 'WORKBOOK_NOT_RECOGNISED',
      message: 'This workbook is not one of the three Tractor Intelligence lists (brands and models, filter interchange, oil and coolant): none of its worksheets has the expected column headings.',
    });
  }
  const parsed = parseWorkbook(dataset, sheets);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const dryRun = opts.dryRun ?? false;
  const failed = parsed.issues.some((i) => i.severity === 'ERROR' && i.code === 'UNEXPECTED_LAYOUT');

  const base = (ctx: Pick<Ctx, 'details' | 'fitments' | 'issues'>): ImportReport => {
    const totals = Object.values(ctx.details).reduce((a, t) => ({ created: a.created + t.created, updated: a.updated + t.updated, unchanged: a.unchanged + t.unchanged, skippedVerified: a.skippedVerified + t.skippedVerified }), { created: 0, updated: 0, unchanged: 0, skippedVerified: 0 });
    const rows = parsed.records.length + parsed.schedules.length;
    return {
      runId: null,
      dataset,
      sourceFile: opts.sourceFile,
      status: failed ? 'FAILED' : ctx.issues.some((i) => i.severity !== 'INFO') ? 'COMPLETED_WITH_ISSUES' : 'COMPLETED',
      dryRun,
      rowsRead: rows,
      ...totals,
      issueCount: ctx.issues.length,
      details: ctx.details,
      fitments: ctx.fitments,
      sheets: parsed.sheets,
      issues: ctx.issues,
    };
  };
  const newCtx = (db: Db, runId: string | null): Ctx => ({ db, runId, file: opts.sourceFile, issues: [...parsed.issues], details: {}, fitments: { EXACT: 0, FAMILY: 0, GROUP: 0, UNMATCHED: 0 }, brandsSeen: new Set() });

  const persist = async (db: Db, report: ImportReport, runId: string): Promise<ImportReport> => {
    await db.importRun.update({
      where: { id: runId },
      data: { status: report.status, rowsRead: report.rowsRead, created: report.created, updated: report.updated, unchanged: report.unchanged, skippedVerified: report.skippedVerified, issueCount: report.issueCount, finishedAt: new Date() },
    });
    await db.importRunSheet.createMany({ data: report.sheets.map((s) => ({ runId, sheet: s.sheet, rowsDeclared: s.rowsDeclared, rowsWithData: s.rowsWithData, rowsImported: s.rowsImported, role: s.role })) });
    if (report.issues.length > 0) {
      await db.importIssue.createMany({ data: report.issues.map((i) => ({ runId, sheet: i.sheet, rowNumber: i.row, severity: i.severity, code: i.code, message: i.message.slice(0, 1000) })) });
    }
    report.runId = runId;
    return report;
  };
  const startRun = (db: Db) => db.importRun.create({ data: { dataset, sourceFile: opts.sourceFile, sourceSha256: sha, status: 'COMPLETED', dryRun, actorUserId: opts.actorUserId ?? null } });
  const apply = async (ctx: Ctx): Promise<void> => {
    if (failed) return;
    if (dataset === 'BRANDS_MODELS') await applyBrandsModels(ctx, parsed.records as SeriesRecord[]);
    else if (dataset === 'FILTERS') await applyFilters(ctx, parsed.records as FilterRecord[], parsed.schedules);
    else await applyFluids(ctx, parsed.records as FluidRecord[], parsed.schedules);
    summarise(ctx);
  };
  const options = { timeout: 120_000, maxWait: 10_000 } as const;

  if (dryRun) {
    // Do everything, read the numbers, roll back; then record only the run itself.
    let report!: ImportReport;
    try {
      await prisma.$transaction(async (tx) => {
        const ctx = newCtx(tx, null);
        await apply(ctx);
        report = base(ctx);
        throw new DryRunRollback();
      }, options);
    } catch (e) {
      if (!(e instanceof DryRunRollback)) throw e;
    }
    return prisma.$transaction(async (tx) => persist(tx, report, (await startRun(tx)).id), options);
  }
  return prisma.$transaction(async (tx) => {
    const run = await startRun(tx);
    const ctx = newCtx(tx, run.id);
    await apply(ctx);
    return persist(tx, base(ctx), run.id);
  }, options);
}

/** One INFO line per kind of record, so the import history says what each run did. */
function summarise(ctx: Ctx): void {
  const sheet = ctx.issues[0]?.sheet ?? '';
  for (const [key, t] of Object.entries(ctx.details)) {
    ctx.issues.push({ sheet, row: null, severity: 'INFO', code: 'COUNTS', message: `${key}: ${t.created} created, ${t.updated} updated, ${t.unchanged} unchanged, ${t.skippedVerified} skipped because verified.` });
  }
  const f = ctx.fitments;
  if (f.EXACT + f.FAMILY + f.GROUP + f.UNMATCHED > 0) {
    ctx.issues.push({ sheet, row: null, severity: 'INFO', code: 'COUNTS', message: `Models tied to the catalogue: ${f.EXACT} exact, ${f.FAMILY} by family name, ${f.GROUP} by group, ${f.UNMATCHED} not found.` });
  }
}

// ------------------------------------------------------------------------------------------------------------ catalogue

async function loadMatcher(db: Db): Promise<ModelMatcher> {
  const brands = await db.tractorBrand.findMany({ select: { id: true, name: true } });
  const rows = await db.tractorModel.findMany({ select: { id: true, brandId: true, name: true, brand: { select: { name: true } }, series: { select: { name: true } } } });
  const models: CatalogueModel[] = rows.map((m) => ({ id: m.id, brandId: m.brandId, brandName: m.brand.name, name: m.name, seriesName: m.series?.name ?? null }));
  return new ModelMatcher(brands, models);
}

async function ensureBrand(ctx: Ctx, canonical: string): Promise<{ id: string; name: string }> {
  const all = await ctx.db.tractorBrand.findMany({ select: { id: true, name: true, manufacturer: true } });
  const hit = all.find((b) => normKey(b.name) === normKey(canonical));
  const manufacturer = brandInfo(canonical)?.manufacturer ?? null;
  // A brand is counted once per import, however many series rows or filter rows name it.
  const first = !ctx.brandsSeen.has(normKey(canonical));
  ctx.brandsSeen.add(normKey(canonical));
  if (hit) {
    if (!hit.manufacturer && manufacturer) {
      await ctx.db.tractorBrand.update({ where: { id: hit.id }, data: { manufacturer } });
      if (first) tally(ctx, 'brands').updated++;
    } else if (first) tally(ctx, 'brands').unchanged++;
    return hit;
  }
  if (first) tally(ctx, 'brands').created++;
  return ctx.db.tractorBrand.create({ data: { name: canonical, manufacturer }, select: { id: true, name: true } });
}

// ------------------------------------------------------------------------------------------------ brands and models

async function applyBrandsModels(ctx: Ctx, records: SeriesRecord[]): Promise<void> {
  const { db } = ctx;
  const modelIndex = new Map<string, Map<string, { id: string; seriesId: string | null; nameNote: string | null; sourceText: string | null; sourceFile: string | null }>>();
  const indexFor = async (brandId: string) => {
    let idx = modelIndex.get(brandId);
    if (!idx) {
      idx = new Map();
      for (const m of await db.tractorModel.findMany({ where: { brandId }, select: { id: true, name: true, seriesId: true, nameNote: true, sourceText: true, sourceFile: true } })) idx.set(normKey(m.name).replace(/ /g, ''), m);
      modelIndex.set(brandId, idx);
    }
    return idx;
  };

  for (const rec of records) {
    for (const entry of rec.brands) {
      const brand = await ensureBrand(ctx, entry.brand);
      const seriesData = {
        hpMin: rec.hpMin,
        hpMax: rec.hpMax,
        driveTypes: rec.driveTypes || null,
        offers2wd: rec.offers2wd,
        offers4wd: rec.offers4wd,
        segment: rec.segment,
        sourceFile: ctx.file,
        sourceSheet: rec.sheet,
        sourceRow: rec.row,
      };
      const existing = await db.tractorSeries.findUnique({ where: { brandId_name: { brandId: brand.id, name: rec.seriesName } } });
      let seriesId: string;
      if (!existing) {
        seriesId = (await db.tractorSeries.create({ data: { brandId: brand.id, name: rec.seriesName, ...seriesData, importRunId: ctx.runId }, select: { id: true } })).id;
        tally(ctx, 'series').created++;
      } else {
        seriesId = existing.id;
        if (existing.verificationStatus === 'VERIFIED') tally(ctx, 'series').skippedVerified++;
        else if (differing(existing as unknown as Record<string, unknown>, seriesData).length === 0) tally(ctx, 'series').unchanged++;
        else {
          await db.tractorSeries.update({ where: { id: existing.id }, data: { ...seriesData, importRunId: ctx.runId } });
          tally(ctx, 'series').updated++;
        }
      }

      const idx = await indexFor(brand.id);
      for (const token of entry.models) {
        const key = normKey(token.name).replace(/ /g, '');
        const have = idx.get(key);
        if (have) {
          // A model that is already there keeps its name and values; it only gains what it lacked.
          const fill: Prisma.TractorModelUncheckedUpdateInput = {};
          if (!have.seriesId) fill.seriesId = seriesId;
          if (!have.nameNote && token.note) fill.nameNote = token.note;
          if (!have.sourceText) fill.sourceText = token.raw;
          if (!have.sourceFile) Object.assign(fill, { sourceFile: ctx.file, sourceSheet: rec.sheet, sourceRow: rec.row, importRunId: ctx.runId });
          if (Object.keys(fill).length > 0) {
            await db.tractorModel.update({ where: { id: have.id }, data: fill });
            Object.assign(have, fill);
            tally(ctx, 'models').updated++;
          } else tally(ctx, 'models').unchanged++;
          continue;
        }
        const created = await db.tractorModel.create({
          data: { brandId: brand.id, name: token.name, seriesId, nameNote: token.note, sourceText: token.raw, nameDerived: token.derived, sourceFile: ctx.file, sourceSheet: rec.sheet, sourceRow: rec.row, importRunId: ctx.runId },
          select: { id: true, seriesId: true, nameNote: true, sourceText: true, sourceFile: true },
        });
        // One variant, so the model can be picked when a customer registers a tractor. Drive type is chosen on the tractor.
        await db.tractorVariant.create({ data: { modelId: created.id, name: 'Standard' } });
        idx.set(key, created);
        tally(ctx, 'models').created++;
      }
    }
  }
  // New models may complete filters and fluid rows that were read before they existed.
  const retied = await rematchAll(db);
  if (retied.filters + retied.fluids > 0) tally(ctx, 'filter and fluid rows re-tied to the new models').updated += retied.filters + retied.fluids;
}

// ----------------------------------------------------------------------------------------------------------- fitments

interface DesiredFitment {
  token: string;
  tractorBrandId: string | null;
  tractorModelId: string | null;
  tier: Tier;
  note: string | null;
}
const RANK: Record<Tier, number> = { EXACT: 3, FAMILY: 2, GROUP: 1, UNMATCHED: 0 };

/** The strongest tie per model: a model matched both exactly and as a family is exact. */
function desiredFitments(tokens: ModelToken[], rowBrands: string[], matcher: ModelMatcher): DesiredFitment[] {
  const out = new Map<string, DesiredFitment>();
  for (const t of tokens) {
    for (const m of matcher.match(t, rowBrands) as Match[]) {
      const key = m.modelId ?? `${m.tier}|${m.brandId}|${m.token}`;
      const have = out.get(key);
      if (!have || RANK[m.tier] > RANK[have.tier]) out.set(key, { token: m.token, tractorBrandId: m.brandId, tractorModelId: m.modelId, tier: m.tier, note: m.note });
    }
  }
  return [...out.values()];
}
const fitmentKey = (f: { tier: string; tractorModelId: string | null; tractorBrandId: string | null; token: string; note: string | null }): string => [f.tier, f.tractorModelId ?? '', f.tractorBrandId ?? '', f.token, f.note ?? ''].join('|');

type Owner = { kind: 'filter'; id: string } | { kind: 'fluid'; id: string };

/** Makes the stored (non-manual) fitments of one entry equal `desired`. True when something changed. Manual links are never touched. */
async function syncFitments(db: Db, owner: Owner, wanted: DesiredFitment[]): Promise<boolean> {
  const all =
    owner.kind === 'filter'
      ? await db.filterFitment.findMany({ where: { entryId: owner.id } })
      : await db.fluidGroupModel.findMany({ where: { groupId: owner.id } });
  const have = all.filter((f) => !f.isManual);
  // An admin's manual link settles what the source text meant: the same model, or the same unmatched name, is not tied a second time.
  const manual = all.filter((f) => f.isManual);
  const compact = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]/g, '');
  const desired = wanted.filter((d) => !manual.some((m) => (d.tractorModelId !== null && m.tractorModelId === d.tractorModelId) || (d.tier === 'UNMATCHED' && compact(m.token) === compact(d.token))));
  const a = have.map(fitmentKey).sort().join('\n');
  const b = desired.map(fitmentKey).sort().join('\n');
  if (a === b) return false;
  if (owner.kind === 'filter') {
    await db.filterFitment.deleteMany({ where: { entryId: owner.id, isManual: false } });
    if (desired.length) await db.filterFitment.createMany({ data: desired.map((d) => ({ entryId: owner.id, ...d })) });
  } else {
    await db.fluidGroupModel.deleteMany({ where: { groupId: owner.id, isManual: false } });
    if (desired.length) await db.fluidGroupModel.createMany({ data: desired.map((d) => ({ groupId: owner.id, ...d })) });
  }
  return true;
}

function countTiers(ctx: Ctx, desired: DesiredFitment[]): void {
  for (const d of desired) ctx.fitments[d.tier]++;
}

/** Re-ties every unverified filter row and fluid group to the catalogue as it is now (after models were added). */
export async function rematchAll(db: Db): Promise<{ filters: number; fluids: number }> {
  const matcher = await loadMatcher(db);
  let filters = 0;
  let fluids = 0;
  for (const e of await db.filterEntry.findMany({ where: { verificationStatus: { not: 'VERIFIED' } }, select: { id: true, brandText: true, modelsText: true } })) {
    const brands = brandsOfCell(e.brandText) ?? [];
    if (await syncFitments(db, { kind: 'filter', id: e.id }, desiredFitments(parseModelCell(e.modelsText, brands), brands, matcher))) filters++;
  }
  for (const g of await db.fluidGroup.findMany({ where: { verificationStatus: { not: 'VERIFIED' } }, select: { id: true, brandText: true, modelsText: true } })) {
    const brands = brandsOfCell(g.brandText) ?? [];
    if (await syncFitments(db, { kind: 'fluid', id: g.id }, desiredFitments(parseModelCell(g.modelsText, brands), brands, matcher))) fluids++;
  }
  return { filters, fluids };
}

function reportUnmatched(ctx: Ctx, sheet: string, row: number, what: string, desired: DesiredFitment[]): void {
  for (const d of desired) {
    if (d.tier === 'UNMATCHED') ctx.issues.push({ sheet, row, severity: 'WARNING', code: 'UNMATCHED_MODEL', message: `${what}: "${d.token}" is not in the catalogue, so it is not tied to any tractor. Link it in the dashboard (Tractor Intelligence > Unmapped models) or add the model.` });
  }
}

// ---------------------------------------------------------------------------------------------------------------- filters

const CATEGORY_NAME: Record<FilterRecord['category'], string> = {
  ENGINE_OIL: 'Engine oil filter',
  FUEL: 'Fuel / diesel filter',
  HYDRAULIC: 'Hydraulic / transmission filter',
  AIR: 'Air filter',
  KIT: 'Filter kit',
};

const refKey = (r: { kind: string; brand: string | null; partNumber: string | null; description: string | null; priceHint: unknown; note: string | null; inSet: boolean; rawText: string }): string =>
  [r.kind, r.brand ?? '', r.partNumber ?? '', r.description ?? '', num(r.priceHint as number | null) ?? '', r.note ?? '', r.inSet ? 1 : 0, r.rawText].join('|');

async function applyFilters(ctx: Ctx, records: FilterRecord[], schedules: ScheduleRecord[]): Promise<void> {
  const { db } = ctx;
  const categories = new Map<string, string>();
  for (const name of Object.values(CATEGORY_NAME)) {
    const row = await db.partCategory.upsert({ where: { name }, update: {}, create: { name } });
    categories.set(name, row.id);
  }
  const matcher = await loadMatcher(db);

  for (const rec of records) {
    const brandId = rec.brands.length === 1 ? (await ensureBrand(ctx, rec.brands[0]!)).id : null;
    const scalars = {
      brandId,
      modelsQualifier: rec.modelsQualifier,
      category: rec.category,
      typeText: rec.typeText,
      oemText: rec.oemText,
      aftermarketText: rec.aftermarketText,
      interchangeText: rec.interchangeText,
      approxPrice: rec.approxPrice,
      notesText: rec.notesText,
      intervalHoursMin: rec.intervalMin,
      intervalHoursMax: rec.intervalMax,
      sourceFile: ctx.file,
      sourceSheet: rec.sheet,
      sourceRow: rec.row,
    };
    const refs = rec.references.map((r) => ({ kind: r.kind, brand: r.brand, partNumber: r.partNumber, description: r.description, priceHint: r.priceHint, note: r.note, inSet: r.inSet, sequence: r.sequence, rawText: r.rawText }));
    const desired = desiredFitments(rec.tokens, rec.brands, matcher);
    const label = `${rec.categoryText} for "${rec.modelsText}"`;
    const partName = `${rec.categoryText} — ${rec.brandText} ${rec.modelsText}`.slice(0, 200);
    const firstOem = rec.references.find((r) => r.kind === 'OEM' && r.partNumber)?.partNumber ?? null;
    const sparePartData = { name: partName, partNumber: firstOem, referencePrice: rec.approxPrice, unit: rec.category === 'KIT' ? 'set' : 'pcs', categoryId: categories.get(CATEGORY_NAME[rec.category])! };

    const existing = await db.filterEntry.findFirst({ where: { brandText: rec.brandText, modelsText: rec.modelsText, categoryText: rec.categoryText, typeText: rec.typeText }, include: { references: { orderBy: { sequence: 'asc' } } } });
    countTiers(ctx, desired);
    reportUnmatched(ctx, rec.sheet, rec.row, label, desired);

    if (!existing) {
      const part = await db.sparePart.create({ data: sparePartData, select: { id: true } });
      const entry = await db.filterEntry.create({ data: { brandText: rec.brandText, modelsText: rec.modelsText, categoryText: rec.categoryText, ...scalars, sparePartId: part.id, importRunId: ctx.runId }, select: { id: true } });
      if (refs.length) await db.filterPartReference.createMany({ data: refs.map((r) => ({ entryId: entry.id, ...r })) });
      await syncFitments(db, { kind: 'filter', id: entry.id }, desired);
      tally(ctx, 'filter entries').created++;
      continue;
    }
    if (existing.verificationStatus === 'VERIFIED') {
      tally(ctx, 'filter entries').skippedVerified++;
      if (differing(existing as unknown as Record<string, unknown>, scalars).filter((k) => !k.startsWith('source')).length > 0) {
        ctx.issues.push({ sheet: rec.sheet, row: rec.row, severity: 'INFO', code: 'VERIFIED_RECORD_DIFFERS', message: `${label}: the workbook differs from the verified record; the verified record was kept.` });
      }
      continue;
    }
    const scalarChanges = differing(existing as unknown as Record<string, unknown>, scalars);
    const refsChanged = existing.references.map(refKey).join('\n') !== refs.map((r) => refKey({ ...r, priceHint: r.priceHint })).join('\n');
    const fitmentsChanged = await syncFitments(db, { kind: 'filter', id: existing.id }, desired);
    if (scalarChanges.length === 0 && !refsChanged && !fitmentsChanged) {
      tally(ctx, 'filter entries').unchanged++;
      continue;
    }
    if (scalarChanges.length) await db.filterEntry.update({ where: { id: existing.id }, data: { ...scalars, importRunId: ctx.runId } });
    if (refsChanged) {
      await db.filterPartReference.deleteMany({ where: { entryId: existing.id } });
      if (refs.length) await db.filterPartReference.createMany({ data: refs.map((r) => ({ entryId: existing.id, ...r })) });
    }
    if (existing.sparePartId) await db.sparePart.update({ where: { id: existing.sparePartId }, data: sparePartData });
    else await db.filterEntry.update({ where: { id: existing.id }, data: { sparePartId: (await db.sparePart.create({ data: sparePartData, select: { id: true } })).id } });
    tally(ctx, 'filter entries').updated++;
  }
  await applySchedules(ctx, schedules);
}

// ----------------------------------------------------------------------------------------------------------------- fluids

const capKey = (c: { kind: string; label: string | null; gradeText: string | null; litresMin: unknown; litresMax: unknown; notApplicable: boolean; intervalHoursMin: number | null; intervalHoursMax: number | null; rawText: string }): string =>
  [c.kind, c.label ?? '', c.gradeText ?? '', num(c.litresMin as number | null) ?? '', num(c.litresMax as number | null) ?? '', c.notApplicable ? 1 : 0, c.intervalHoursMin ?? '', c.intervalHoursMax ?? '', c.rawText].join('|');

async function applyFluids(ctx: Ctx, records: FluidRecord[], schedules: ScheduleRecord[]): Promise<void> {
  const { db } = ctx;
  const matcher = await loadMatcher(db);
  for (const rec of records) {
    const caps = rec.lines.map((l) => ({ kind: l.kind, label: l.label, gradeText: l.gradeText, litresMin: l.litresMin, litresMax: l.litresMax, notApplicable: l.notApplicable, intervalHoursMin: l.intervalMin, intervalHoursMax: l.intervalMax, rawText: l.rawText, sequence: l.sequence }));
    const scalars = { modelsQualifier: rec.modelsQualifier, notesText: rec.notesText, sourceFile: ctx.file, sourceSheet: rec.sheet, sourceRow: rec.row };
    const desired = desiredFitments(rec.tokens, rec.brands, matcher);
    const label = `Fluids for "${rec.modelsText}"`;
    countTiers(ctx, desired);
    reportUnmatched(ctx, rec.sheet, rec.row, label, desired);

    const existing = await db.fluidGroup.findFirst({ where: { brandText: rec.brandText, modelsText: rec.modelsText }, include: { capacities: { orderBy: { sequence: 'asc' } } } });
    if (!existing) {
      const group = await db.fluidGroup.create({ data: { brandText: rec.brandText, modelsText: rec.modelsText, ...scalars, importRunId: ctx.runId }, select: { id: true } });
      if (caps.length) await db.fluidCapacity.createMany({ data: caps.map((c) => ({ groupId: group.id, ...c })) });
      await syncFitments(db, { kind: 'fluid', id: group.id }, desired);
      tally(ctx, 'fluid groups').created++;
      continue;
    }
    if (existing.verificationStatus === 'VERIFIED') {
      tally(ctx, 'fluid groups').skippedVerified++;
      continue;
    }
    const scalarChanges = differing(existing as unknown as Record<string, unknown>, scalars);
    const capsChanged = existing.capacities.map(capKey).join('\n') !== caps.map(capKey).join('\n');
    const fitmentsChanged = await syncFitments(db, { kind: 'fluid', id: existing.id }, desired);
    if (scalarChanges.length === 0 && !capsChanged && !fitmentsChanged) {
      tally(ctx, 'fluid groups').unchanged++;
      continue;
    }
    if (scalarChanges.length) await db.fluidGroup.update({ where: { id: existing.id }, data: { ...scalars, importRunId: ctx.runId } });
    if (capsChanged) {
      await db.fluidCapacity.deleteMany({ where: { groupId: existing.id } });
      if (caps.length) await db.fluidCapacity.createMany({ data: caps.map((c) => ({ groupId: existing.id, ...c })) });
    }
    tally(ctx, 'fluid groups').updated++;
  }
  await applySchedules(ctx, schedules);
}

// -------------------------------------------------------------------------------------------------------------- schedules

async function applySchedules(ctx: Ctx, schedules: ScheduleRecord[]): Promise<void> {
  for (const s of schedules) {
    const data = {
      label: s.label,
      gradeText: s.gradeText,
      intervalHoursMin: s.intervalMin,
      intervalHoursMax: s.intervalMax,
      intervalMonths: s.intervalMonths,
      intervalText: s.intervalText,
      ruleText: s.ruleText,
      fitmentCheck: s.fitmentCheck,
      crossReference: s.crossReference,
      sourceFile: ctx.file,
      sourceSheet: s.sheet,
      sourceRow: s.row,
    };
    const existing = await ctx.db.maintenanceSchedule.findUnique({ where: { task: s.task } });
    if (!existing) {
      await ctx.db.maintenanceSchedule.create({ data: { task: s.task, ...data, importRunId: ctx.runId } });
      tally(ctx, 'maintenance schedules').created++;
    } else if (existing.verificationStatus === 'VERIFIED') tally(ctx, 'maintenance schedules').skippedVerified++;
    else if (differing(existing as unknown as Record<string, unknown>, data).length === 0) tally(ctx, 'maintenance schedules').unchanged++;
    else {
      await ctx.db.maintenanceSchedule.update({ where: { id: existing.id }, data: { ...data, importRunId: ctx.runId } });
      tally(ctx, 'maintenance schedules').updated++;
    }
  }
}
