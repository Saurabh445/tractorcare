import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { FileSensitivity } from '../../generated/prisma/client.js';
import { FilesService } from '../files/files.service.js';
import { localDate } from '../../common/business-time.js';
import { money } from '../../common/money.js';
import { Prisma, type MaintenanceTask } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { ProfilesService } from '../people/profiles.service.js';
import { SettingsService } from '../platform-settings/settings.service.js';
import { fileUrl, TractorsService } from '../tractors/tractors.service.js';
import {
  INDICATIVE_NOTICE,
  PRICE_NOTICE,
  SPEC_NOT_VERIFIED,
  type FilterView,
  type FluidView,
  type PartReferenceView,
  type ScheduleView,
  type SourceView,
  type Tier,
  type TractorProfile,
  type VerificationView,
} from './profile-types.js';
import { correctReading, latestActive, readingView, recordReading } from './hour-readings.js';
import { computeReminder, type LastService, type ReminderRule } from './reminders.js';

const RANK: Record<Tier, number> = { EXACT: 3, FAMILY: 2, GROUP: 1, UNMATCHED: 0 };
const CATEGORY_LABEL: Record<FilterView['category'], string> = { ENGINE_OIL: 'Engine oil filter', FUEL: 'Fuel / diesel filter', HYDRAULIC: 'Hydraulic / transmission filter', AIR: 'Air filter', KIT: 'Filter kit' };
const CATEGORY_ORDER: FilterView['category'][] = ['ENGINE_OIL', 'FUEL', 'HYDRAULIC', 'AIR', 'KIT'];
const TASK_LABEL: Record<MaintenanceTask, string> = {
  ENGINE_OIL_CHANGE: 'Engine oil change',
  OIL_FILTER: 'Engine oil filter',
  FUEL_FILTER: 'Diesel filter',
  HYDRAULIC_OIL: 'Transmission / hydraulic oil',
  HYDRAULIC_FILTER: 'Hydraulic filter',
  AIR_FILTER: 'Air filter',
  GEAR_OIL: 'Gear oil',
  STEERING_OIL: 'Steering oil',
  COOLANT: 'Coolant',
  INSPECTION: 'General inspection',
};
/** The jobs a customer is reminded about, in the order shown. Gear and steering oil have an interval in the list but are not routine reminders. */
const REMINDER_TASKS: MaintenanceTask[] = ['ENGINE_OIL_CHANGE', 'OIL_FILTER', 'FUEL_FILTER', 'HYDRAULIC_OIL', 'HYDRAULIC_FILTER', 'AIR_FILTER', 'COOLANT', 'INSPECTION'];
const FILTER_TASK: Partial<Record<FilterView['category'], MaintenanceTask>> = { ENGINE_OIL: 'OIL_FILTER', FUEL: 'FUEL_FILTER', HYDRAULIC: 'HYDRAULIC_FILTER', AIR: 'AIR_FILTER' };

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
const dateOnly = (d: Date): string => d.toISOString().slice(0, 10);

const source = (r: { sourceFile: string | null; sourceSheet: string | null; sourceRow: number | null }): SourceView => ({ file: r.sourceFile, sheet: r.sourceSheet, row: r.sourceRow });
const verification = (r: { verificationStatus: 'UNVERIFIED' | 'NEEDS_REVIEW' | 'VERIFIED'; verificationNote?: string | null; verifiedAt?: Date | null }): VerificationView => ({ status: r.verificationStatus, note: r.verificationNote ?? null, verifiedAt: iso(r.verifiedAt ?? null) });

/** What to tell the person about a tie that is not an exact model match. */
function tierWarning(tier: Tier, what: string): string | null {
  if (tier === 'FAMILY') return `${what} is listed for a similar model name, not exactly this one. Verify it fits before using it.`;
  if (tier === 'GROUP') return `${what} is listed for a group of models that includes this one, not this exact model. Verify it fits before using it.`;
  return null;
}

const tractorForProfile = {
  tractorModel: { select: { id: true } },
  tractorVariant: { select: { id: true, name: true } },
  tractorDocuments: { where: { docType: 'PHOTO' as const }, orderBy: { createdAt: 'desc' as const }, select: { fileId: true } },
} satisfies Prisma.TractorInclude;

