import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { fmt, money } from '../../common/money.js';
import { FileSensitivity, Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { FilesService } from '../files/files.service.js';
import type { CreatePartDto, CreateVariantDto, FitmentDto, PartQueryDto, UpdateBrandDto, UpdateModelDto, UpdatePartDto, UpdateVariantDto } from './dto/tractors.dto.js';
import { importTractorDataset, parseDataset, type ImportMode } from './tractor-import.js';
import { GROUP_ORDER, parseSpecInput, SPEC_FIELDS, specColumns, specGroups, specRaw, type SpecGroupView } from './spec-fields.js';

export const fileUrl = (id: string | null | undefined): string | null => (id ? `/files/${id}` : null);

export interface SpecSheet {
  isVerified: boolean;
  source: string | null;
  /** The page the figures were checked against. A verified specification always has one; null on an unverified one. */
  sourceUrl: string | null;
  notes: string | null;
  groups: SpecGroupView[];
}

export interface TechnicalSheet {
  model: { id: string; brand: string; name: string; horsepower: number | null; category: string | null; imageUrl: string | null };
  variant: { id: string; name: string; driveType: string | null; yearFrom: number | null; yearTo: number | null } | null;
  /** null: nobody has entered a specification for this tractor yet. */
  spec: SpecSheet | null;
  compatibleParts: { id: string; name: string; brand: string | null; partNumber: string | null; category: string | null; position: string | null; notes: string | null }[];
}

const plain = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

@Injectable()
export class TractorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  private async must<T>(promise: Promise<T | null>, code: string, message: string): Promise<T> {
    const found = await promise;
    if (!found) throw new NotFoundException({ code, message });
    return found;
  }

  // ---------------------------------------------------------------------------------------------- reads

  sheetOf(spec: Prisma.TractorSpecGetPayload<object> | null): SpecSheet | null {
    return spec ? { isVerified: spec.isVerified, source: spec.source, sourceUrl: spec.sourceUrl, notes: spec.notes, groups: specGroups(spec) } : null;
  }

  /** One model with each variant and its specification, for the customer catalogue and the apps. */
  async modelDetail(modelId: string) {
    const model = await this.must(
      this.prisma.tractorModel.findFirst({
        where: { id: modelId, isActive: true },
        include: { brand: true, variants: { where: { isActive: true }, orderBy: { name: 'asc' }, include: { spec: true } } },
      }),
      'TRACTOR_MODEL_NOT_FOUND',
      'That tractor model was not found.',
    );
    return {
      id: model.id,
      brand: model.brand.name,
      name: model.name,
      horsepower: model.horsepower,
      category: model.category,
      imageUrl: fileUrl(model.imageFileId),
      variants: model.variants.map((v) => ({ id: v.id, name: v.name, driveType: v.driveType, yearFrom: v.yearFrom, yearTo: v.yearTo, spec: this.sheetOf(v.spec) })),
    };
  }

  /**
   * Everything a mechanic or admin needs to know about a customer's tractor: the model, the variant, the full
   * specification and the spare parts recorded as fitting it. Falls back to the model's only variant when the
   * customer did not choose one.
   */
  async technicalSheet(db: DbClient, tractor: { tractorModelId: string | null; tractorVariantId: string | null }): Promise<TechnicalSheet | null> {
    if (!tractor.tractorModelId) return null;
    const model = await db.tractorModel.findUnique({ where: { id: tractor.tractorModelId }, include: { brand: true, variants: { where: { isActive: true }, include: { spec: true } } } });
    if (!model) return null;
    const variant = (tractor.tractorVariantId ? model.variants.find((v) => v.id === tractor.tractorVariantId) : undefined) ?? (model.variants.length === 1 ? model.variants[0] : undefined) ?? null;
    const fitments = await db.sparePartFitment.findMany({
      where: { OR: [{ tractorModelId: model.id }, ...(variant ? [{ tractorVariantId: variant.id }] : [])], sparePart: { isActive: true, deletedAt: null } },
      include: { sparePart: { include: { category: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      model: { id: model.id, brand: model.brand.name, name: model.name, horsepower: model.horsepower, category: model.category, imageUrl: fileUrl(model.imageFileId) },
      variant: variant ? { id: variant.id, name: variant.name, driveType: variant.driveType, yearFrom: variant.yearFrom, yearTo: variant.yearTo } : null,
      spec: this.sheetOf(variant?.spec ?? null),
      compatibleParts: fitments.map((f) => ({
        id: f.id,
        name: f.sparePart.name,
        brand: f.sparePart.brand,
        partNumber: f.sparePart.partNumber,
        category: f.sparePart.category?.name ?? null,
        position: f.position,
        notes: f.notes,
      })),
    };
  }

  // ---------------------------------------------------------------------------------------------- admin reads

  /** The specification form, as data: the editor draws itself from this, so it can never drift from the validation. */
  specFields() {
    return {
      groups: [...GROUP_ORDER],
      fields: SPEC_FIELDS.map((f) => ({ key: f.key, label: f.label, group: f.group, type: f.type, unit: f.unit ?? null, min: f.min ?? null, max: f.max ?? null })),
    };
  }

  async adminTree() {
    const brands = await this.prisma.tractorBrand.findMany({
      orderBy: { name: 'asc' },
      include: { tractorModels: { orderBy: { name: 'asc' }, include: { variants: { orderBy: { name: 'asc' }, include: { spec: { select: { isVerified: true, id: true } } } } } } },
    });
    return brands.map((b) => ({
      id: b.id,
      name: b.name,
      isActive: b.isActive,
      models: b.tractorModels.map((m) => ({
        id: m.id,
        name: m.name,
        horsepower: m.horsepower,
        category: m.category,
        isActive: m.isActive,
        imageUrl: fileUrl(m.imageFileId),
        variants: m.variants.map((v) => ({ id: v.id, name: v.name, driveType: v.driveType, yearFrom: v.yearFrom, yearTo: v.yearTo, isActive: v.isActive, hasSpec: v.spec !== null, isVerified: v.spec?.isVerified ?? false })),
      })),
    }));
  }

  async adminVariant(id: string) {
    const v = await this.must(
      this.prisma.tractorVariant.findUnique({ where: { id }, include: { spec: true, model: { include: { brand: true } }, sparePartFitments: { include: { sparePart: true } } } }),
      'VARIANT_NOT_FOUND',
      'That variant was not found.',
    );
    const modelFitments = await this.prisma.sparePartFitment.findMany({ where: { tractorModelId: v.modelId }, include: { sparePart: true } });
    const fit = (f: (typeof modelFitments)[number], scope: 'variant' | 'model') => ({ id: f.id, scope, sparePartId: f.sparePartId, name: f.sparePart.name, partNumber: f.sparePart.partNumber, position: f.position, notes: f.notes });
    return {
      id: v.id,
      name: v.name,
      driveType: v.driveType,
      yearFrom: v.yearFrom,
      yearTo: v.yearTo,
      isActive: v.isActive,
      model: { id: v.model.id, name: v.model.name, brand: v.model.brand.name, horsepower: v.model.horsepower },
      spec: specRaw(v.spec),
      fitments: [...v.sparePartFitments.map((f) => fit(f, 'variant')), ...modelFitments.map((f) => fit(f, 'model'))],
    };
  }

  // ---------------------------------------------------------------------------------------------- admin writes

  async updateBrand(id: string, dto: UpdateBrandDto, actor: AuthContext, meta: RequestMeta) {
    const before = await this.must(this.prisma.tractorBrand.findUnique({ where: { id } }), 'BRAND_NOT_FOUND', 'That brand was not found.');
    if (dto.name !== undefined) await this.assertNameFree('brand', {}, dto.name, id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.tractorBrand.update({ where: { id }, data: { name: dto.name?.trim(), isActive: dto.isActive } });
        await this.audit.record(tx, { actor, meta, action: 'catalogue.brand_update', entityType: 'tractor_brand', entityId: id, before: { name: before.name, isActive: before.isActive }, after: plain(dto) });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'BRAND_EXISTS', message: 'That brand already exists.' });
      throw error;
    }
    return { id };
  }

  async updateModel(id: string, dto: UpdateModelDto, actor: AuthContext, meta: RequestMeta) {
    const before = await this.must(this.prisma.tractorModel.findUnique({ where: { id } }), 'TRACTOR_MODEL_NOT_FOUND', 'That tractor model was not found.');
    if (dto.name !== undefined) await this.assertNameFree('model', { brandId: before.brandId }, dto.name, id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.tractorModel.update({ where: { id }, data: { name: dto.name?.trim(), horsepower: dto.horsepower, category: dto.category?.trim(), isActive: dto.isActive } });
        await this.audit.record(tx, { actor, meta, action: 'catalogue.model_update', entityType: 'tractor_model', entityId: id, before: { name: before.name, horsepower: before.horsepower, isActive: before.isActive }, after: plain(dto) });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'MODEL_EXISTS', message: 'That model already exists for the brand.' });
      throw error;
    }
    return { id };
  }

  async setModelImage(id: string, body: unknown, originalName: string | undefined, actor: AuthContext, meta: RequestMeta) {
    await this.must(this.prisma.tractorModel.findUnique({ where: { id } }), 'TRACTOR_MODEL_NOT_FOUND', 'That tractor model was not found.');
    const file = await this.prisma.$transaction(async (tx) => {
      const saved = await this.files.saveImage(tx, actor, body, originalName, FileSensitivity.PUBLIC_MEDIA);
      await tx.tractorModel.update({ where: { id }, data: { imageFileId: saved.id } });
      await this.audit.record(tx, { actor, meta, action: 'catalogue.model_image', entityType: 'tractor_model', entityId: id, after: { fileId: saved.id, sizeBytes: saved.sizeBytes } });
      return saved;
    });
    return { id, imageUrl: fileUrl(file.id) };
  }

  async createVariant(modelId: string, dto: CreateVariantDto, actor: AuthContext, meta: RequestMeta) {
    await this.must(this.prisma.tractorModel.findUnique({ where: { id: modelId } }), 'TRACTOR_MODEL_NOT_FOUND', 'That tractor model was not found.');
    this.checkYears(dto.yearFrom, dto.yearTo);
    await this.assertNameFree('variant', { modelId }, dto.name);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.tractorVariant.create({ data: { modelId, name: dto.name.trim(), driveType: dto.driveType?.trim(), yearFrom: dto.yearFrom, yearTo: dto.yearTo } });
        await this.audit.record(tx, { actor, meta, action: 'catalogue.variant_create', entityType: 'tractor_variant', entityId: created.id, after: { modelId, name: created.name } });
        return created;
      });
      return { id: row.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'VARIANT_EXISTS', message: 'That variant already exists for the model.' });
      throw error;
    }
  }

  /**
   * The database already refuses an exact duplicate; this also refuses one that differs only by capital letters
   * ("Cab" and "cab"), which is what the importer treats as the same thing. `exceptId` is the row being renamed.
   */
  private async assertNameFree(kind: 'brand' | 'model' | 'variant', scope: { brandId?: string; modelId?: string }, name: string, exceptId?: string): Promise<void> {
    const where = { name: { equals: name.trim(), mode: 'insensitive' as const }, ...(exceptId ? { id: { not: exceptId } } : {}) };
    const taken =
      kind === 'brand'
        ? await this.prisma.tractorBrand.findFirst({ where, select: { id: true } })
        : kind === 'model'
          ? await this.prisma.tractorModel.findFirst({ where: { ...where, brandId: scope.brandId }, select: { id: true } })
          : await this.prisma.tractorVariant.findFirst({ where: { ...where, modelId: scope.modelId }, select: { id: true } });
    if (taken) {
      const code = { brand: 'BRAND_EXISTS', model: 'MODEL_EXISTS', variant: 'VARIANT_EXISTS' }[kind];
      const message = { brand: 'That brand already exists.', model: 'That model already exists for the brand.', variant: 'That variant already exists for the model.' }[kind];
      throw new ConflictException({ code, message });
    }
  }

  private checkYears(from?: number | null, to?: number | null): void {
    if (from != null && to != null && to < from) throw new BadRequestException({ code: 'VARIANT_YEARS', message: 'The last year is before the first year.' });
  }

  async updateVariant(id: string, dto: UpdateVariantDto, actor: AuthContext, meta: RequestMeta) {
    const before = await this.must(this.prisma.tractorVariant.findUnique({ where: { id } }), 'VARIANT_NOT_FOUND', 'That variant was not found.');
    this.checkYears(dto.yearFrom ?? before.yearFrom, dto.yearTo ?? before.yearTo);
    if (dto.name !== undefined) await this.assertNameFree('variant', { modelId: before.modelId }, dto.name, id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.tractorVariant.update({ where: { id }, data: { name: dto.name?.trim(), driveType: dto.driveType?.trim(), yearFrom: dto.yearFrom, yearTo: dto.yearTo, isActive: dto.isActive } });
        await this.audit.record(tx, { actor, meta, action: 'catalogue.variant_update', entityType: 'tractor_variant', entityId: id, before: { name: before.name, isActive: before.isActive }, after: plain(dto) });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'VARIANT_EXISTS', message: 'That variant already exists for the model.' });
      throw error;
    }
    return { id };
  }

  /** Creates or edits a variant's specification. `isVerified` is the admin's statement that they checked the numbers. */
  async putSpec(variantId: string, body: unknown, actor: AuthContext, meta: RequestMeta) {
    await this.must(this.prisma.tractorVariant.findUnique({ where: { id: variantId } }), 'VARIANT_NOT_FOUND', 'That variant was not found.');
    const input = parseSpecInput(body);
    const verified = (body as { isVerified?: unknown }).isVerified;
    if (verified !== undefined && typeof verified !== 'boolean') throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'isVerified must be true or false.' });
    const existing = await this.prisma.tractorSpec.findUnique({ where: { variantId } });
    const flags = verified === undefined ? {} : { isVerified: verified, verifiedAt: verified ? new Date() : null };
    // "Verified" is a claim that someone checked the figures against a document: say which one. (The database enforces the
    // same rule; checking here gives the admin a readable message instead of a constraint error.)
    const willBeVerified = verified ?? existing?.isVerified ?? false;
    const link = 'sourceUrl' in input ? input.sourceUrl : (existing?.sourceUrl ?? null);
    if (willBeVerified && !link) {
      throw new UnprocessableEntityException({
        code: 'SPEC_SOURCE_REQUIRED',
        message: 'A verified specification needs the link to the page it was checked against. Add the link, or save it as unverified.',
        errors: [{ field: 'sourceUrl', messages: ['is required while the specification is verified'] }],
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const data = { ...specColumns(input), ...flags } as Prisma.TractorSpecUncheckedUpdateInput;
      if (existing) await tx.tractorSpec.update({ where: { id: existing.id }, data });
      else await tx.tractorSpec.create({ data: { variantId, ...(data as object) } });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'catalogue.spec_put',
        entityType: 'tractor_variant',
        entityId: variantId,
        before: existing ? { isVerified: existing.isVerified } : { exists: false },
        after: { fields: Object.keys(input), isVerified: verified ?? existing?.isVerified ?? false },
      });
    });
    return this.adminVariant(variantId);
  }

  async importDataset(raw: unknown, mode: ImportMode, dryRun: boolean, actor: AuthContext, meta: RequestMeta) {
    const dataset = parseDataset(raw);
    const report = await this.prisma.$transaction(
      async (tx) => {
        const r = await importTractorDataset(tx, dataset, mode);
        if (!dryRun) await this.audit.record(tx, { actor, meta, action: 'catalogue.tractor_import', entityType: 'tractor_catalogue', entityId: '00000000-0000-0000-0000-000000000000', after: { source: dataset.source, mode, ...r } });
        if (dryRun) throw new DryRun(r);
        return r;
      },
      { timeout: 120_000, maxWait: 10_000 },
    ).catch((e: unknown) => {
      if (e instanceof DryRun) return e.report;
      throw e;
    });
    return { dryRun, mode, ...report };
  }

  // ---------------------------------------------------------------------------------------------- spare parts

  async listParts(query: PartQueryDto) {
    const rows = await this.prisma.sparePart.findMany({
      where: {
        deletedAt: null,
        ...(query.search ? { OR: [{ name: { contains: query.search, mode: 'insensitive' } }, { partNumber: { contains: query.search, mode: 'insensitive' } }] } : {}),
      },
      include: { category: true, _count: { select: { fitments: true } } },
      orderBy: { name: 'asc' },
      take: 200,
    });
    return rows.map((p) => ({ id: p.id, name: p.name, brand: p.brand, partNumber: p.partNumber, category: p.category?.name ?? null, unit: p.unit, referencePrice: p.referencePrice ? fmt(p.referencePrice) : null, isActive: p.isActive, fitsCount: p._count.fitments }));
  }

  private async categoryId(db: DbClient, name: string | undefined): Promise<string | null | undefined> {
    if (name === undefined) return undefined;
    const trimmed = name.trim();
    if (!trimmed) return null;
    return (await db.partCategory.upsert({ where: { name: trimmed }, update: {}, create: { name: trimmed } })).id;
  }

  async createPart(dto: CreatePartDto, actor: AuthContext, meta: RequestMeta) {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.sparePart.create({
        data: { name: dto.name.trim(), brand: dto.brand?.trim(), partNumber: dto.partNumber?.trim(), unit: dto.unit?.trim() || 'pcs', referencePrice: dto.referencePrice === undefined ? undefined : money(dto.referencePrice), categoryId: await this.categoryId(tx, dto.categoryName) },
      });
      await this.audit.record(tx, { actor, meta, action: 'catalogue.part_create', entityType: 'spare_part', entityId: created.id, after: { name: created.name, partNumber: created.partNumber } });
      return created;
    });
    return { id: row.id };
  }

  async updatePart(id: string, dto: UpdatePartDto, actor: AuthContext, meta: RequestMeta) {
    const before = await this.must(this.prisma.sparePart.findFirst({ where: { id, deletedAt: null } }), 'PART_NOT_FOUND', 'That part was not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.sparePart.update({
        where: { id },
        data: { name: dto.name?.trim(), brand: dto.brand?.trim(), partNumber: dto.partNumber?.trim(), unit: dto.unit?.trim(), referencePrice: dto.referencePrice === undefined ? undefined : money(dto.referencePrice), isActive: dto.isActive, categoryId: await this.categoryId(tx, dto.categoryName) },
      });
      await this.audit.record(tx, { actor, meta, action: 'catalogue.part_update', entityType: 'spare_part', entityId: id, before: { name: before.name, isActive: before.isActive }, after: plain(dto) });
    });
    return { id };
  }

  async addFitment(dto: FitmentDto, actor: AuthContext, meta: RequestMeta) {
    if (Boolean(dto.tractorModelId) === Boolean(dto.tractorVariantId)) {
      throw new BadRequestException({ code: 'FITMENT_TARGET', message: 'Choose either a tractor model or one variant, not both and not neither.' });
    }
    await this.must(this.prisma.sparePart.findFirst({ where: { id: dto.sparePartId, deletedAt: null } }), 'PART_NOT_FOUND', 'That part was not found.');
    if (dto.tractorModelId) await this.must(this.prisma.tractorModel.findUnique({ where: { id: dto.tractorModelId } }), 'TRACTOR_MODEL_NOT_FOUND', 'That tractor model was not found.');
    if (dto.tractorVariantId) await this.must(this.prisma.tractorVariant.findUnique({ where: { id: dto.tractorVariantId } }), 'VARIANT_NOT_FOUND', 'That variant was not found.');
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.sparePartFitment.create({ data: { sparePartId: dto.sparePartId, tractorModelId: dto.tractorModelId, tractorVariantId: dto.tractorVariantId, position: dto.position?.trim(), notes: dto.notes?.trim() } });
        await this.audit.record(tx, { actor, meta, action: 'catalogue.fitment_add', entityType: 'spare_part_fitment', entityId: created.id, after: plain(dto) });
        return created;
      });
      return { id: row.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'FITMENT_EXISTS', message: 'That part is already linked to this tractor.' });
      throw error;
    }
  }

  async removeFitment(id: string, actor: AuthContext, meta: RequestMeta) {
    const before = await this.must(this.prisma.sparePartFitment.findUnique({ where: { id } }), 'FITMENT_NOT_FOUND', 'That link was not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.sparePartFitment.delete({ where: { id } });
      await this.audit.record(tx, { actor, meta, action: 'catalogue.fitment_remove', entityType: 'spare_part_fitment', entityId: id, before: { sparePartId: before.sparePartId, tractorModelId: before.tractorModelId, tractorVariantId: before.tractorVariantId } });
    });
    return { id };
  }
}

/** Thrown inside a transaction to roll it back after a dry run while still returning the report. */
class DryRun extends Error {
  constructor(readonly report: Awaited<ReturnType<typeof importTractorDataset>>) {
    super('dry run');
  }
}
