import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { fileUrl } from '../tractors/tractors.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import type {
  CreateModelDto,
  EntityKind,
  FiltersQueryDto,
  FluidsQueryDto,
  ImportsQueryDto,
  IssuesQueryDto,
  LinkModelDto,
  ModelsQueryDto,
  ReferenceDto,
  SeriesQueryDto,
  SetScheduleDto,
  UnmappedQueryDto,
  UpdateCapacityDto,
  UpdateFilterDto,
  UpdateReferenceDto,
  UpdateSeriesDto,
} from './dto/admin.dto.js';
import type { MaintenanceTaskName } from './dto/intelligence.dto.js';
import { importWorkbook, rematchAll, type ImportReport } from './intelligence-import.js';
import { IntelligenceService } from './intelligence.service.js';
import { XlsxError } from './xlsx-reader.js';

const plain = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
const num = (v: Prisma.Decimal | number | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
const paging = (q: { page?: number; pageSize?: number }) => {
  const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 25));
  const page = Math.max(1, q.page ?? 1);
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
};
const insensitive = (q: string) => ({ contains: q, mode: 'insensitive' as const });

@Injectable()
export class IntelligenceAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly intelligence: IntelligenceService,
  ) {}

  private async must<T>(promise: Promise<T | null>, code: string, message: string): Promise<T> {
    const found = await promise;
    if (!found) throw new NotFoundException({ code, message });
    return found;
  }

  // ------------------------------------------------------------------------------------------------------- summary

  async summary() {
    const db = this.prisma;
    const [brands, series, models, filters, fluids, schedules, unmatchedFilters, unmatchedFluids, lastRun, inspection, specs] = await Promise.all([
      db.tractorBrand.count(),
      db.tractorSeries.count(),
      db.tractorModel.count(),
      db.filterEntry.groupBy({ by: ['verificationStatus'], _count: true }),
      db.fluidGroup.groupBy({ by: ['verificationStatus'], _count: true }),
      db.maintenanceSchedule.groupBy({ by: ['verificationStatus'], _count: true }),
      db.filterFitment.count({ where: { tier: 'UNMATCHED', entry: { isActive: true } } }),
      db.fluidGroupModel.count({ where: { tier: 'UNMATCHED', group: { isActive: true } } }),
      db.importRun.findFirst({ where: { dryRun: false }, orderBy: { startedAt: 'desc' }, select: { id: true, dataset: true, sourceFile: true, status: true, startedAt: true } }),
      db.maintenanceSchedule.findUnique({ where: { task: 'INSPECTION' }, select: { id: true } }),
      db.tractorSpec.groupBy({ by: ['isVerified'], _count: true }),
    ]);
    const by = (rows: { verificationStatus: string; _count: number }[]) => ({ UNVERIFIED: 0, NEEDS_REVIEW: 0, VERIFIED: 0, ...Object.fromEntries(rows.map((r) => [r.verificationStatus, r._count])) }) as Record<'UNVERIFIED' | 'NEEDS_REVIEW' | 'VERIFIED', number>;
    return {
      brands,
      series,
      models,
      filters: by(filters),
      fluids: by(fluids),
      schedules: by(schedules),
      specs: { verified: specs.find((s) => s.isVerified)?._count ?? 0, unverified: specs.find((s) => !s.isVerified)?._count ?? 0 },
      unmatchedModels: unmatchedFilters + unmatchedFluids,
      inspectionIntervalSet: inspection !== null,
      lastImport: lastRun ? { ...lastRun, startedAt: lastRun.startedAt.toISOString() } : null,
    };
  }

  // -------------------------------------------------------------------------------------------- series and models

  async listSeries(q: SeriesQueryDto) {
    const { page, pageSize, skip, take } = paging(q);
    const where: Prisma.TractorSeriesWhereInput = {
      ...(q.brandId ? { brandId: q.brandId } : {}),
      ...(q.status ? { verificationStatus: q.status } : {}),
      ...(q.q ? { OR: [{ name: insensitive(q.q) }, { brand: { name: insensitive(q.q) } }, { segment: insensitive(q.q) }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.tractorSeries.count({ where }),
      this.prisma.tractorSeries.findMany({ where, skip, take, orderBy: [{ brand: { name: 'asc' } }, { name: 'asc' }], include: { brand: { select: { id: true, name: true } }, _count: { select: { models: true } } } }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((s) => ({
        id: s.id,
        brand: s.brand,
        name: s.name,
        hpMin: num(s.hpMin),
        hpMax: num(s.hpMax),
        driveTypes: s.driveTypes,
        offers2wd: s.offers2wd,
        offers4wd: s.offers4wd,
        segment: s.segment,
        models: s._count.models,
        isActive: s.isActive,
        verificationStatus: s.verificationStatus,
        source: { file: s.sourceFile, sheet: s.sourceSheet, row: s.sourceRow },
      })),
    };
  }

  async updateSeries(id: string, dto: UpdateSeriesDto, actor: AuthContext, meta: RequestMeta) {
    const before = await this.must(this.prisma.tractorSeries.findUnique({ where: { id } }), 'SERIES_NOT_FOUND', 'That series was not found.');
    const hpMin = dto.hpMin ?? num(before.hpMin);
    const hpMax = dto.hpMax ?? num(before.hpMax);
    if (hpMin !== null && hpMax !== null && hpMin > hpMax) throw new UnprocessableEntityException({ code: 'HP_RANGE_INVALID', message: 'The lowest horsepower cannot be above the highest.' });
    await this.prisma.$transaction(async (tx) => {
      const offers2wd = dto.offers2wd ?? before.offers2wd;
      const offers4wd = dto.offers4wd ?? before.offers4wd;
      await tx.tractorSeries.update({
        where: { id },
        data: { hpMin: dto.hpMin, hpMax: dto.hpMax, offers2wd: dto.offers2wd, offers4wd: dto.offers4wd, driveTypes: dto.offers2wd !== undefined || dto.offers4wd !== undefined ? [offers2wd ? '2WD' : null, offers4wd ? '4WD' : null].filter(Boolean).join(' / ') : undefined, segment: dto.segment, isActive: dto.isActive, ...(before.verificationStatus === 'VERIFIED' ? { verificationStatus: 'NEEDS_REVIEW' as const } : {}) },
      });
      await this.audit.record(tx, { actor, meta, action: 'intelligence.series_update', entityType: 'tractor_series', entityId: id, before: plain({ hpMin: before.hpMin, hpMax: before.hpMax, offers2wd: before.offers2wd, offers4wd: before.offers4wd }), after: plain(dto) });
    });
    return { id };
  }

  async listModels(q: ModelsQueryDto) {
    const { page, pageSize, skip, take } = paging(q);
    const where: Prisma.TractorModelWhereInput = {
      ...(q.brandId ? { brandId: q.brandId } : {}),
      ...(q.seriesId ? { seriesId: q.seriesId } : {}),
      ...(q.status ? { verificationStatus: q.status } : {}),
      ...(q.specUnverified ? { NOT: { variants: { some: { spec: { isVerified: true } } } } } : {}),
      ...(q.q ? { OR: [{ name: insensitive(q.q) }, { brand: { name: insensitive(q.q) } }, { series: { name: insensitive(q.q) } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.tractorModel.count({ where }),
      this.prisma.tractorModel.findMany({
        where,
        skip,
        take,
        orderBy: [{ brand: { name: 'asc' } }, { name: 'asc' }],
        include: { brand: { select: { id: true, name: true } }, series: { select: { id: true, name: true } }, variants: { select: { id: true, name: true, spec: { select: { isVerified: true } } } } },
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((m) => ({
        id: m.id,
        brand: m.brand,
        series: m.series,
        name: m.name,
        nameNote: m.nameNote,
        nameDerived: m.nameDerived,
        sourceText: m.sourceText,
        horsepower: m.horsepower,
        imageUrl: fileUrl(m.imageFileId),
        isActive: m.isActive,
        variants: m.variants.map((v) => ({ id: v.id, name: v.name, hasSpec: v.spec !== null, specVerified: v.spec?.isVerified ?? false })),
        verificationStatus: m.verificationStatus,
        source: { file: m.sourceFile, sheet: m.sourceSheet, row: m.sourceRow },
      })),
    };
  }

  async createModel(dto: CreateModelDto, actor: AuthContext, meta: RequestMeta) {
    await this.must(this.prisma.tractorBrand.findUnique({ where: { id: dto.brandId } }), 'BRAND_NOT_FOUND', 'That brand was not found.');
    if (dto.seriesId) {
      const series = await this.must(this.prisma.tractorSeries.findUnique({ where: { id: dto.seriesId } }), 'SERIES_NOT_FOUND', 'That series was not found.');
      if (series.brandId !== dto.brandId) throw new UnprocessableEntityException({ code: 'SERIES_BRAND_MISMATCH', message: 'That series belongs to a different brand.' });
    }
    try {
      const model = await this.prisma.$transaction(async (tx) => {
        const created = await tx.tractorModel.create({ data: { brandId: dto.brandId, seriesId: dto.seriesId, name: dto.name.trim(), horsepower: dto.horsepower, category: dto.category }, select: { id: true } });
        await tx.tractorVariant.create({ data: { modelId: created.id, name: 'Standard' } });
        await this.audit.record(tx, { actor, meta, action: 'intelligence.model_create', entityType: 'tractor_model', entityId: created.id, after: plain(dto) });
        await rematchAll(tx); // a new model may complete filter and fluid rows that named it
        return created;
      });
      return { id: model.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'MODEL_EXISTS', message: 'That model already exists for the brand.' });
      throw error;
    }
  }

  /** What a customer or mechanic would be shown for this model: specs, oil, coolant, filters. The dashboard's preview. */
  async modelProfile(id: string) {
    await this.must(this.prisma.tractorModel.findUnique({ where: { id } }), 'TRACTOR_MODEL_NOT_FOUND', 'That tractor model was not found.');
    return this.intelligence.profileForModel(this.prisma, id, null);
  }

  async tractorProfile(id: string) {
    return this.intelligence.profileForTractor(this.prisma, id);
  }

  // ----------------------------------------------------------------------------------------------------- filters

  async listFilters(q: FiltersQueryDto) {
    const { page, pageSize, skip, take } = paging(q);
    const where: Prisma.FilterEntryWhereInput = {
      ...(q.brandId ? { OR: [{ brandId: q.brandId }, { fitments: { some: { tractorBrandId: q.brandId } } }] } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.status ? { verificationStatus: q.status } : {}),
      ...(q.hasUnmatched ? { fitments: { some: { tier: 'UNMATCHED' } } } : {}),
      ...(q.q
        ? { AND: [{ OR: [{ brandText: insensitive(q.q) }, { modelsText: insensitive(q.q) }, { categoryText: insensitive(q.q) }, { oemText: insensitive(q.q) }, { aftermarketText: insensitive(q.q) }, { interchangeText: insensitive(q.q) }, { references: { some: { partNumber: insensitive(q.q) } } }] }] }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.filterEntry.count({ where }),
      this.prisma.filterEntry.findMany({ where, skip, take, orderBy: [{ brandText: 'asc' }, { category: 'asc' }, { sourceRow: 'asc' }], include: { _count: { select: { references: true } }, fitments: { select: { tier: true } } } }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((e) => ({
        id: e.id,
        brandText: e.brandText,
        modelsText: e.modelsText,
        category: e.category,
        categoryText: e.categoryText,
        typeText: e.typeText,
        oemText: e.oemText,
        approxPrice: num(e.approxPrice),
        references: e._count.references,
        tiers: { exact: e.fitments.filter((f) => f.tier === 'EXACT').length, family: e.fitments.filter((f) => f.tier === 'FAMILY').length, group: e.fitments.filter((f) => f.tier === 'GROUP').length, unmatched: e.fitments.filter((f) => f.tier === 'UNMATCHED').length },
        isActive: e.isActive,
        verificationStatus: e.verificationStatus,
        source: { file: e.sourceFile, sheet: e.sourceSheet, row: e.sourceRow },
      })),
    };
  }

  async filterDetail(id: string) {
    const e = await this.must(
      this.prisma.filterEntry.findUnique({
        where: { id },
        include: { references: { orderBy: { sequence: 'asc' } }, fitments: { include: { tractorModel: { select: { id: true, name: true, brand: { select: { name: true } } } }, tractorBrand: { select: { id: true, name: true } } } }, sparePart: { select: { id: true, name: true, partNumber: true, isActive: true } } },
      }),
      'FILTER_NOT_FOUND',
      'That filter row was not found.',
    );
    return {
      id: e.id,
      brandText: e.brandText,
      modelsText: e.modelsText,
      modelsQualifier: e.modelsQualifier,
      category: e.category,
      categoryText: e.categoryText,
      typeText: e.typeText,
      original: { oem: e.oemText, aftermarket: e.aftermarketText, interchange: e.interchangeText, notes: e.notesText },
      notesText: e.notesText,
      approxPrice: num(e.approxPrice),
      intervalHoursMin: e.intervalHoursMin,
      intervalHoursMax: e.intervalHoursMax,
      sparePart: e.sparePart,
      isActive: e.isActive,
      verification: { status: e.verificationStatus, note: e.verificationNote, verifiedAt: e.verifiedAt?.toISOString() ?? null },
      source: { file: e.sourceFile, sheet: e.sourceSheet, row: e.sourceRow },
      references: e.references.map((r) => ({ id: r.id, kind: r.kind, brand: r.brand, partNumber: r.partNumber, description: r.description, priceHint: num(r.priceHint), note: r.note, inSet: r.inSet, rawText: r.rawText })),
      fitments: e.fitments.map((f) => ({ id: f.id, token: f.token, tier: f.tier, isManual: f.isManual, note: f.note, model: f.tractorModel ? { id: f.tractorModel.id, name: f.tractorModel.name, brand: f.tractorModel.brand.name } : null, brand: f.tractorBrand })),
    };
  }

  /** Editing a verified record puts it back to "needs review": the verification covered what was there before. */
  private async touch(tx: DbClient, kind: 'filter' | 'fluid' | 'schedule', id: string): Promise<void> {
    const reset = { verificationStatus: 'NEEDS_REVIEW' as const, verificationNote: 'Edited after it was verified. Check it again.', verifiedAt: null, verifiedById: null };
    if (kind === 'filter') await tx.filterEntry.updateMany({ where: { id, verificationStatus: 'VERIFIED' }, data: reset });
    else if (kind === 'fluid') await tx.fluidGroup.updateMany({ where: { id, verificationStatus: 'VERIFIED' }, data: reset });
    else await tx.maintenanceSchedule.updateMany({ where: { id, verificationStatus: 'VERIFIED' }, data: reset });
  }

  async updateFilter(id: string, dto: UpdateFilterDto, actor: AuthContext, meta: RequestMeta) {
    const before = await this.must(this.prisma.filterEntry.findUnique({ where: { id } }), 'FILTER_NOT_FOUND', 'That filter row was not found.');
    const min = dto.intervalHoursMin ?? before.intervalHoursMin;
    const max = dto.intervalHoursMax ?? before.intervalHoursMax;
    if (min !== null && max !== null && min > max) throw new UnprocessableEntityException({ code: 'INTERVAL_INVALID', message: 'The lowest interval cannot be above the highest.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.filterEntry.update({ where: { id }, data: { approxPrice: dto.approxPrice, notesText: dto.notesText, modelsQualifier: dto.modelsQualifier, intervalHoursMin: dto.intervalHoursMin, intervalHoursMax: dto.intervalHoursMax, isActive: dto.isActive } });
      if (before.sparePartId) await tx.sparePart.update({ where: { id: before.sparePartId }, data: { referencePrice: dto.approxPrice, isActive: dto.isActive } });
      await this.touch(tx, 'filter', id);
      await this.audit.record(tx, { actor, meta, action: 'intelligence.filter_update', entityType: 'filter_entry', entityId: id, before: plain({ approxPrice: before.approxPrice, intervalHoursMin: before.intervalHoursMin, intervalHoursMax: before.intervalHoursMax, isActive: before.isActive }), after: plain(dto) });
    });
    return { id };
  }

  private async entryOf(referenceId: string) {
    return this.must(this.prisma.filterPartReference.findUnique({ where: { id: referenceId } }), 'REFERENCE_NOT_FOUND', 'That part number was not found.');
  }

  async addReference(entryId: string, dto: ReferenceDto, actor: AuthContext, meta: RequestMeta) {
    await this.must(this.prisma.filterEntry.findUnique({ where: { id: entryId } }), 'FILTER_NOT_FOUND', 'That filter row was not found.');
    if (!dto.partNumber && !dto.description) throw new UnprocessableEntityException({ code: 'REFERENCE_EMPTY', message: 'Give a part number or a description.' });
    const created = await this.prisma.$transaction(async (tx) => {
      const last = await tx.filterPartReference.aggregate({ where: { entryId }, _max: { sequence: true } });
      const row = await tx.filterPartReference.create({
        data: { entryId, kind: dto.kind, brand: dto.brand ?? null, partNumber: dto.partNumber ?? null, description: dto.description ?? null, priceHint: dto.priceHint ?? null, note: dto.note ?? null, sequence: (last._max.sequence ?? -1) + 1, rawText: [dto.brand, dto.partNumber ?? dto.description].filter(Boolean).join(' ') },
      });
      await this.touch(tx, 'filter', entryId);
      await this.audit.record(tx, { actor, meta, action: 'intelligence.reference_add', entityType: 'filter_entry', entityId: entryId, after: plain(dto) });
      return row;
    });
    return { id: created.id };
  }

  async updateReference(id: string, dto: UpdateReferenceDto, actor: AuthContext, meta: RequestMeta) {
    const ref = await this.entryOf(id);
    const partNumber = dto.partNumber ?? ref.partNumber;
    const description = dto.description ?? ref.description;
    if (!partNumber && !description) throw new UnprocessableEntityException({ code: 'REFERENCE_EMPTY', message: 'A reference needs a part number or a description.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.filterPartReference.update({ where: { id }, data: { brand: dto.brand, partNumber: dto.partNumber, description: dto.description, priceHint: dto.priceHint, note: dto.note } });
      await this.touch(tx, 'filter', ref.entryId);
      await this.audit.record(tx, { actor, meta, action: 'intelligence.reference_update', entityType: 'filter_entry', entityId: ref.entryId, before: plain({ partNumber: ref.partNumber, brand: ref.brand }), after: plain(dto) });
    });
    return { id };
  }

  async deleteReference(id: string, actor: AuthContext, meta: RequestMeta) {
    const ref = await this.entryOf(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.filterPartReference.delete({ where: { id } });
      await this.touch(tx, 'filter', ref.entryId);
      await this.audit.record(tx, { actor, meta, action: 'intelligence.reference_delete', entityType: 'filter_entry', entityId: ref.entryId, before: plain({ partNumber: ref.partNumber, brand: ref.brand, rawText: ref.rawText }) });
    });
    return { id };
  }

  // ------------------------------------------------------------------------------------------------------ fluids

  async listFluids(q: FluidsQueryDto) {
    const { page, pageSize, skip, take } = paging(q);
    const where: Prisma.FluidGroupWhereInput = {
      ...(q.status ? { verificationStatus: q.status } : {}),
      ...(q.q ? { OR: [{ brandText: insensitive(q.q) }, { modelsText: insensitive(q.q) }, { notesText: insensitive(q.q) }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.fluidGroup.count({ where }),
      this.prisma.fluidGroup.findMany({ where, skip, take, orderBy: [{ brandText: 'asc' }, { sourceRow: 'asc' }], include: { capacities: { orderBy: { sequence: 'asc' } }, models: { select: { tier: true } } } }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((g) => ({
        id: g.id,
        brandText: g.brandText,
        modelsText: g.modelsText,
        modelsQualifier: g.modelsQualifier,
        notesText: g.notesText,
        capacities: g.capacities.map((c) => ({ id: c.id, kind: c.kind, label: c.label, gradeText: c.gradeText, litresMin: num(c.litresMin), litresMax: num(c.litresMax), notApplicable: c.notApplicable, intervalHoursMin: c.intervalHoursMin, intervalHoursMax: c.intervalHoursMax, rawText: c.rawText })),
        tiers: { exact: g.models.filter((m) => m.tier === 'EXACT').length, family: g.models.filter((m) => m.tier === 'FAMILY').length, group: g.models.filter((m) => m.tier === 'GROUP').length, unmatched: g.models.filter((m) => m.tier === 'UNMATCHED').length },
        isActive: g.isActive,
        verificationStatus: g.verificationStatus,
        verificationNote: g.verificationNote,
        source: { file: g.sourceFile, sheet: g.sourceSheet, row: g.sourceRow },
      })),
    };
  }

  async fluidDetail(id: string) {
    const g = await this.must(
      this.prisma.fluidGroup.findUnique({ where: { id }, include: { models: { include: { tractorModel: { select: { id: true, name: true, brand: { select: { name: true } } } }, tractorBrand: { select: { id: true, name: true } } } } } }),
      'FLUID_GROUP_NOT_FOUND',
      'That oil and coolant row was not found.',
    );
    return { id: g.id, fitments: g.models.map((f) => ({ id: f.id, token: f.token, tier: f.tier, isManual: f.isManual, note: f.note, model: f.tractorModel ? { id: f.tractorModel.id, name: f.tractorModel.name, brand: f.tractorModel.brand.name } : null, brand: f.tractorBrand })) };
  }

  async updateCapacity(id: string, dto: UpdateCapacityDto, actor: AuthContext, meta: RequestMeta) {
    const cap = await this.must(this.prisma.fluidCapacity.findUnique({ where: { id } }), 'CAPACITY_NOT_FOUND', 'That fluid line was not found.');
    const lo = dto.litresMin ?? num(cap.litresMin);
    const hi = dto.litresMax ?? num(cap.litresMax);
    if (lo !== null && hi !== null && lo > hi) throw new UnprocessableEntityException({ code: 'CAPACITY_INVALID', message: 'The smallest quantity cannot be above the largest.' });
    const imin = dto.intervalHoursMin ?? cap.intervalHoursMin;
    const imax = dto.intervalHoursMax ?? cap.intervalHoursMax;
    if (imin !== null && imax !== null && imin > imax) throw new UnprocessableEntityException({ code: 'INTERVAL_INVALID', message: 'The lowest interval cannot be above the highest.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.fluidCapacity.update({ where: { id }, data: { gradeText: dto.gradeText, litresMin: dto.litresMin, litresMax: dto.litresMax, intervalHoursMin: dto.intervalHoursMin, intervalHoursMax: dto.intervalHoursMax } });
      await this.touch(tx, 'fluid', cap.groupId);
      await this.audit.record(tx, { actor, meta, action: 'intelligence.capacity_update', entityType: 'fluid_group', entityId: cap.groupId, before: plain({ gradeText: cap.gradeText, litresMin: cap.litresMin, litresMax: cap.litresMax }), after: plain(dto) });
    });
    return { id };
  }

  // --------------------------------------------------------------------------------------------------- schedules

  async listSchedules() {
    const rows = await this.prisma.maintenanceSchedule.findMany({ orderBy: { task: 'asc' } });
    return {
      items: rows.map((s) => ({ id: s.id, task: s.task, label: s.label, gradeText: s.gradeText, intervalHoursMin: s.intervalHoursMin, intervalHoursMax: s.intervalHoursMax, intervalMonths: s.intervalMonths, intervalText: s.intervalText, ruleText: s.ruleText, fitmentCheck: s.fitmentCheck, verificationStatus: s.verificationStatus, verificationNote: s.verificationNote, source: { file: s.sourceFile, sheet: s.sourceSheet, row: s.sourceRow } })),
      /** Tasks the spreadsheets give no interval for. General inspection is among them: it stays unset until an admin decides. */
      notSet: (['ENGINE_OIL_CHANGE', 'OIL_FILTER', 'FUEL_FILTER', 'HYDRAULIC_OIL', 'HYDRAULIC_FILTER', 'AIR_FILTER', 'GEAR_OIL', 'STEERING_OIL', 'COOLANT', 'INSPECTION'] as const).filter((t) => !rows.some((r) => r.task === t)),
    };
  }

  /** Sets (or creates) the general rule for one job. This is how the general inspection interval is decided: by an admin, not a spreadsheet. */
  async setSchedule(task: MaintenanceTaskName, dto: SetScheduleDto, actor: AuthContext, meta: RequestMeta) {
    if (dto.intervalHoursMin !== undefined && dto.intervalHoursMax !== undefined && dto.intervalHoursMin > dto.intervalHoursMax) throw new UnprocessableEntityException({ code: 'INTERVAL_INVALID', message: 'The lowest interval cannot be above the highest.' });
    const existing = await this.prisma.maintenanceSchedule.findUnique({ where: { task } });
    if (!existing && dto.intervalHoursMin === undefined && dto.intervalMonths === undefined) throw new UnprocessableEntityException({ code: 'INTERVAL_REQUIRED', message: 'Give an interval in hours or months.' });
    const id = await this.prisma.$transaction(async (tx) => {
      const row = existing
        ? await tx.maintenanceSchedule.update({ where: { task }, data: { label: dto.label, gradeText: dto.gradeText, intervalHoursMin: dto.intervalHoursMin, intervalHoursMax: dto.intervalHoursMax ?? dto.intervalHoursMin, intervalMonths: dto.intervalMonths, ruleText: dto.ruleText } })
        : await tx.maintenanceSchedule.create({ data: { task, label: dto.label ?? task.toLowerCase().replace(/_/g, ' '), gradeText: dto.gradeText, intervalHoursMin: dto.intervalHoursMin, intervalHoursMax: dto.intervalHoursMax ?? dto.intervalHoursMin, intervalMonths: dto.intervalMonths, ruleText: dto.ruleText, sourceFile: 'Set by an admin', sourceSheet: null, sourceRow: null } });
      await this.touch(tx, 'schedule', row.id);
      await this.audit.record(tx, { actor, meta, action: 'intelligence.schedule_set', entityType: 'maintenance_schedule', entityId: row.id, before: plain(existing ? { intervalHoursMin: existing.intervalHoursMin, intervalHoursMax: existing.intervalHoursMax, intervalMonths: existing.intervalMonths } : null), after: plain({ task, ...dto }) });
      return row.id;
    });
    return { id };
  }

  // ------------------------------------------------------------------------------------ fitments and unmapped models

  /** Tokens a spreadsheet row named that are not tied to any catalogue model: the dashboard's to-do list. */
  async unmapped(q: UnmappedQueryDto) {
    const { page, pageSize, skip, take } = paging(q);
    const textFilter = q.q ? { token: insensitive(q.q) } : {};
    const [filters, fluids] = await Promise.all([
      this.prisma.filterFitment.findMany({ where: { tier: 'UNMATCHED', isManual: false, entry: { isActive: true }, ...textFilter }, include: { entry: { select: { id: true, brandText: true, modelsText: true, categoryText: true, sourceRow: true } } } }),
      this.prisma.fluidGroupModel.findMany({ where: { tier: 'UNMATCHED', isManual: false, group: { isActive: true }, ...textFilter }, include: { group: { select: { id: true, brandText: true, modelsText: true, sourceRow: true } } } }),
    ]);
    const all = [
      ...filters.map((f) => ({ kind: 'filter' as const, fitmentId: f.id, token: f.token, brandId: f.tractorBrandId, ownerId: f.entry.id, brandText: f.entry.brandText, modelsText: f.entry.modelsText, context: f.entry.categoryText, row: f.entry.sourceRow })),
      ...fluids.map((f) => ({ kind: 'fluid' as const, fitmentId: f.id, token: f.token, brandId: f.tractorBrandId, ownerId: f.group.id, brandText: f.group.brandText, modelsText: f.group.modelsText, context: 'Oil and coolant', row: f.group.sourceRow })),
    ].sort((a, b) => a.brandText.localeCompare(b.brandText) || a.token.localeCompare(b.token));
    return { total: all.length, page, pageSize, items: all.slice(skip, skip + take) };
  }

  /** An admin ties a row to a model by hand. The link is marked manual, so a later import never removes or changes it. */
  async link(kind: 'filter' | 'fluid', fitmentId: string, dto: LinkModelDto, actor: AuthContext, meta: RequestMeta) {
    const model = await this.must(this.prisma.tractorModel.findUnique({ where: { id: dto.modelId }, select: { id: true, brandId: true, name: true } }), 'TRACTOR_MODEL_NOT_FOUND', 'That tractor model was not found.');
    const note = dto.note?.trim() || 'Linked by an admin.';
    await this.prisma.$transaction(async (tx) => {
      if (kind === 'filter') {
        const f = await this.must(tx.filterFitment.findUnique({ where: { id: fitmentId } }), 'FITMENT_NOT_FOUND', 'That model entry was not found.');
        await tx.filterFitment.update({ where: { id: fitmentId }, data: { tractorModelId: model.id, tractorBrandId: model.brandId, tier: 'EXACT', isManual: true, note } });
        await this.touch(tx, 'filter', f.entryId);
        await this.audit.record(tx, { actor, meta, action: 'intelligence.fitment_link', entityType: 'filter_entry', entityId: f.entryId, after: plain({ token: f.token, modelId: model.id, note }) });
      } else {
        const f = await this.must(tx.fluidGroupModel.findUnique({ where: { id: fitmentId } }), 'FITMENT_NOT_FOUND', 'That model entry was not found.');
        await tx.fluidGroupModel.update({ where: { id: fitmentId }, data: { tractorModelId: model.id, tractorBrandId: model.brandId, tier: 'EXACT', isManual: true, note } });
        await this.touch(tx, 'fluid', f.groupId);
        await this.audit.record(tx, { actor, meta, action: 'intelligence.fitment_link', entityType: 'fluid_group', entityId: f.groupId, after: plain({ token: f.token, modelId: model.id, note }) });
      }
    });
    return { fitmentId, modelId: model.id };
  }

  async addFitment(kind: 'filter' | 'fluid', ownerId: string, dto: LinkModelDto, actor: AuthContext, meta: RequestMeta) {
    const model = await this.must(this.prisma.tractorModel.findUnique({ where: { id: dto.modelId }, select: { id: true, brandId: true, name: true } }), 'TRACTOR_MODEL_NOT_FOUND', 'That tractor model was not found.');
    const note = dto.note?.trim() || 'Added by an admin.';
    const id = await this.prisma.$transaction(async (tx) => {
      let created: { id: string };
      if (kind === 'filter') {
        await this.must(tx.filterEntry.findUnique({ where: { id: ownerId } }), 'FILTER_NOT_FOUND', 'That filter row was not found.');
        created = await tx.filterFitment.create({ data: { entryId: ownerId, token: model.name, tractorModelId: model.id, tractorBrandId: model.brandId, tier: 'EXACT', isManual: true, note } });
        await this.touch(tx, 'filter', ownerId);
      } else {
        await this.must(tx.fluidGroup.findUnique({ where: { id: ownerId } }), 'FLUID_GROUP_NOT_FOUND', 'That oil and coolant row was not found.');
        created = await tx.fluidGroupModel.create({ data: { groupId: ownerId, token: model.name, tractorModelId: model.id, tractorBrandId: model.brandId, tier: 'EXACT', isManual: true, note } });
        await this.touch(tx, 'fluid', ownerId);
      }
      await this.audit.record(tx, { actor, meta, action: 'intelligence.fitment_add', entityType: kind === 'filter' ? 'filter_entry' : 'fluid_group', entityId: ownerId, after: plain({ modelId: model.id, note }) });
      return created.id;
    });
    return { id };
  }

  async removeFitment(kind: 'filter' | 'fluid', fitmentId: string, actor: AuthContext, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      if (kind === 'filter') {
        const f = await this.must(tx.filterFitment.findUnique({ where: { id: fitmentId } }), 'FITMENT_NOT_FOUND', 'That model entry was not found.');
        await tx.filterFitment.delete({ where: { id: fitmentId } });
        await this.touch(tx, 'filter', f.entryId);
        await this.audit.record(tx, { actor, meta, action: 'intelligence.fitment_remove', entityType: 'filter_entry', entityId: f.entryId, before: plain({ token: f.token, tier: f.tier, modelId: f.tractorModelId }) });
      } else {
        const f = await this.must(tx.fluidGroupModel.findUnique({ where: { id: fitmentId } }), 'FITMENT_NOT_FOUND', 'That model entry was not found.');
        await tx.fluidGroupModel.delete({ where: { id: fitmentId } });
        await this.touch(tx, 'fluid', f.groupId);
        await this.audit.record(tx, { actor, meta, action: 'intelligence.fitment_remove', entityType: 'fluid_group', entityId: f.groupId, before: plain({ token: f.token, tier: f.tier, modelId: f.tractorModelId }) });
      }
    });
    return { fitmentId };
  }

  // ----------------------------------------------------------------------------------------------- verification

  /**
   * Marks a record as checked against the manufacturer's own documents. The note says what it was checked against and is
   * required (the database refuses VERIFIED without one). A verified record is never changed by an import.
   */
  async verify(kind: EntityKind, id: string, note: string, actor: AuthContext, meta: RequestMeta) {
    const data = { verificationStatus: 'VERIFIED' as const, verificationNote: note, verifiedAt: new Date(), verifiedById: actor.userId };
    await this.prisma.$transaction(async (tx) => {
      const count =
        kind === 'filter' ? (await tx.filterEntry.updateMany({ where: { id }, data })).count
        : kind === 'fluid' ? (await tx.fluidGroup.updateMany({ where: { id }, data })).count
        : kind === 'schedule' ? (await tx.maintenanceSchedule.updateMany({ where: { id }, data })).count
        : kind === 'series' ? (await tx.tractorSeries.updateMany({ where: { id }, data: { verificationStatus: 'VERIFIED' } })).count
        : (await tx.tractorModel.updateMany({ where: { id }, data: { verificationStatus: 'VERIFIED' } })).count;
      if (count === 0) throw new NotFoundException({ code: 'NOT_FOUND', message: 'That record was not found.' });
      await this.audit.record(tx, { actor, meta, action: 'intelligence.verify', entityType: kind, entityId: id, after: plain({ note }) });
    });
    return { id, status: 'VERIFIED' };
  }

  async unverify(kind: EntityKind, id: string, note: string | undefined, actor: AuthContext, meta: RequestMeta) {
    const data = { verificationStatus: 'NEEDS_REVIEW' as const, verificationNote: note ?? 'Marked for review by an admin.', verifiedAt: null, verifiedById: null };
    await this.prisma.$transaction(async (tx) => {
      const count =
        kind === 'filter' ? (await tx.filterEntry.updateMany({ where: { id }, data })).count
        : kind === 'fluid' ? (await tx.fluidGroup.updateMany({ where: { id }, data })).count
        : kind === 'schedule' ? (await tx.maintenanceSchedule.updateMany({ where: { id }, data })).count
        : kind === 'series' ? (await tx.tractorSeries.updateMany({ where: { id }, data: { verificationStatus: 'NEEDS_REVIEW' } })).count
        : (await tx.tractorModel.updateMany({ where: { id }, data: { verificationStatus: 'NEEDS_REVIEW' } })).count;
      if (count === 0) throw new NotFoundException({ code: 'NOT_FOUND', message: 'That record was not found.' });
      await this.audit.record(tx, { actor, meta, action: 'intelligence.unverify', entityType: kind, entityId: id, after: plain({ note: note ?? null }) });
    });
    return { id, status: 'NEEDS_REVIEW' };
  }

  // ------------------------------------------------------------------------------------------------------ imports

  /** Reads an uploaded workbook, records the run, and (unless it is a dry run) saves it. The body is the raw .xlsx file. */
  async upload(body: unknown, originalName: string | undefined, dryRun: boolean, actor: AuthContext, meta: RequestMeta): Promise<ImportReport> {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Send the .xlsx file as the request body (Content-Type application/vnd.openxmlformats-officedocument.spreadsheetml.sheet).' });
    let decoded = originalName ?? 'upload.xlsx';
    try {
      decoded = decodeURIComponent(decoded); // the dashboard sends the name URL-encoded
    } catch {
      /* not encoded: use it as it is */
    }
    const sourceFile = decoded.replace(/[^\w .()+-]/g, '_').slice(0, 120);
    let report: ImportReport;
    try {
      report = await importWorkbook(this.prisma, new Uint8Array(body), { sourceFile, actorUserId: actor.userId, dryRun });
    } catch (error) {
      if (error instanceof XlsxError) throw new UnprocessableEntityException({ code: 'WORKBOOK_UNREADABLE', message: error.message });
      throw error;
    }
    await this.audit.record(this.prisma, { actor, meta, action: dryRun ? 'intelligence.import_dry_run' : 'intelligence.import', entityType: 'import_run', entityId: report.runId ?? 'none', after: plain({ dataset: report.dataset, sourceFile, status: report.status, created: report.created, updated: report.updated, unchanged: report.unchanged, skippedVerified: report.skippedVerified }) });
    return report;
  }

  async listImports(q: ImportsQueryDto) {
    const { page, pageSize, skip, take } = paging(q);
    const where: Prisma.ImportRunWhereInput = q.q ? { OR: [{ sourceFile: insensitive(q.q) }, { dataset: insensitive(q.q) }] } : {};
    const [total, rows] = await Promise.all([
      this.prisma.importRun.count({ where }),
      this.prisma.importRun.findMany({ where, skip, take, orderBy: { startedAt: 'desc' }, include: { actor: { select: { id: true, email: true } } } }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((r) => ({
        id: r.id,
        dataset: r.dataset,
        sourceFile: r.sourceFile,
        sourceSha256: r.sourceSha256,
        status: r.status,
        dryRun: r.dryRun,
        by: r.actor?.email ?? null,
        rowsRead: r.rowsRead,
        created: r.created,
        updated: r.updated,
        unchanged: r.unchanged,
        skippedVerified: r.skippedVerified,
        issueCount: r.issueCount,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt?.toISOString() ?? null,
      })),
    };
  }

  async importDetail(id: string, q: IssuesQueryDto) {
    const run = await this.must(this.prisma.importRun.findUnique({ where: { id }, include: { sheets: true, actor: { select: { email: true } } } }), 'IMPORT_NOT_FOUND', 'That import was not found.');
    const { page, pageSize, skip, take } = paging(q);
    const where: Prisma.ImportIssueWhereInput = { runId: id, ...(q.severity ? { severity: q.severity } : {}), ...(q.q ? { message: insensitive(q.q) } : {}) };
    const [total, issues, severities] = await Promise.all([
      this.prisma.importIssue.count({ where }),
      this.prisma.importIssue.findMany({ where, skip, take, orderBy: [{ severity: 'desc' }, { sheet: 'asc' }, { rowNumber: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.importIssue.groupBy({ by: ['severity'], where: { runId: id }, _count: true }),
    ]);
    return {
      run: { id: run.id, dataset: run.dataset, sourceFile: run.sourceFile, sourceSha256: run.sourceSha256, status: run.status, dryRun: run.dryRun, by: run.actor?.email ?? null, rowsRead: run.rowsRead, created: run.created, updated: run.updated, unchanged: run.unchanged, skippedVerified: run.skippedVerified, issueCount: run.issueCount, startedAt: run.startedAt.toISOString(), finishedAt: run.finishedAt?.toISOString() ?? null },
      sheets: run.sheets.map((s) => ({ sheet: s.sheet, rowsDeclared: s.rowsDeclared, rowsWithData: s.rowsWithData, rowsImported: s.rowsImported, role: s.role })),
      severities: Object.fromEntries(severities.map((s) => [s.severity, s._count])),
      issues: { total, page, pageSize, items: issues.map((i) => ({ id: i.id, sheet: i.sheet, row: i.rowNumber, severity: i.severity, code: i.code, message: i.message })) },
    };
  }
}