@Injectable()
export class IntelligenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tractors: TractorsService,
    private readonly settings: SettingsService,
    private readonly profiles: ProfilesService,
    private readonly files: FilesService,
  ) {}

  // ------------------------------------------------------------------------------------------------------ profile

  /** The profile of one registered tractor. Callers prove access (owner, assigned mechanic, admin) before calling. */
  async profileForTractor(db: DbClient, tractorId: string): Promise<TractorProfile> {
    const t = await db.tractor.findUnique({ where: { id: tractorId }, include: tractorForProfile });
    if (!t) throw new NotFoundException({ code: 'TRACTOR_NOT_FOUND', message: 'That tractor was not found.' });
    const [offset, readings, services, records] = await Promise.all([
      this.settings.getInteger('business.utc_offset_minutes'),
      db.tractorHourReading.findMany({ where: { tractorId, status: 'ACTIVE' }, orderBy: [{ readingAt: 'desc' }, { createdAt: 'desc' }], take: 30 }),
      db.tractorServiceRecord.findMany({ where: { tractorId }, orderBy: [{ performedOn: 'desc' }, { createdAt: 'desc' }], take: 60 }),
      db.tractorServiceRecord.findMany({ where: { tractorId, task: { not: null } }, orderBy: [{ performedOn: 'desc' }, { createdAt: 'desc' }], select: { task: true, performedOn: true, engineHours: true } }),
    ]);
    const last = new Map<MaintenanceTask, LastService>();
    for (const r of records) if (r.task && !last.has(r.task)) last.set(r.task, { hours: num(r.engineHours), on: dateOnly(r.performedOn) });

    const brandOther = t.brandOther ?? '';
    const modelOther = t.modelOther ?? '';
    const base = await this.profileForModel(db, t.tractorModelId, t.tractorVariantId, {
      lastService: last,
      hours: num(t.engineHours),
      today: localDate(new Date(), offset),
    });
    const model = base.overview;
    return {
      ...base,
      tractor: {
        id: t.id,
        brand: model?.brand ?? brandOther ?? 'Unknown brand',
        model: model?.model ?? modelOther,
        variant: t.tractorVariant?.name ?? base.tractor.variant,
        driveType: t.driveType,
        manufacturingYear: t.manufacturingYear,
        purchaseYear: t.purchaseYear,
        engineHours: num(t.engineHours),
        engineHoursUpdatedAt: iso(t.engineHoursUpdatedAt),
      },
      overview: model ? { ...model, photos: t.tractorDocuments.map((d) => fileUrl(d.fileId)!) } : null,
      history: {
        hours: readings.map((r) => ({ hours: Number(r.hours), source: r.source, at: r.readingAt.toISOString() })),
        services: services.map((s) => ({ id: s.id, task: s.task, description: s.description, partNumber: s.partNumber, sparePartId: s.sparePartId, performedOn: dateOnly(s.performedOn), engineHours: num(s.engineHours), bookingId: s.bookingId })),
      },
    };
  }

  /**
   * The profile of a catalogue model, with no particular tractor: what the dashboard previews and what a customer sees while
   * choosing. With `ctx` it also works out the service reminders for a tractor's hours and history.
   */
  async profileForModel(
    db: DbClient,
    modelId: string | null,
    variantId: string | null,
    ctx?: { lastService: Map<MaintenanceTask, LastService>; hours: number | null; today: string },
  ): Promise<TractorProfile> {
    const schedules = await db.maintenanceSchedule.findMany();
    const scheduleViews: ScheduleView[] = schedules.map((s) => ({
      task: s.task,
      label: s.label,
      gradeText: s.gradeText,
      intervalHoursMin: s.intervalHoursMin,
      intervalHoursMax: s.intervalHoursMax,
      intervalMonths: s.intervalMonths,
      intervalText: s.intervalText,
      ruleText: s.ruleText,
      fitmentCheck: s.fitmentCheck,
      verification: verification(s),
      source: source(s),
    }));
    const empty: TractorProfile = {
      matched: false,
      tractor: { id: null, brand: 'Unknown brand', model: '', variant: null, driveType: null, manufacturingYear: null, purchaseYear: null, engineHours: null, engineHoursUpdatedAt: null },
      overview: null,
      specs: null,
      fluids: [],
      filters: [],
      maintenance: { schedule: scheduleViews, reminders: [], inspectionConfigured: schedules.some((s) => s.task === 'INSPECTION' && (s.intervalHoursMin !== null || s.intervalMonths !== null)) },
      history: { hours: [], services: [] },
      notices: [],
    };
    const model = modelId
      ? await db.tractorModel.findUnique({ where: { id: modelId }, include: { brand: true, series: true, variants: { where: { isActive: true }, include: { spec: true } } } })
      : null;
    if (!model) {
      empty.notices.push('This tractor is not in the catalogue, so its specifications, oil, coolant and filters are not available. Choose its model from the catalogue to see them.');
      empty.maintenance.reminders = this.reminders([], [], schedules, ctx);
      return empty;
    }

    const variant = (variantId ? model.variants.find((v) => v.id === variantId) : undefined) ?? (model.variants.length === 1 ? model.variants[0] : undefined) ?? null;
    const [filterRows, fluidRows] = await Promise.all([
      db.filterFitment.findMany({
        where: { OR: [{ tractorModelId: model.id }, { tractorModelId: null, tractorBrandId: model.brandId, tier: 'GROUP' }], entry: { isActive: true } },
        include: { entry: { include: { references: { orderBy: { sequence: 'asc' } }, sparePart: { select: { id: true, isActive: true, deletedAt: true } } } } },
      }),
      db.fluidGroupModel.findMany({
        where: { OR: [{ tractorModelId: model.id }, { tractorModelId: null, tractorBrandId: model.brandId, tier: 'GROUP' }], group: { isActive: true } },
        include: { group: { include: { capacities: { orderBy: { sequence: 'asc' } } } } },
      }),
    ]);

    const filters = this.filterViews(filterRows);
    const fluids = this.fluidViews(fluidRows);
    const specs = this.tractors.sheetOf(variant?.spec ?? null);

    const notices: string[] = [];
    if (!specs?.isVerified) notices.push(SPEC_NOT_VERIFIED);
    if (fluids.length > 0 || filters.length > 0 || schedules.length > 0) notices.push(INDICATIVE_NOTICE);

    return {
      matched: true,
      tractor: { ...empty.tractor, brand: model.brand.name, model: model.name, variant: variant?.name ?? null },
      overview: {
        modelId: model.id,
        brand: model.brand.name,
        manufacturer: model.brand.manufacturer,
        model: model.name,
        nameNote: model.nameNote,
        series: model.series
          ? { id: model.series.id, name: model.series.name, hpMin: num(model.series.hpMin), hpMax: num(model.series.hpMax), segment: model.series.segment, driveTypes: model.series.driveTypes, offers2wd: model.series.offers2wd, offers4wd: model.series.offers4wd, verification: model.series.verificationStatus }
          : null,
        horsepower: model.horsepower,
        imageUrl: fileUrl(model.imageFileId),
        photos: [],
        source: source(model),
        verification: model.verificationStatus,
      },
      specs,
      fluids,
      filters,
      maintenance: {
        schedule: scheduleViews,
        reminders: this.reminders(fluids, filters, schedules, ctx),
        inspectionConfigured: empty.maintenance.inspectionConfigured,
      },
      history: { hours: [], services: [] },
      notices,
    };
  }

  private filterViews(rows: Prisma.FilterFitmentGetPayload<{ include: { entry: { include: { references: true; sparePart: { select: { id: true; isActive: true; deletedAt: true } } } } } }>[]): FilterView[] {
    const byEntry = new Map<string, { entry: (typeof rows)[number]['entry']; tier: Tier; notes: string[] }>();
    for (const f of rows) {
      const have = byEntry.get(f.entryId);
      const note = f.note?.trim();
      if (!have) byEntry.set(f.entryId, { entry: f.entry, tier: f.tier, notes: note ? [note] : [] });
      else {
        if (RANK[f.tier] > RANK[have.tier]) have.tier = f.tier;
        if (note && !have.notes.includes(note)) have.notes.push(note);
      }
    }
    const out = [...byEntry.values()].map(({ entry, tier, notes }) => this.entryView(entry, tier, notes));
    return out.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || RANK[(b.tier ?? "UNMATCHED") as Tier] - RANK[(a.tier ?? "UNMATCHED") as Tier] || a.modelsText.localeCompare(b.modelsText));
  }

  /** One filter row as the apps show it: parsed part numbers beside the notes, with every warning that applies. */
  private entryView(
    e: Prisma.FilterEntryGetPayload<{ include: { references: true; sparePart: { select: { id: true; isActive: true; deletedAt: true } } } }>,
    tier: Tier | null,
    notes: string[],
  ): FilterView {
    const refs: PartReferenceView[] = e.references.map((r) => ({ kind: r.kind, brand: r.brand, partNumber: r.partNumber, description: r.description, priceHint: num(r.priceHint), note: r.note, inSet: r.inSet }));
    const warnings = [
      tier ? tierWarning(tier, 'This part') : null,
      e.modelsQualifier ? `Only for: ${e.modelsQualifier}. Check this applies to the tractor.` : null,
      'Compare with the part being replaced; never assume a part fits because the name or model looks similar.',
      e.verificationStatus !== 'VERIFIED' ? 'Part numbers and price are from the supplied list and have not been verified.' : null,
    ].filter((w): w is string => w !== null);
    return {
      entryId: e.id,
      sparePartId: e.sparePart && e.sparePart.isActive && !e.sparePart.deletedAt ? e.sparePart.id : null,
      category: e.category,
      categoryLabel: CATEGORY_LABEL[e.category],
      typeText: e.typeText,
      modelsText: e.modelsText,
      qualifier: e.modelsQualifier,
      tier,
      fitmentNotes: notes,
      oem: refs.filter((r) => r.kind === 'OEM'),
      aftermarket: refs.filter((r) => r.kind === 'AFTERMARKET'),
      interchange: refs.filter((r) => r.kind === 'INTERCHANGE'),
      approxPrice: num(e.approxPrice),
      notes: e.notesText,
      intervalHoursMin: e.intervalHoursMin,
      intervalHoursMax: e.intervalHoursMax,
      verification: verification(e),
      source: source(e),
      warnings,
    };
  }

  private fluidViews(rows: Prisma.FluidGroupModelGetPayload<{ include: { group: { include: { capacities: true } } } }>[]): FluidView[] {
    const byGroup = new Map<string, { group: (typeof rows)[number]['group']; tier: Tier; notes: string[] }>();
    for (const f of rows) {
      const have = byGroup.get(f.groupId);
      const note = f.note?.trim();
      if (!have) byGroup.set(f.groupId, { group: f.group, tier: f.tier, notes: note ? [note] : [] });
      else {
        if (RANK[f.tier] > RANK[have.tier]) have.tier = f.tier;
        if (note && !have.notes.includes(note)) have.notes.push(note);
      }
    }
    return [...byGroup.values()]
      .map(({ group: g, tier, notes }): FluidView => {
        const warnings = [tierWarning(tier, 'These figures are'), g.verificationStatus !== 'VERIFIED' ? 'Capacities and intervals are indicative and have not been verified against the manufacturer\'s manual.' : null].filter((w): w is string => w !== null);
        return {
          groupId: g.id,
          tier,
          fitmentNotes: notes,
          modelsText: g.modelsText,
          qualifier: g.modelsQualifier,
          notes: g.notesText,
          lines: g.capacities.map((c) => ({ kind: c.kind, label: c.label, gradeText: c.gradeText, litresMin: num(c.litresMin), litresMax: num(c.litresMax), notApplicable: c.notApplicable, intervalHoursMin: c.intervalHoursMin, intervalHoursMax: c.intervalHoursMax, rawText: c.rawText })),
          verification: verification(g),
          source: source(g),
          warnings,
        };
      })
      .sort((a, b) => RANK[b.tier] - RANK[a.tier] || a.modelsText.localeCompare(b.modelsText));
  }

  /** One reminder per routine job that has an interval: the best-matched model row's own interval first, then the general schedule. */
  private reminders(fluids: FluidView[], filters: FilterView[], schedules: Prisma.MaintenanceScheduleGetPayload<object>[], ctx: { lastService: Map<MaintenanceTask, LastService>; hours: number | null; today: string } | undefined) {
    if (!ctx) return [];
    const general = new Map(schedules.map((s) => [s.task, s]));
    const best = fluids[0];
    const rules: ReminderRule[] = [];
    for (const task of REMINDER_TASKS) {
      const sched = general.get(task);
      let min = sched?.intervalHoursMin ?? null;
      let max = sched?.intervalHoursMax ?? null;
      let from = sched ? `General schedule (${sched.sourceSheet ?? 'schedule'})` : '';
      const schedVerified = sched?.verificationStatus === 'VERIFIED';
      let hoursVerified = schedVerified;
      const line = task === 'ENGINE_OIL_CHANGE' ? best?.lines.find((l) => l.kind === 'ENGINE_OIL') : task === 'HYDRAULIC_OIL' ? best?.lines.find((l) => l.kind === 'TRANSMISSION_HYDRAULIC_OIL') : undefined;
      if (line?.intervalHoursMin != null) {
        min = line.intervalHoursMin;
        max = line.intervalHoursMax;
        from = `Oil and coolant chart, model group "${best!.modelsText}"`;
        hoursVerified = best!.verification.status === 'VERIFIED' && best!.tier === 'EXACT';
      }
      const category = (Object.keys(FILTER_TASK) as FilterView['category'][]).find((c) => FILTER_TASK[c] === task);
      const entry = category ? filters.find((f) => f.category === category && f.intervalHoursMin !== null && f.tier !== 'GROUP') : undefined;
      if (entry) {
        min = entry.intervalHoursMin;
        max = entry.intervalHoursMax;
        from = `Filter list, "${entry.modelsText}"`;
        hoursVerified = entry.verification.status === 'VERIFIED' && entry.tier === 'EXACT';
      }
      const months = sched?.intervalMonths ?? null;
      if (min === null && months === null) continue;
      rules.push({ task, label: TASK_LABEL[task], intervalHoursMin: min, intervalHoursMax: max, intervalMonths: months, source: from || 'General schedule', verified: (min === null || hoursVerified) && (months === null || schedVerified) });
    }
    return rules.map((r) => computeReminder(r, ctx.lastService.get(r.task as MaintenanceTask) ?? null, ctx.hours, ctx.today));
  }

  // -------------------------------------------------------------------------------------------------------- hours

  /**
   * The owner gives the hours on the meter now. The rules (never lower, confirm an unusual rise, a repeat submission saves
   * nothing new) live in hour-readings.ts. A wrong reading is fixed with [customerCorrectsHours], never overwritten.
   */
  async customerRecordsHours(auth: AuthContext, tractorId: string, dto: { hours: number; clientRef?: string; confirm?: boolean }, meta: RequestMeta) {
    await this.ownTractor(auth, tractorId);
    const result = await this.prisma.$transaction(async (tx) => {
      const r = await recordReading(tx, { tractorId, hours: dto.hours, source: 'CUSTOMER', origin: 'UPDATE', userId: auth.userId, clientRef: dto.clientRef ?? null, confirmed: dto.confirm });
      if (!r.duplicate) {
        await this.audit.record(tx, { actor: auth, meta, action: 'tractor.hours_recorded', entityType: 'tractor', entityId: tractorId, after: { hours: dto.hours, by: 'customer', readingId: r.reading.id, flagged: r.flagged } });
      }
      return r;
    });
    return {
      hours: Number(result.reading.hours),
      updatedAt: result.reading.readingAt.toISOString(),
      duplicate: result.duplicate,
      flagged: result.flagged,
      reading: readingView(result.reading),
      profile: await this.profileForTractor(this.prisma, tractorId),
    };
  }

  /** Every reading of the owner's tractor, newest first, including corrected and withdrawn ones (marked as such). */
  async customerHourHistory(auth: AuthContext, tractorId: string, page = 1, pageSize = 50) {
    await this.ownTractor(auth, tractorId);
    const [t, total, rows, latest] = await Promise.all([
      this.prisma.tractor.findUniqueOrThrow({ where: { id: tractorId }, select: { engineHours: true, engineHoursUpdatedAt: true } }),
      this.prisma.tractorHourReading.count({ where: { tractorId } }),
      this.prisma.tractorHourReading.findMany({ where: { tractorId }, orderBy: [{ readingAt: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      latestActive(this.prisma, tractorId),
    ]);
    const hasHours = t.engineHoursUpdatedAt !== null || t.engineHours.gt(0);
    return {
      current: hasHours ? { hours: Number(t.engineHours), updatedAt: t.engineHoursUpdatedAt?.toISOString() ?? null } : null,
      // The app offers "correct" only on this one: the latest counted reading, when the owner (not a mechanic) gave it.
      correctableReadingId: latest && latest.source !== 'MECHANIC' ? latest.id : null,
      items: rows.map(readingView),
      page,
      pageSize,
      total,
    };
  }

  async customerCorrectsHours(auth: AuthContext, tractorId: string, readingId: string, dto: { hours: number; reason: string }, meta: RequestMeta) {
    await this.ownTractor(auth, tractorId);
    const customer = await this.profiles.customerOf(auth.userId);
    const result = await this.prisma.$transaction(async (tx) => {
      const owned = await tx.tractorHourReading.findFirst({ where: { id: readingId, tractorId }, select: { id: true } });
      if (!owned) throw new NotFoundException({ code: 'READING_NOT_FOUND', message: 'That reading was not found.' });
      const r = await correctReading(tx, { readingId, hours: dto.hours, reason: dto.reason, userId: auth.userId, by: 'CUSTOMER', customerId: customer.id });
      await this.audit.record(tx, { actor: auth, meta, action: 'tractor.hours_corrected', entityType: 'tractor', entityId: tractorId, before: { readingId, hours: Number(r.wrong.hours) }, after: { readingId: r.correction.id, hours: dto.hours, reason: dto.reason } });
      return r;
    });
    return { correction: readingView(result.correction), history: await this.customerHourHistory(auth, tractorId) };
  }

  /**
   * The owner adds a photo of the meter to a reading they gave, in case the figure is ever questioned. One photo per
   * reading, never replaced: it is evidence, like a booking photo. The file is private (the owner and admins see it).
   */
  async customerAddsMeterPhoto(auth: AuthContext, tractorId: string, readingId: string, body: unknown, originalName: string | undefined, meta: RequestMeta) {
    await this.ownTractor(auth, tractorId);
    const reading = await this.prisma.$transaction(async (tx) => {
      const r = await tx.tractorHourReading.findFirst({ where: { id: readingId, tractorId } });
      if (!r || r.recordedById !== auth.userId) throw new NotFoundException({ code: 'READING_NOT_FOUND', message: 'That reading was not found.' });
      if (r.photoFileId) throw new ConflictException({ code: 'METER_PHOTO_EXISTS', message: 'This reading already has a photo of the meter.' });
      const file = await this.files.saveImage(tx, auth, body, originalName, FileSensitivity.PRIVATE);
      const updated = await tx.tractorHourReading.update({ where: { id: r.id }, data: { photoFileId: file.id } });
      await this.audit.record(tx, { actor: auth, meta, action: 'tractor.hours_photo_added', entityType: 'tractor', entityId: tractorId, after: { readingId, fileId: file.id, sizeBytes: file.sizeBytes } });
      return updated;
    });
    return { reading: readingView(reading) };
  }

  // ------------------------------------------------------------------------------------------------ customer access

  async customerProfile(auth: AuthContext, tractorId: string): Promise<TractorProfile> {
    await this.ownTractor(auth, tractorId);
    return this.profileForTractor(this.prisma, tractorId);
  }

  private async ownTractor(auth: AuthContext, tractorId: string): Promise<void> {
    const customer = await this.profiles.customerOf(auth.userId);
    const owned = await this.prisma.tractor.findFirst({ where: { id: tractorId, customerId: customer.id, deletedAt: null }, select: { id: true } });
    if (!owned) throw new NotFoundException({ code: 'TRACTOR_NOT_FOUND', message: 'That tractor was not found.' });
  }

  // ------------------------------------------------------------------------------------------------ mechanic access

  /** The mechanic's own live job (not finished), or "not found": the same answer a stranger would get. */
  private async myLiveJob(db: DbClient, auth: AuthContext, bookingId: string) {
    const mechanic = await this.profiles.mechanicOf(auth.userId, db);
    const booking = await db.booking.findFirst({ where: { id: bookingId, currentMechanicId: mechanic.id, status: { notIn: ['COMPLETED', 'CANCELLED'] } }, select: { id: true, tractorId: true } });
    if (!booking) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'That job was not found.' });
    return booking;
  }

  async mechanicRecordsHours(auth: AuthContext, bookingId: string, hours: number, meta: RequestMeta) {
    const result = await this.prisma.$transaction(async (tx) => {
      const booking = await this.myLiveJob(tx, auth, bookingId);
      const r = await recordReading(tx, { tractorId: booking.tractorId, hours, source: 'MECHANIC', origin: 'UPDATE', userId: auth.userId, bookingId });
      if (!r.duplicate) {
        await this.audit.record(tx, { actor: auth, meta, action: 'tractor.hours_recorded', entityType: 'booking', entityId: bookingId, after: { hours, by: 'mechanic', tractorId: booking.tractorId, readingId: r.reading.id, flagged: r.flagged } });
      }
      return { booking, hours: Number(r.reading.hours), updatedAt: r.reading.readingAt.toISOString() };
    });
    return { hours: result.hours, updatedAt: result.updatedAt, profile: await this.profileForTractor(this.prisma, result.booking.tractorId) };
  }

  async mechanicAddsServiceRecord(auth: AuthContext, bookingId: string, dto: { task?: MaintenanceTask; description: string; partNumber?: string; sparePartId?: string; engineHours?: number }, meta: RequestMeta) {
    const created = await this.prisma.$transaction(async (tx) => {
      const booking = await this.myLiveJob(tx, auth, bookingId);
      if (dto.sparePartId) {
        const part = await tx.sparePart.findFirst({ where: { id: dto.sparePartId, deletedAt: null }, select: { id: true } });
        if (!part) throw new UnprocessableEntityException({ code: 'SPARE_PART_NOT_FOUND', message: 'That spare part does not exist.' });
      }
      const tractor = await tx.tractor.findUniqueOrThrow({ where: { id: booking.tractorId }, select: { engineHours: true } });
      const offset = await this.settings.getInteger('business.utc_offset_minutes');
      const row = await tx.tractorServiceRecord.create({
        data: {
          tractorId: booking.tractorId,
          bookingId,
          task: dto.task ?? null,
          description: dto.description.trim(),
          partNumber: dto.partNumber?.trim() || null,
          sparePartId: dto.sparePartId ?? null,
          performedOn: new Date(`${localDate(new Date(), offset)}T00:00:00.000Z`),
          engineHours: dto.engineHours !== undefined ? money(dto.engineHours) : tractor.engineHours,
          recordedById: auth.userId,
        },
      });
      await this.audit.record(tx, { actor: auth, meta, action: 'tractor.service_recorded', entityType: 'booking', entityId: bookingId, after: { recordId: row.id, task: dto.task ?? null, description: dto.description } });
      return { id: row.id, tractorId: booking.tractorId };
    });
    return { id: created.id, profile: await this.profileForTractor(this.prisma, created.tractorId) };
  }

  /**
   * At completion: the meter reading the mechanic gave becomes a reading in the tractor's history, and each filter or other
   * catalogue part that was installed becomes a service record, so "previously replaced components" is a fact of the job and
   * not something somebody has to remember to type. Parts with no catalogue link are recorded by name only.
   */
  async recordCompletion(db: DbClient, booking: { id: string; tractorId: string }, job: { id: string; mechanicId: string; engineHoursAtService: Prisma.Decimal | null }, userId: string): Promise<void> {
    const offset = await this.settings.getInteger('business.utc_offset_minutes');
    const today = new Date(`${localDate(new Date(), offset)}T00:00:00.000Z`);
    const tractor = await db.tractor.findUniqueOrThrow({ where: { id: booking.tractorId }, select: { engineHours: true } });
    let hours: Prisma.Decimal = tractor.engineHours;
    if (job.engineHoursAtService && job.engineHoursAtService.gt(tractor.engineHours)) {
      hours = job.engineHoursAtService;
      await recordReading(db, { tractorId: booking.tractorId, hours: Number(hours), source: 'MECHANIC', origin: 'SERVICE', userId, bookingId: booking.id });
    }
    const used = await db.partsUsage.findMany({ where: { jobRecordId: job.id, status: 'INSTALLED' }, include: { sparePart: { include: { filterEntry: { select: { category: true } } } } } });
    const already = await db.tractorServiceRecord.findMany({ where: { bookingId: booking.id }, select: { description: true, partNumber: true } });
    for (const p of used) {
      const category = p.sparePart?.filterEntry?.category;
      const task = category ? FILTER_TASK[category] ?? null : null;
      const description = `${p.nameSnapshot}${Number(p.quantity) !== 1 ? ` x ${Number(p.quantity)}` : ''}`;
      if (already.some((a) => a.description === description && a.partNumber === (p.sparePart?.partNumber ?? null))) continue;
      await db.tractorServiceRecord.create({
        data: { tractorId: booking.tractorId, bookingId: booking.id, task, description, partNumber: p.sparePart?.partNumber ?? null, sparePartId: p.sparePartId, performedOn: today, engineHours: hours, recordedById: userId },
      });
    }
  }

  // ----------------------------------------------------------------------------------------------- spare-parts finder

  /**
   * Searches the filter and part list. With a model it returns only parts listed for that model (and how sure the tie is);
   * with a brand, parts listed for any of its models; with only a search text, everything that matches. The text is matched
   * against part numbers (OEM, aftermarket, interchange), brands, model names, categories and notes.
   */
  async findParts(query: { q?: string; brandId?: string; modelId?: string; category?: FilterView['category']; page?: number; pageSize?: number }) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, query.pageSize ?? 20));
    const q = query.q?.trim();
    const model = query.modelId ? await this.prisma.tractorModel.findUnique({ where: { id: query.modelId }, select: { id: true, brandId: true } }) : null;
    if (query.modelId && !model) throw new NotFoundException({ code: 'TRACTOR_MODEL_NOT_FOUND', message: 'That tractor model was not found.' });
    const contains = (field: string) => ({ [field]: { contains: q, mode: 'insensitive' as const } });
    const AND: Prisma.FilterEntryWhereInput[] = [{ isActive: true }];
    if (model) AND.push({ fitments: { some: { OR: [{ tractorModelId: model.id }, { tractorModelId: null, tractorBrandId: model.brandId, tier: 'GROUP' }] } } });
    else if (query.brandId) AND.push({ OR: [{ brandId: query.brandId }, { fitments: { some: { tractorBrandId: query.brandId } } }] });
    if (query.category) AND.push({ category: query.category });
    if (q) {
      AND.push({
        OR: [
          contains('brandText'), contains('modelsText'), contains('categoryText'), contains('typeText'), contains('notesText'), contains('oemText'), contains('aftermarketText'), contains('interchangeText'),
          { references: { some: { OR: [contains('partNumber'), contains('description'), contains('brand'), contains('rawText')] } } },
        ],
      });
    }
    const where: Prisma.FilterEntryWhereInput = { AND };
    const [total, rows] = await Promise.all([
      this.prisma.filterEntry.count({ where }),
      this.prisma.filterEntry.findMany({
        where,
        orderBy: [{ brandText: 'asc' }, { category: 'asc' }, { sourceRow: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          references: { orderBy: { sequence: 'asc' } },
          sparePart: { select: { id: true, isActive: true, deletedAt: true } },
          fitments: { include: { tractorModel: { select: { id: true, name: true, brand: { select: { name: true } } } } } },
        },
      }),
    ]);
    const items = rows.map((e) => {
      const mine = model ? e.fitments.filter((f) => f.tractorModelId === model.id || (f.tractorModelId === null && f.tractorBrandId === model.brandId && f.tier === 'GROUP')) : [];
      const tier = mine.reduce<Tier | null>((best, f) => (best === null || RANK[f.tier] > RANK[best] ? f.tier : best), null);
      const notes = [...new Set(mine.map((f) => f.note?.trim()).filter((n): n is string => Boolean(n)))];
      return {
        ...this.entryView(e, tier, notes),
        models: e.fitments.filter((f) => f.tractorModel).slice(0, 12).map((f) => ({ modelId: f.tractorModelId, brand: f.tractorModel!.brand.name, name: f.tractorModel!.name, tier: f.tier })),
        unmatchedTokens: e.fitments.filter((f) => f.tier === 'UNMATCHED').map((f) => f.token),
      };
    });
    return { items, total, page, pageSize, notice: PRICE_NOTICE };
  }
}

function num(v: Prisma.Decimal | number | null | undefined): number | null {
  return v === null || v === undefined ? null : Number(v);
}
