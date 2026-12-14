import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { BookingStatus, FileSensitivity, Prisma, UserRole, type SavedAddress } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { OtpService } from '../auth/otp.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { FilesService } from '../files/files.service.js';
import type { AddressInputDto, DeleteAccountDto, PhoneChangeRequestDto, PhoneChangeVerifyDto, UpdateAccountDto } from './dto/account.dto.js';

/** How many places one person can keep in the location picker. */
export const MAX_SAVED_ADDRESSES = 20;
/** The working radius a mechanic gets when their first place is chosen in the picker; they can change it in Profile. */
const DEFAULT_RADIUS_KM = 25;
const OPEN_BOOKING = { notIn: [BookingStatus.COMPLETED, BookingStatus.CANCELLED] };

const LABEL_NAME: Record<SavedAddress['label'], string> = { HOME: 'Home', FARM: 'Farm', WORK: 'Work', OTHER: 'Other' };

export function addressView(a: SavedAddress) {
  return {
    id: a.id,
    label: a.label,
    name: a.name,
    /** What the location bar shows: the name for OTHER, otherwise Home / Farm / Work. */
    title: a.label === 'OTHER' && a.name ? a.name : LABEL_NAME[a.label],
    addressLine: a.addressLine,
    villageTown: a.villageTown,
    district: a.district,
    state: a.state,
    pincode: a.pincode,
    lat: a.lat,
    lng: a.lng,
    isSelected: a.isSelected,
    updatedAt: a.updatedAt.toISOString(),
  };
}

