import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { fmt, lineAmounts, money } from '../../common/money.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { isApplicable, pickPricing, type TractorFacts } from '../bookings/pricing.js';
import type {
  CreateBrandDto,
  CreatePricingDto,
  CreateServiceDto,
  CreateTaxRateDto,
  CreateTimeSlotDto,
  CreateTractorModelDto,
  UpdatePricingDto,
  UpdateServiceDto,
  UpdateTimeSlotDto,
} from './dto/catalogue.dto.js';

export interface PriceView {
  basePrice: string;
  labourCharge: string;
  taxRatePercent: string | null;
  /** What the customer would pay before parts: base + labour, with tax. */
  total: string;
}

export interface ServiceView {
  id: string;
  name: string;
  description: string | null;
  category: { id: string; name: string };
  requiresQuotation: boolean;
  estimatedDurationMin: number | null;
  allowsEmergency: boolean;
  isActive: boolean;
  taxRateId: string | null;
  /** null: no price applies (yet) for the selected tractor, or no tractor was selected. */
  price: PriceView | null;
  /** false: the selected tractor is not covered by this service. */
  applicable: boolean;
}

export interface TractorPricingContext {
  facts: TractorFacts;
  brandId: string | null;
}

const hhmm = (time: Date): string => time.toISOString().slice(11, 16);
const asTime = (value: string): Date => new Date(`1970-01-01T${value}:00.000Z`);
const plain = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

const serviceInclude = {
  category: { select: { id: true, name: true } },
  taxRate: { select: { rate: true } },
  servicePricings: true,
  serviceTractorApplicabilities: true,
} satisfies Prisma.ServiceInclude;
type ServiceRow = Prisma.ServiceGetPayload<{ include: typeof serviceInclude }>;

