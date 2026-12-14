import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { FileSensitivity, Prisma, type Customer, type Mechanic } from '../../generated/prisma/client.js';
import { money } from '../../common/money.js';
import { businessYear, tractorAgeYears } from '../../common/tractor-age.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { FilesService } from '../files/files.service.js';
import { SettingsService } from '../platform-settings/settings.service.js';
import { recordReading } from '../tractor-intelligence/hour-readings.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import type {
  SetAvailabilityDto,
  SetServiceAreaDto,
  SetSkillsDto,
  TractorInputDto,
  UpdateCustomerProfileDto,
  UpdateMechanicProfileDto,
} from './dto/people.dto.js';

export const tractorInclude = {
  tractorModel: { include: { brand: true, series: { select: { name: true, offers2wd: true, offers4wd: true } } } },
  tractorVariant: true,
  /** The newest photo the customer uploaded for this tractor. */
  tractorDocuments: { where: { docType: 'PHOTO' }, orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.TractorInclude;
type TractorRow = Prisma.TractorGetPayload<{ include: typeof tractorInclude }>;

/** `currentYear` is the year now in the business time zone; the age is derived from it and the purchase year. */
export function tractorView(t: TractorRow, currentYear: number) {
  const brand = t.tractorModel?.brand.name ?? t.brandOther ?? 'Unknown brand';
  const model = t.tractorModel?.name ?? t.modelOther ?? '';
  return {
    id: t.id,
    displayName: `${brand} ${model}`.trim(),
    brandName: brand,
    modelName: model,
    tractorModelId: t.tractorModelId,
    tractorVariantId: t.tractorVariantId,
    variantName: t.tractorVariant?.name ?? null,
    horsepower: t.tractorModel?.horsepower ?? null,
    seriesName: t.tractorModel?.series?.name ?? null,
    seriesOffers2wd: t.tractorModel?.series?.offers2wd ?? null,
    seriesOffers4wd: t.tractorModel?.series?.offers4wd ?? null,
    driveType: t.driveType,
    engineHoursUpdatedAt: t.engineHoursUpdatedAt?.toISOString() ?? null,
    registrationNumber: t.registrationNumber,
    manufacturingYear: t.manufacturingYear,
    purchaseYear: t.purchaseYear,
    ageYears: tractorAgeYears(t.purchaseYear, currentYear),
    photoUrl: t.tractorDocuments[0] ? `/files/${t.tractorDocuments[0].fileId}` : null,
    engineHours: t.engineHours.toString(),
    locationLabel: t.locationLabel,
    lat: t.lat,
    lng: t.lng,
  };
}

/** The signed-in person's own records: customer profile + tractors, mechanic profile + onboarding. */
@Injectable()
export class ProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
  ) {}

  /** The year it is now where the business operates. */
  async currentYear(): Promise<number> {
    return businessYear(new Date(), await this.settings.getInteger('business.utc_offset_minutes'));
  }

  async customerOf(userId: string, db: DbClient = this.prisma): Promise<Customer> {
    const customer = await db.customer.findFirst({ where: { userId, deletedAt: null } });
    if (!customer) throw new ForbiddenException({ code: 'NOT_A_CUSTOMER', message: 'This account has no customer profile.' });
    return customer;
  }

  async mechanicOf(userId: string, db: DbClient = this.prisma): Promise<Mechanic> {
    const mechanic = await db.mechanic.findFirst({ where: { userId, deletedAt: null } });
    if (!mechanic) throw new ForbiddenException({ code: 'NOT_A_MECHANIC', message: 'This account has no mechanic profile.' });
    return mechanic;
  }

  // ---------------------------------------------------------------------------------------------- customer

  async customerProfile(auth: AuthContext) {
    const customer = await this.prisma.customer.findFirstOrThrow({ where: { userId: auth.userId, deletedAt: null }, include: { user: { select: { phone: true } } } });
    return {
      id: customer.id,
      fullName: customer.fullName,
      phone: customer.user.phone,
      addressLine: customer.addressLine,
      villageTown: customer.villageTown,
      district: customer.district,
      state: customer.state,
      pincode: customer.pincode,
      lat: customer.lat,
      lng: customer.lng,
      photoUrl: customer.photoFileId ? `/files/${customer.photoFileId}` : null,
    };
  }

  async updateCustomerProfile(auth: AuthContext, dto: UpdateCustomerProfileDto, meta: RequestMeta) {
    const customer = await this.customerOf(auth.userId);
    await this.prisma.$transaction(async (tx) => {
      await tx.customer.update({
        where: { id: customer.id },
        data: { fullName: dto.fullName, addressLine: dto.addressLine, villageTown: dto.villageTown, district: dto.district, state: dto.state, pincode: dto.pincode, lat: dto.lat, lng: dto.lng },
      });
      await this.audit.record(tx, { actor: auth, meta, action: 'customer.profile_update', entityType: 'customer', entityId: customer.id, after: { fields: Object.keys(dto) } });
    });
    return this.customerProfile(auth);
  }

  async listTractors(auth: AuthContext) {
    const customer = await this.customerOf(auth.userId);
    const rows = await this.prisma.tractor.findMany({
      where: { customerId: customer.id, deletedAt: null },
      include: tractorInclude,
      orderBy: { createdAt: 'desc' },
    });
    const year = await this.currentYear();
    return rows.map((r) => tractorView(r, year));
  }

  async getTractor(auth: AuthContext, id: string) {
    const customer = await this.customerOf(auth.userId);
    const row = await this.prisma.tractor.findFirst({ where: { id, customerId: customer.id, deletedAt: null }, include: tractorInclude });
    if (!row) throw new NotFoundException({ code: 'TRACTOR_NOT_FOUND', message: 'That tractor was not found.' });
    return tractorView(row, await this.currentYear());
  }

  private normaliseRegistration(value: string | undefined): string | null | undefined {
    if (value === undefined) return undefined;
    const cleaned = value.replace(/\s+/g, '').toUpperCase();
    return cleaned.length > 0 ? cleaned : null;
  }

  /**
   * Checks the model, the variant and the years, and works out which variant to store. A variant must belong to the
   * chosen model. When the customer picked a model that has exactly one variant, that one is used so the tractor
   * always resolves to a specification, unless that version is for the other drive type: a 2WD version's specification is
   * never attached to a tractor the customer says is 4WD (the tractor then has no specification of its own, and says so).
   * `undefined` means "leave the stored variant alone".
   */
  private async checkTractorModel(dto: TractorInputDto, creating: boolean, existing?: { tractorModelId: string | null; manufacturingYear: number | null; driveType?: string | null; variantDriveType?: string | null }): Promise<string | null | undefined> {
    const modelId = dto.tractorModelId ?? existing?.tractorModelId ?? undefined;
    let variantId: string | null | undefined;
    const drive = dto.driveType ?? existing?.driveType ?? null;
    /** A version that is plainly 2WD or 4WD contradicts the other choice. Other wording ("Both", "Standard") settles nothing. */
    const contradicts = (versionDrive: string | null | undefined): boolean => drive !== null && (versionDrive === '2WD' || versionDrive === '4WD') && versionDrive !== drive;

    if (dto.tractorModelId) {
      const model = await this.prisma.tractorModel.findFirst({ where: { id: dto.tractorModelId, isActive: true }, include: { variants: { where: { isActive: true }, select: { id: true, driveType: true } } } });
      if (!model) throw new UnprocessableEntityException({ code: 'TRACTOR_MODEL_NOT_FOUND', message: 'That tractor model does not exist.' });
      if (!dto.tractorVariantId) {
        if (model.variants.length === 1) variantId = contradicts(model.variants[0]!.driveType) ? null : model.variants[0]!.id;
        else if (existing?.tractorModelId !== dto.tractorModelId) variantId = null;
      }
    } else if (creating && !(dto.brandOther && dto.modelOther)) {
      throw new UnprocessableEntityException({
        code: 'TRACTOR_MODEL_REQUIRED',
        message: 'Choose a tractor model, or enter the brand and model by hand.',
      });
    }

    if (dto.tractorVariantId) {
      const variant = await this.prisma.tractorVariant.findFirst({ where: { id: dto.tractorVariantId, isActive: true }, select: { modelId: true, driveType: true } });
      if (!variant || variant.modelId !== modelId) {
        throw new UnprocessableEntityException({ code: 'TRACTOR_VARIANT_MISMATCH', message: 'That variant does not belong to the chosen tractor model.' });
      }
      if (contradicts(variant.driveType)) {
        throw new UnprocessableEntityException({ code: 'TRACTOR_VARIANT_DRIVE_MISMATCH', message: `That version is a ${variant.driveType}, but this tractor is a ${drive}. Choose the matching version, or change 2WD / 4WD.` });
      }
      variantId = dto.tractorVariantId;
    }
    if (!modelId && dto.tractorVariantId === undefined) variantId = undefined;
    // Editing: a stored version that now contradicts the drive type is let go, not kept with a specification that is not this tractor's.
    if (variantId === undefined && contradicts(existing?.variantDriveType)) variantId = null;

    if (dto.purchaseYear !== undefined) {
      const year = await this.currentYear();
      if (dto.purchaseYear > year) {
        throw new UnprocessableEntityException({ code: 'PURCHASE_YEAR_IN_FUTURE', message: 'The purchase year cannot be in the future.' });
      }
      const made = dto.manufacturingYear ?? existing?.manufacturingYear ?? null;
      if (made !== null && dto.purchaseYear < made) {
        throw new UnprocessableEntityException({ code: 'PURCHASE_BEFORE_MANUFACTURE', message: 'The purchase year is earlier than the year the tractor was made.' });
      }
    }
    return variantId;
  }

  private duplicateRegistration(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException({ code: 'TRACTOR_REGISTRATION_EXISTS', message: 'A tractor with this registration number is already registered.' });
    }
    throw error;
  }

  async createTractor(auth: AuthContext, dto: TractorInputDto, meta: RequestMeta) {
    const customer = await this.customerOf(auth.userId);
    const variantId = await this.checkTractorModel(dto, true);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.tractor.create({
          data: {
            customerId: customer.id,
            tractorModelId: dto.tractorModelId,
            tractorVariantId: variantId ?? null,
            purchaseYear: dto.purchaseYear,
            // When a catalogue model is chosen, the free-text fields would only contradict it.
            brandOther: dto.tractorModelId ? null : dto.brandOther,
            modelOther: dto.tractorModelId ? null : dto.modelOther,
            registrationNumber: this.normaliseRegistration(dto.registrationNumber),
            manufacturingYear: dto.manufacturingYear,
            driveType: dto.driveType,
            locationLabel: dto.locationLabel,
            lat: dto.lat,
            lng: dto.lng,
          },
          include: tractorInclude,
        });
        // The hour-meter reading on the day the tractor was added: the first entry of its reading history.
        if (dto.engineHours !== undefined) {
          await recordReading(tx, { tractorId: row.id, hours: dto.engineHours, source: 'CUSTOMER', origin: 'REGISTRATION', userId: auth.userId });
        }
        await this.audit.record(tx, { actor: auth, meta, action: 'tractor.create', entityType: 'tractor', entityId: row.id, after: { registrationNumber: row.registrationNumber, engineHours: dto.engineHours ?? null } });
        return dto.engineHours === undefined ? row : tx.tractor.findUniqueOrThrow({ where: { id: row.id }, include: tractorInclude });
      });
      return tractorView(created, await this.currentYear());
    } catch (error) {
      return this.duplicateRegistration(error);
    }
  }

  async updateTractor(auth: AuthContext, id: string, dto: TractorInputDto, meta: RequestMeta) {
    const customer = await this.customerOf(auth.userId);
    const current = await this.prisma.tractor.findFirstOrThrow({ where: { id, customerId: customer.id, deletedAt: null }, select: { tractorModelId: true, manufacturingYear: true, engineHours: true, driveType: true, tractorVariant: { select: { driveType: true } } } }).catch(() => {
      throw new NotFoundException({ code: 'TRACTOR_NOT_FOUND', message: 'That tractor was not found.' });
    });
    const variantId = await this.checkTractorModel(dto, false, { ...current, variantDriveType: current.tractorVariant?.driveType ?? null });
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.tractor.update({
          where: { id, customerId: customer.id },
          data: {
            tractorModelId: dto.tractorModelId,
            ...(variantId === undefined ? {} : { tractorVariantId: variantId }),
            purchaseYear: dto.purchaseYear,
            ...(dto.tractorModelId ? { brandOther: null, modelOther: null } : { brandOther: dto.brandOther, modelOther: dto.modelOther }),
            registrationNumber: this.normaliseRegistration(dto.registrationNumber),
            manufacturingYear: dto.manufacturingYear,
            driveType: dto.driveType,
            locationLabel: dto.locationLabel,
            lat: dto.lat,
            lng: dto.lng,
          },
          include: tractorInclude,
        });
        // A changed figure is a new reading with the same rules as "Update tractor hours" (never lower, an unusual rise
        // must be confirmed there): editing the tractor never overwrites the history.
        const changed = dto.engineHours !== undefined && !money(dto.engineHours).eq(current.engineHours);
        if (changed) await recordReading(tx, { tractorId: id, hours: dto.engineHours!, source: 'CUSTOMER', origin: 'UPDATE', userId: auth.userId });
        await this.audit.record(tx, { actor: auth, meta, action: 'tractor.update', entityType: 'tractor', entityId: id, after: { fields: Object.keys(dto) } });
        return changed ? tx.tractor.findUniqueOrThrow({ where: { id }, include: tractorInclude }) : row;
      });
      return tractorView(updated, await this.currentYear());
    } catch (error) {
      return this.duplicateRegistration(error);
    }
  }

  /** Saves the customer's photo of one of their tractors. The newest photo is the one shown. */
  async setTractorPhoto(auth: AuthContext, id: string, body: unknown, originalName: string | undefined, meta: RequestMeta) {
    const customer = await this.customerOf(auth.userId);
    await this.getTractor(auth, id);
    const fileId = await this.prisma.$transaction(async (tx) => {
      const file = await this.files.saveImage(tx, auth, body, originalName, FileSensitivity.PRIVATE);
      await tx.tractorDocument.create({ data: { tractorId: id, docType: 'PHOTO', fileId: file.id } });
      await tx.tractor.update({ where: { id, customerId: customer.id }, data: { updatedAt: new Date() } });
      await this.audit.record(tx, { actor: auth, meta, action: 'tractor.photo', entityType: 'tractor', entityId: id, after: { fileId: file.id, sizeBytes: file.sizeBytes } });
      return file.id;
    });
    return { id, photoUrl: `/files/${fileId}` };
  }

  async deleteTractor(auth: AuthContext, id: string, meta: RequestMeta) {
    const customer = await this.customerOf(auth.userId);
    await this.getTractor(auth, id);
    const live = await this.prisma.booking.count({ where: { tractorId: id, status: { notIn: ['COMPLETED', 'CANCELLED'] } } });
    if (live > 0) {
      throw new ConflictException({ code: 'TRACTOR_HAS_OPEN_BOOKINGS', message: 'This tractor has a booking in progress. Finish or cancel it first.' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.tractor.update({ where: { id, customerId: customer.id }, data: { deletedAt: new Date() } });
      await this.audit.record(tx, { actor: auth, meta, action: 'tractor.delete', entityType: 'tractor', entityId: id });
    });
    return { id };
  }

  // ---------------------------------------------------------------------------------------------- mechanic

  async mechanicProfile(auth: AuthContext) {
    const m = await this.prisma.mechanic.findFirstOrThrow({
      where: { userId: auth.userId, deletedAt: null },
      include: {
        user: { select: { phone: true } },
        mechanicSkills: { include: { serviceCategory: { select: { id: true, name: true } } } },
        mechanicServiceAreas: { where: { isActive: true } },
      },
    });
    return {
      id: m.id,
      fullName: m.fullName,
      phone: m.user.phone,
      photoUrl: m.photoFileId ? `/files/${m.photoFileId}` : null,
      addressLine: m.addressLine,
      villageTown: m.villageTown,
      district: m.district,
      state: m.state,
      pincode: m.pincode,
      experienceYears: m.experienceYears,
      workshopName: m.workshopName,
      workshopAddress: m.workshopAddress,
      approvalStatus: m.approvalStatus,
      rejectionReason: m.rejectionReason,
      suspensionReason: m.suspensionReason,
      isAvailable: m.isAvailable,
      ratingAvg: m.ratingAvg.toString(),
      ratingCount: m.ratingCount,
      jobsCompleted: m.jobsCompleted,
      skills: m.mechanicSkills.filter((s) => s.tractorBrandId === null).map((s) => s.serviceCategory),
      serviceArea: m.mechanicServiceAreas[0]
        ? { label: m.mechanicServiceAreas[0].label, centerLat: m.mechanicServiceAreas[0].centerLat, centerLng: m.mechanicServiceAreas[0].centerLng, radiusKm: m.mechanicServiceAreas[0].radiusKm }
        : null,
    };
  }

  async updateMechanicProfile(auth: AuthContext, dto: UpdateMechanicProfileDto, meta: RequestMeta) {
    const mechanic = await this.mechanicOf(auth.userId);
    await this.prisma.$transaction(async (tx) => {
      await tx.mechanic.update({
        where: { id: mechanic.id },
        data: {
          fullName: dto.fullName,
          addressLine: dto.addressLine,
          villageTown: dto.villageTown,
          district: dto.district,
          state: dto.state,
          pincode: dto.pincode,
          experienceYears: dto.experienceYears,
          workshopName: dto.workshopName,
          workshopAddress: dto.workshopAddress,
        },
      });
      await this.audit.record(tx, { actor: auth, meta, action: 'mechanic.profile_update', entityType: 'mechanic', entityId: mechanic.id, after: { fields: Object.keys(dto) } });
    });
    return this.mechanicProfile(auth);
  }

  async setSkills(auth: AuthContext, dto: SetSkillsDto, meta: RequestMeta) {
    const mechanic = await this.mechanicOf(auth.userId);
    const found = await this.prisma.serviceCategory.count({ where: { id: { in: dto.categoryIds }, isActive: true } });
    if (found !== dto.categoryIds.length) {
      throw new UnprocessableEntityException({ code: 'CATEGORY_NOT_FOUND', message: 'One of the selected categories does not exist.' });
    }
    await this.prisma.$transaction(async (tx) => {
      // Only the "all brands" skills are managed here; brand-specific skills (if any) are left alone.
      await tx.mechanicSkill.deleteMany({ where: { mechanicId: mechanic.id, tractorBrandId: null } });
      if (dto.categoryIds.length > 0) {
        await tx.mechanicSkill.createMany({ data: dto.categoryIds.map((serviceCategoryId) => ({ mechanicId: mechanic.id, serviceCategoryId })) });
      }
      await this.audit.record(tx, { actor: auth, meta, action: 'mechanic.skills_set', entityType: 'mechanic', entityId: mechanic.id, after: { categoryIds: dto.categoryIds } });
    });
    return this.mechanicProfile(auth);
  }

  async setServiceArea(auth: AuthContext, dto: SetServiceAreaDto, meta: RequestMeta) {
    const mechanic = await this.mechanicOf(auth.userId);
    await this.prisma.$transaction(async (tx) => {
      await tx.mechanicServiceArea.deleteMany({ where: { mechanicId: mechanic.id } });
      await tx.mechanicServiceArea.create({
        data: { mechanicId: mechanic.id, label: dto.label, centerLat: dto.centerLat, centerLng: dto.centerLng, radiusKm: dto.radiusKm },
      });
      await tx.mechanic.update({ where: { id: mechanic.id }, data: { baseLat: dto.centerLat, baseLng: dto.centerLng } });
      await this.audit.record(tx, { actor: auth, meta, action: 'mechanic.service_area_set', entityType: 'mechanic', entityId: mechanic.id, after: { label: dto.label, radiusKm: dto.radiusKm } });
    });
    return this.mechanicProfile(auth);
  }

  async setAvailability(auth: AuthContext, dto: SetAvailabilityDto, meta: RequestMeta) {
    const mechanic = await this.mechanicOf(auth.userId);
    if (dto.isAvailable) {
      if (mechanic.approvalStatus !== 'APPROVED') {
        throw new ForbiddenException({ code: 'MECHANIC_NOT_APPROVED', message: 'You can receive jobs once the team has approved your profile.' });
      }
      const [areas, skills] = await Promise.all([
        this.prisma.mechanicServiceArea.count({ where: { mechanicId: mechanic.id, isActive: true } }),
        this.prisma.mechanicSkill.count({ where: { mechanicId: mechanic.id } }),
      ]);
      if (areas === 0 || skills === 0) {
        throw new UnprocessableEntityException({
          code: 'PROFILE_INCOMPLETE',
          message: 'Set the services you do and the area you cover first, or no jobs can be offered to you.',
        });
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.mechanic.update({ where: { id: mechanic.id }, data: { isAvailable: dto.isAvailable, availabilityUpdatedAt: new Date(), lastSeenAt: new Date() } });
      await this.audit.record(tx, { actor: auth, meta, action: 'mechanic.availability', entityType: 'mechanic', entityId: mechanic.id, after: { isAvailable: dto.isAvailable } });
    });
    return this.mechanicProfile(auth);
  }
}