/** The signed-in customer's or mechanic's own account: photo, language, phone number, saved places, and closing it. */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly otp: OtpService,
  ) {}

  private assertAppUser(auth: AuthContext): void {
    if (auth.role !== UserRole.CUSTOMER && auth.role !== UserRole.MECHANIC) {
      throw new UnprocessableEntityException({ code: 'APP_ACCOUNT_ONLY', message: 'This is for customer and mechanic accounts.' });
    }
  }

  // ---------------------------------------------------------------------------------------------- account

  async account(auth: AuthContext) {
    this.assertAppUser(auth);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: {
        id: true,
        role: true,
        phone: true,
        email: true,
        preferredLanguage: true,
        createdAt: true,
        customer: { select: { fullName: true, photoFileId: true } },
        mechanic: { select: { fullName: true, photoFileId: true } },
      },
    });
    const person = user.customer ?? user.mechanic;
    return {
      id: user.id,
      role: user.role,
      fullName: person?.fullName ?? null,
      phone: user.phone,
      email: user.email,
      preferredLanguage: user.preferredLanguage,
      photoUrl: person?.photoFileId ? `/files/${person.photoFileId}` : null,
      memberSince: user.createdAt.toISOString(),
    };
  }

  async updateAccount(auth: AuthContext, dto: UpdateAccountDto, meta: RequestMeta) {
    this.assertAppUser(auth);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: auth.userId }, data: { preferredLanguage: dto.preferredLanguage, email: dto.email } });
        await this.audit.record(tx, { actor: auth, meta, action: 'account.update', entityType: 'user', entityId: auth.userId, after: { fields: Object.keys(dto) } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'EMAIL_IN_USE', message: 'That email address is already used by another account.' });
      }
      throw error;
    }
    return this.account(auth);
  }

  // ---------------------------------------------------------------------------------------------- photo

  async setPhoto(auth: AuthContext, body: unknown, originalName: string | undefined, meta: RequestMeta) {
    this.assertAppUser(auth);
    await this.prisma.$transaction(async (tx) => {
      const file = await this.files.saveImage(tx, auth, body, originalName, FileSensitivity.PRIVATE);
      await this.attachPhoto(tx, auth, file.id);
      await this.audit.record(tx, { actor: auth, meta, action: 'account.photo_set', entityType: 'user', entityId: auth.userId, after: { fileId: file.id, sizeBytes: file.sizeBytes } });
    });
    return this.account(auth);
  }

  async removePhoto(auth: AuthContext, meta: RequestMeta) {
    this.assertAppUser(auth);
    await this.prisma.$transaction(async (tx) => {
      await this.attachPhoto(tx, auth, null);
      await this.audit.record(tx, { actor: auth, meta, action: 'account.photo_removed', entityType: 'user', entityId: auth.userId });
    });
    return this.account(auth);
  }

  private async attachPhoto(db: DbClient, auth: AuthContext, fileId: string | null): Promise<void> {
    if (auth.role === UserRole.CUSTOMER) await db.customer.update({ where: { userId: auth.userId }, data: { photoFileId: fileId } });
    else await db.mechanic.update({ where: { userId: auth.userId }, data: { photoFileId: fileId } });
  }

  // ---------------------------------------------------------------------------------------------- phone number

  /** Sends a code to the new number. The number must not belong to another live account. */
  async requestPhoneChange(auth: AuthContext, dto: PhoneChangeRequestDto, meta: RequestMeta) {
    this.assertAppUser(auth);
    await this.assertPhoneFree(auth, dto.phone);
    return this.otp.request(dto.phone, meta.ip);
  }

  async verifyPhoneChange(auth: AuthContext, dto: PhoneChangeVerifyDto, meta: RequestMeta) {
    this.assertAppUser(auth);
    await this.assertPhoneFree(auth, dto.phone);
    await this.otp.verify(dto.phone, dto.code);
    const before = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { phone: true } });
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: auth.userId }, data: { phone: dto.phone, phoneVerifiedAt: new Date() } });
        // Only the last digits go in the audit trail.
        await this.audit.record(tx, { actor: auth, meta, action: 'account.phone_changed', entityType: 'user', entityId: auth.userId, before: { phoneLast4: before.phone?.slice(-4) ?? null }, after: { phoneLast4: dto.phone.slice(-4) } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw this.phoneTaken();
      throw error;
    }
    return this.account(auth);
  }

  private phoneTaken(): ConflictException {
    return new ConflictException({ code: 'PHONE_IN_USE', message: 'That mobile number already has an account.' });
  }

  private async assertPhoneFree(auth: AuthContext, phone: string): Promise<void> {
    const other = await this.prisma.user.findFirst({ where: { phone, deletedAt: null }, select: { id: true } });
    if (other?.id === auth.userId) throw new UnprocessableEntityException({ code: 'SAME_PHONE', message: 'That is already your number.' });
    if (other) throw this.phoneTaken();
  }

  // ---------------------------------------------------------------------------------------------- closing the account

  /**
   * Closes the account. Refused while a booking (customer) or a job (mechanic) is still open, because someone is
   * relying on it. Bookings, invoices and payments are kept, as the law requires for financial records; the person
   * can no longer sign in, and the mobile number is free to register again.
   */
  async deleteAccount(auth: AuthContext, dto: DeleteAccountDto, meta: RequestMeta) {
    this.assertAppUser(auth);
    const now = new Date();
    if (auth.role === UserRole.CUSTOMER) {
      const customer = await this.prisma.customer.findUniqueOrThrow({ where: { userId: auth.userId }, select: { id: true } });
      const open = await this.prisma.booking.count({ where: { customerId: customer.id, status: OPEN_BOOKING } });
      if (open > 0) {
        throw new ConflictException({ code: 'ACCOUNT_HAS_OPEN_BOOKINGS', message: `You have ${open} booking${open === 1 ? '' : 's'} in progress. Finish or cancel ${open === 1 ? 'it' : 'them'} first.` });
      }
    } else {
      const mechanic = await this.prisma.mechanic.findUniqueOrThrow({ where: { userId: auth.userId }, select: { id: true } });
      const open = await this.prisma.booking.count({ where: { currentMechanicId: mechanic.id, status: OPEN_BOOKING } });
      if (open > 0) {
        throw new ConflictException({ code: 'ACCOUNT_HAS_OPEN_JOBS', message: `You have ${open} job${open === 1 ? '' : 's'} in progress. Finish ${open === 1 ? 'it' : 'them'} or ask our team to reassign first.` });
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: auth.userId }, data: { deletedAt: now } });
      if (auth.role === UserRole.CUSTOMER) await tx.customer.update({ where: { userId: auth.userId }, data: { deletedAt: now } });
      else await tx.mechanic.update({ where: { userId: auth.userId }, data: { deletedAt: now, isAvailable: false, availabilityUpdatedAt: now } });
      await tx.authSession.updateMany({ where: { userId: auth.userId, revokedAt: null }, data: { revokedAt: now } });
      await tx.deviceToken.deleteMany({ where: { userId: auth.userId } });
      await tx.savedAddress.deleteMany({ where: { userId: auth.userId } });
      // A Google / Apple link would stop the same account being linked to a new sign-up later.
      await tx.socialIdentity.deleteMany({ where: { userId: auth.userId } });
      await this.audit.record(tx, { actor: auth, meta, action: 'account.deleted', entityType: 'user', entityId: auth.userId, after: { reason: dto.reason ?? null } });
    });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------------------------- saved places

  async addresses(auth: AuthContext) {
    this.assertAppUser(auth);
    const rows = await this.prisma.savedAddress.findMany({ where: { userId: auth.userId }, orderBy: [{ isSelected: 'desc' }, { updatedAt: 'desc' }] });
    return rows.map(addressView);
  }

  async createAddress(auth: AuthContext, dto: AddressInputDto, meta: RequestMeta) {
    this.assertAppUser(auth);
    const count = await this.prisma.savedAddress.count({ where: { userId: auth.userId } });
    if (count >= MAX_SAVED_ADDRESSES) {
      throw new UnprocessableEntityException({ code: 'TOO_MANY_ADDRESSES', message: `You can keep up to ${MAX_SAVED_ADDRESSES} places. Remove one first.` });
    }
    const select = dto.select ?? true;
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.savedAddress.create({ data: { userId: auth.userId, ...this.fields(dto) } });
      if (select || count === 0) await this.selectIn(tx, auth, created);
      await this.audit.record(tx, { actor: auth, meta, action: 'address.create', entityType: 'saved_address', entityId: created.id, after: { label: dto.label } });
      return created;
    });
    return addressView(await this.prisma.savedAddress.findUniqueOrThrow({ where: { id: row.id } }));
  }

  async updateAddress(auth: AuthContext, id: string, dto: AddressInputDto, meta: RequestMeta) {
    const current = await this.own(auth, id);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.savedAddress.update({ where: { id }, data: this.fields(dto) });
      // The selected place moved: the booking address (customer) or working area (mechanic) moves with it.
      if (current.isSelected || dto.select) await this.selectIn(tx, auth, updated);
      await this.audit.record(tx, { actor: auth, meta, action: 'address.update', entityType: 'saved_address', entityId: id, after: { label: dto.label } });
    });
    return addressView(await this.prisma.savedAddress.findUniqueOrThrow({ where: { id } }));
  }

  async selectAddress(auth: AuthContext, id: string, meta: RequestMeta) {
    const row = await this.own(auth, id);
    await this.prisma.$transaction(async (tx) => {
      await this.selectIn(tx, auth, row);
      await this.audit.record(tx, { actor: auth, meta, action: 'address.select', entityType: 'saved_address', entityId: id });
    });
    return addressView(await this.prisma.savedAddress.findUniqueOrThrow({ where: { id } }));
  }

  async deleteAddress(auth: AuthContext, id: string, meta: RequestMeta) {
    const row = await this.own(auth, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.savedAddress.delete({ where: { id } });
      await this.audit.record(tx, { actor: auth, meta, action: 'address.delete', entityType: 'saved_address', entityId: id, before: { label: row.label } });
    });
    return { id };
  }

  private fields(dto: AddressInputDto) {
    return {
      label: dto.label,
      name: dto.name ?? null,
      addressLine: dto.addressLine,
      villageTown: dto.villageTown ?? null,
      district: dto.district ?? null,
      state: dto.state ?? null,
      pincode: dto.pincode ?? null,
      lat: dto.lat,
      lng: dto.lng,
    };
  }

  private async own(auth: AuthContext, id: string): Promise<SavedAddress> {
    this.assertAppUser(auth);
    const row = await this.prisma.savedAddress.findFirst({ where: { id, userId: auth.userId } });
    if (!row) throw new NotFoundException({ code: 'ADDRESS_NOT_FOUND', message: 'That place was not found.' });
    return row;
  }

  /**
   * Makes one place the selected one, and copies it to where the rest of the platform reads a location from: the
   * customer's profile address (bookings start from it), or the mechanic's working area (job offers are matched to it;
   * the radius they chose is kept).
   */
  private async selectIn(tx: DbClient, auth: AuthContext, a: SavedAddress): Promise<void> {
    await tx.savedAddress.updateMany({ where: { userId: auth.userId, isSelected: true, id: { not: a.id } }, data: { isSelected: false } });
    await tx.savedAddress.update({ where: { id: a.id }, data: { isSelected: true } });
    if (auth.role === UserRole.CUSTOMER) {
      await tx.customer.update({
        where: { userId: auth.userId },
        data: { addressLine: a.addressLine, villageTown: a.villageTown, district: a.district, state: a.state, pincode: a.pincode, lat: a.lat, lng: a.lng },
      });
      return;
    }
    const mechanic = await tx.mechanic.findUniqueOrThrow({ where: { userId: auth.userId }, select: { id: true } });
    const area = await tx.mechanicServiceArea.findFirst({ where: { mechanicId: mechanic.id, isActive: true }, orderBy: { updatedAt: 'desc' } });
    const label = `Around ${a.villageTown ?? a.addressLine}`.slice(0, 100);
    if (area) await tx.mechanicServiceArea.update({ where: { id: area.id }, data: { label, centerLat: a.lat, centerLng: a.lng } });
    else await tx.mechanicServiceArea.create({ data: { mechanicId: mechanic.id, label, centerLat: a.lat, centerLng: a.lng, radiusKm: DEFAULT_RADIUS_KM } });
    await tx.mechanic.update({ where: { id: mechanic.id }, data: { baseLat: a.lat, baseLng: a.lng } });
  }
}