@Injectable()
export class CatalogueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------------------------- reads

  async categories(includeInactive = false) {
    const rows = await this.prisma.serviceCategory.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((c) => ({ id: c.id, name: c.name, description: c.description, isActive: c.isActive }));
  }

  async brandsWithModels() {
    const brands = await this.prisma.tractorBrand.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      include: {
        tractorModels: { where: { isActive: true }, orderBy: { name: 'asc' }, include: { variants: { where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, driveType: true } } } },
        tractorSeries: { where: { isActive: true }, orderBy: { name: 'asc' } },
      },
    });
    // Series and the drive types each offers let the app go brand > series > model, and ask 2WD or 4WD only where it applies.
    return brands.map((b) => ({
      id: b.id,
      name: b.name,
      series: b.tractorSeries.map((s) => ({ id: s.id, name: s.name, hpMin: s.hpMin === null ? null : Number(s.hpMin), hpMax: s.hpMax === null ? null : Number(s.hpMax), driveTypes: s.driveTypes, offers2wd: s.offers2wd, offers4wd: s.offers4wd, segment: s.segment })),
      models: b.tractorModels.map((m) => ({ id: m.id, name: m.name, seriesId: m.seriesId, nameNote: m.nameNote, horsepower: m.horsepower, category: m.category, imageUrl: m.imageFileId ? `/files/${m.imageFileId}` : null, variants: m.variants })),
    }));
  }

  async timeSlots(includeInactive = false) {
    const rows = await this.prisma.timeSlot.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: { startTime: 'asc' },
    });
    return rows.map((s) => ({ id: s.id, label: s.label, start: hhmm(s.startTime), end: hhmm(s.endTime), isActive: s.isActive }));
  }

  async taxRates() {
    const rows = await this.prisma.taxRate.findMany({ orderBy: { code: 'asc' } });
    return rows.map((t) => ({ id: t.id, code: t.code, name: t.name, rate: t.rate.toString(), isActive: t.isActive }));
  }

  /** The tractor facts pricing needs, for a tractor owned by this customer. */
  async tractorContext(db: DbClient, customerId: string, tractorId: string): Promise<TractorPricingContext> {
    const tractor = await db.tractor.findFirst({
      where: { id: tractorId, customerId, deletedAt: null },
      include: { tractorModel: true },
    });
    if (!tractor) throw new NotFoundException({ code: 'TRACTOR_NOT_FOUND', message: 'That tractor was not found.' });
    return {
      facts: { modelId: tractor.tractorModelId, horsepower: tractor.tractorModel?.horsepower ?? null },
      brandId: tractor.tractorModel?.brandId ?? null,
    };
  }

  private view(row: ServiceRow, tractor: TractorPricingContext | null, at: Date): ServiceView {
    const applicable = tractor
      ? isApplicable(row.serviceTractorApplicabilities, { modelId: tractor.facts.modelId, brandId: tractor.brandId })
      : true;
    const pricing = tractor && applicable ? pickPricing(row.servicePricings, tractor.facts, at) : null;
    const rate = row.taxRate?.rate ?? null;
    let price: PriceView | null = null;
    if (pricing) {
      const base = lineAmounts({ unitPrice: pricing.basePrice, quantity: 1, taxRatePercent: rate ?? 0 });
      const labour = lineAmounts({ unitPrice: pricing.labourCharge, quantity: 1, taxRatePercent: rate ?? 0 });
      price = {
        basePrice: fmt(pricing.basePrice),
        labourCharge: fmt(pricing.labourCharge),
        taxRatePercent: rate ? rate.toString() : null,
        total: fmt(base.lineTotal.plus(labour.lineTotal)),
      };
    }
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      category: row.category,
      requiresQuotation: row.requiresQuotation,
      estimatedDurationMin: row.estimatedDurationMin,
      allowsEmergency: row.allowsEmergency,
      isActive: row.isActive,
      taxRateId: row.taxRateId,
      price,
      applicable,
    };
  }

  /** Services a customer can book. With a tractor, each carries the price that applies to that tractor. */
  async services(customerId: string | null, tractorId: string | undefined): Promise<ServiceView[]> {
    const tractor = tractorId && customerId ? await this.tractorContext(this.prisma, customerId, tractorId) : null;
    const rows = await this.prisma.service.findMany({
      where: { isActive: true, deletedAt: null, category: { isActive: true } },
      include: serviceInclude,
      orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
    });
    const now = new Date();
    return rows.map((r) => this.view(r, tractor, now));
  }

  /** Admin: every service including switched-off ones, with all its price rows. */
  async adminServices(includeInactive: boolean) {
    const rows = await this.prisma.service.findMany({
      where: { deletedAt: null, ...(includeInactive ? {} : { isActive: true }) },
      include: {
        ...serviceInclude,
        servicePricings: { orderBy: { validFrom: 'desc' }, include: { tractorModel: { include: { brand: true } } } },
      },
      orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
    });
    return rows.map((r) => ({
      ...this.view(r, null, new Date()),
      pricing: r.servicePricings.map((p) => ({
        id: p.id,
        tractorModel: p.tractorModel ? { id: p.tractorModel.id, name: `${p.tractorModel.brand.name} ${p.tractorModel.name}` } : null,
        hpMin: p.hpMin,
        hpMax: p.hpMax,
        basePrice: fmt(p.basePrice),
        labourCharge: fmt(p.labourCharge),
        validFrom: p.validFrom.toISOString(),
        validTo: p.validTo?.toISOString() ?? null,
        isActive: p.isActive,
      })),
    }));
  }

  /** Loads services for a booking, with everything quoting needs. Rejects unknown, inactive or inapplicable ones. */
  async forBooking(db: DbClient, serviceIds: string[], tractor: TractorPricingContext, at: Date) {
    const rows = await db.service.findMany({ where: { id: { in: serviceIds }, deletedAt: null }, include: serviceInclude });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return serviceIds.map((id) => {
      const row = byId.get(id);
      if (!row?.isActive) {
        throw new UnprocessableEntityException({ code: 'SERVICE_UNAVAILABLE', message: 'One of the selected services is not available.' });
      }
      if (row.requiresQuotation) {
        throw new UnprocessableEntityException({
          code: 'QUOTATION_REQUIRED',
          message: `"${row.name}" needs a quotation first. Custom-quote bookings are not available yet.`,
        });
      }
      if (!isApplicable(row.serviceTractorApplicabilities, { modelId: tractor.facts.modelId, brandId: tractor.brandId })) {
        throw new UnprocessableEntityException({ code: 'SERVICE_NOT_FOR_TRACTOR', message: `"${row.name}" is not offered for this tractor.` });
      }
      const pricing = pickPricing(row.servicePricings, tractor.facts, at);
      if (!pricing) {
        throw new UnprocessableEntityException({ code: 'NO_PRICE_FOR_SERVICE', message: `"${row.name}" has no price set for this tractor yet.` });
      }
      return { service: row, pricing };
    });
  }

  // ---------------------------------------------------------------------------------------------- admin writes

  private async must<T>(promise: Promise<T | null>, code: string, message: string): Promise<T> {
    const found = await promise;
    if (!found) throw new NotFoundException({ code, message });
    return found;
  }

  private conflictOnDuplicate(error: unknown, code: string, message: string): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException({ code, message });
    }
    throw error;
  }

  async createService(dto: CreateServiceDto, actor: AuthContext, meta: RequestMeta) {
    await this.must(this.prisma.serviceCategory.findUnique({ where: { id: dto.categoryId } }), 'CATEGORY_NOT_FOUND', 'That category does not exist.');
    if (dto.taxRateId) await this.must(this.prisma.taxRate.findUnique({ where: { id: dto.taxRateId } }), 'TAX_RATE_NOT_FOUND', 'That tax rate does not exist.');
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.service.create({
        data: {
          categoryId: dto.categoryId,
          name: dto.name.trim(),
          description: dto.description?.trim(),
          estimatedDurationMin: dto.estimatedDurationMin,
          allowsEmergency: dto.allowsEmergency ?? false,
          taxRateId: dto.taxRateId,
        },
      });
      await this.audit.record(tx, { actor, meta, action: 'catalogue.service_create', entityType: 'service', entityId: row.id, after: { name: row.name, categoryId: row.categoryId } });
      return row;
    });
    return { id: created.id };
  }

  async updateService(id: string, dto: UpdateServiceDto, actor: AuthContext, meta: RequestMeta) {
    const existing = await this.must(this.prisma.service.findFirst({ where: { id, deletedAt: null } }), 'SERVICE_NOT_FOUND', 'That service was not found.');
    if (dto.taxRateId) await this.must(this.prisma.taxRate.findUnique({ where: { id: dto.taxRateId } }), 'TAX_RATE_NOT_FOUND', 'That tax rate does not exist.');
    await this.prisma.$transaction(async (tx) => {
      await tx.service.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          description: dto.description?.trim(),
          estimatedDurationMin: dto.estimatedDurationMin,
          allowsEmergency: dto.allowsEmergency,
          isActive: dto.isActive,
          taxRateId: dto.taxRateId,
        },
      });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'catalogue.service_update',
        entityType: 'service',
        entityId: id,
        before: { name: existing.name, isActive: existing.isActive, taxRateId: existing.taxRateId },
        after: plain(dto),
      });
    });
    return { id };
  }

  async createPricing(serviceId: string, dto: CreatePricingDto, actor: AuthContext, meta: RequestMeta) {
    await this.must(this.prisma.service.findFirst({ where: { id: serviceId, deletedAt: null } }), 'SERVICE_NOT_FOUND', 'That service was not found.');
    if (dto.tractorModelId) {
      await this.must(this.prisma.tractorModel.findUnique({ where: { id: dto.tractorModelId } }), 'TRACTOR_MODEL_NOT_FOUND', 'That tractor model does not exist.');
      if (dto.hpMin !== undefined || dto.hpMax !== undefined) {
        throw new BadRequestException({ code: 'PRICING_SCOPE_AMBIGUOUS', message: 'Set a tractor model or a horsepower range, not both.' });
      }
    }
    if (dto.hpMin !== undefined && dto.hpMax !== undefined && dto.hpMax < dto.hpMin) {
      throw new BadRequestException({ code: 'PRICING_HP_RANGE', message: 'The horsepower range end is below its start.' });
    }
    const validFrom = dto.validFrom ? new Date(dto.validFrom) : new Date();
    const validTo = dto.validTo ? new Date(dto.validTo) : null;
    if (validTo && validTo < validFrom) throw new BadRequestException({ code: 'PRICING_PERIOD', message: 'The price ends before it starts.' });

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.servicePricing.create({
        data: {
          serviceId,
          tractorModelId: dto.tractorModelId,
          hpMin: dto.hpMin,
          hpMax: dto.hpMax,
          basePrice: money(dto.basePrice),
          labourCharge: money(dto.labourCharge ?? 0),
          validFrom,
          validTo,
        },
      });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'catalogue.pricing_create',
        entityType: 'service_pricing',
        entityId: row.id,
        after: {
          serviceId,
          basePrice: fmt(row.basePrice),
          labourCharge: fmt(row.labourCharge),
          tractorModelId: dto.tractorModelId ?? null,
          hpMin: dto.hpMin ?? null,
          hpMax: dto.hpMax ?? null,
        },
      });
      return row;
    });
    return { id: created.id };
  }

  async updatePricing(id: string, dto: UpdatePricingDto, actor: AuthContext, meta: RequestMeta) {
    const existing = await this.must(this.prisma.servicePricing.findUnique({ where: { id } }), 'PRICING_NOT_FOUND', 'That price was not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.servicePricing.update({
        where: { id },
        data: {
          basePrice: dto.basePrice === undefined ? undefined : money(dto.basePrice),
          labourCharge: dto.labourCharge === undefined ? undefined : money(dto.labourCharge),
          isActive: dto.isActive,
          validTo: dto.validTo === undefined ? undefined : new Date(dto.validTo),
        },
      });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'catalogue.pricing_update',
        entityType: 'service_pricing',
        entityId: id,
        before: { basePrice: fmt(existing.basePrice), labourCharge: fmt(existing.labourCharge), isActive: existing.isActive },
        after: plain(dto),
      });
    });
    return { id };
  }

  async createTaxRate(dto: CreateTaxRateDto, actor: AuthContext, meta: RequestMeta) {
    if (money(dto.rate).gt(100)) throw new BadRequestException({ code: 'TAX_RATE_RANGE', message: 'A tax rate cannot exceed 100%.' });
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.taxRate.create({ data: { code: dto.code.toUpperCase(), name: dto.name.trim(), rate: money(dto.rate) } });
        await this.audit.record(tx, { actor, meta, action: 'catalogue.tax_rate_create', entityType: 'tax_rate', entityId: created.id, after: { code: created.code, rate: dto.rate } });
        return created;
      });
      return { id: row.id };
    } catch (error) {
      return this.conflictOnDuplicate(error, 'TAX_RATE_EXISTS', 'A tax rate with that code already exists.');
    }
  }

  async createBrand(dto: CreateBrandDto, actor: AuthContext, meta: RequestMeta) {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.tractorBrand.create({ data: { name: dto.name.trim() } });
        await this.audit.record(tx, { actor, meta, action: 'catalogue.brand_create', entityType: 'tractor_brand', entityId: created.id, after: { name: created.name } });
        return created;
      });
      return { id: row.id };
    } catch (error) {
      return this.conflictOnDuplicate(error, 'BRAND_EXISTS', 'That brand already exists.');
    }
  }

  async createTractorModel(dto: CreateTractorModelDto, actor: AuthContext, meta: RequestMeta) {
    await this.must(this.prisma.tractorBrand.findUnique({ where: { id: dto.brandId } }), 'BRAND_NOT_FOUND', 'That brand does not exist.');
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.tractorModel.create({
          data: { brandId: dto.brandId, name: dto.name.trim(), horsepower: dto.horsepower, category: dto.category?.trim() },
        });
        await this.audit.record(tx, {
          actor,
          meta,
          action: 'catalogue.model_create',
          entityType: 'tractor_model',
          entityId: created.id,
          after: { name: created.name, brandId: dto.brandId, horsepower: dto.horsepower ?? null },
        });
        return created;
      });
      return { id: row.id };
    } catch (error) {
      return this.conflictOnDuplicate(error, 'MODEL_EXISTS', 'That model already exists for the brand.');
    }
  }

  private checkSlot(start: string, end: string): void {
    if (end <= start) throw new BadRequestException({ code: 'TIME_SLOT_RANGE', message: 'A time slot must end after it starts.' });
  }

  async createTimeSlot(dto: CreateTimeSlotDto, actor: AuthContext, meta: RequestMeta) {
    this.checkSlot(dto.start, dto.end);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.timeSlot.create({ data: { label: dto.label.trim(), startTime: asTime(dto.start), endTime: asTime(dto.end) } });
      await this.audit.record(tx, { actor, meta, action: 'catalogue.time_slot_create', entityType: 'time_slot', entityId: created.id, after: { label: created.label, start: dto.start, end: dto.end } });
      return created;
    });
    return { id: row.id };
  }

  async updateTimeSlot(id: string, dto: UpdateTimeSlotDto, actor: AuthContext, meta: RequestMeta) {
    const existing = await this.must(this.prisma.timeSlot.findUnique({ where: { id } }), 'TIME_SLOT_NOT_FOUND', 'That time slot was not found.');
    this.checkSlot(dto.start ?? hhmm(existing.startTime), dto.end ?? hhmm(existing.endTime));
    await this.prisma.$transaction(async (tx) => {
      await tx.timeSlot.update({
        where: { id },
        data: {
          label: dto.label?.trim(),
          startTime: dto.start ? asTime(dto.start) : undefined,
          endTime: dto.end ? asTime(dto.end) : undefined,
          isActive: dto.isActive,
        },
      });
      await this.audit.record(tx, {
        actor,
        meta,
        action: 'catalogue.time_slot_update',
        entityType: 'time_slot',
        entityId: id,
        before: { label: existing.label, isActive: existing.isActive },
        after: plain(dto),
      });
    });
    return { id };
  }
}
