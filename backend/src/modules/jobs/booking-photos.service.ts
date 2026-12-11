import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { AttachmentKind, AttachmentPurpose, FileSensitivity, type Booking } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { MAX_PHOTOS_PER_PURPOSE, MECHANIC_PHOTO_PURPOSES, cleanCaption, customerCanAddPhotos, mechanicPhotoPurposes, type MechanicPhotoPurpose } from '../bookings/booking-photos.js';
import { BookingStatusService } from '../bookings/booking-status.service.js';
import { BookingViewService } from '../bookings/booking-view.service.js';
import { FilesService } from '../files/files.service.js';
import { ProfilesService } from '../people/profiles.service.js';

const WHEN: Record<MechanicPhotoPurpose, string> = {
  BEFORE: 'Before-work pictures can be added once you have reached the tractor and until the job is finished.',
  INSPECTION: 'Inspection pictures can be added while you are inspecting the tractor or waiting for the customer\'s answer.',
  PROGRESS: 'Progress pictures can be added while the work is going on.',
  AFTER: 'After-work pictures can be added while you work and once you have marked the work done.',
};

/**
 * Pictures on a booking. The customer adds pictures of the problem; the assigned mechanic adds before, inspection,
 * progress and after pictures. Each is a private file owned by the booking (see `attachments`), stored through the same
 * checks as every other upload (real image bytes, 6 MB at most). Pictures are never edited or deleted: they are
 * evidence of the job.
 */
@Injectable()
export class BookingPhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly statuses: BookingStatusService,
    private readonly views: BookingViewService,
    private readonly files: FilesService,
    private readonly profiles: ProfilesService,
    private readonly audit: AuditService,
  ) {}

  /** The customer adds a picture of the problem to their own booking. */
  async addAsCustomer(auth: AuthContext, bookingId: string, body: unknown, originalName: string | undefined, caption: unknown, meta: RequestMeta) {
    const text = this.caption(caption);
    const customer = await this.profiles.customerOf(auth.userId);
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, bookingId);
      if (booking.customerId !== customer.id) throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'That booking was not found.' });
      if (!customerCanAddPhotos(booking.status)) {
        throw new ConflictException({ code: 'PHOTO_NOT_ALLOWED_NOW', message: 'This booking is finished, so pictures can no longer be added.' });
      }
      await this.store(tx, auth, booking, AttachmentPurpose.REQUEST, body, originalName, text, meta);
    });
    return this.views.detail(bookingId, { kind: 'customer', customerId: customer.id });
  }

  /** The assigned mechanic adds a picture while the job is in the right stage for its purpose. */
  async addAsMechanic(auth: AuthContext, bookingId: string, purposeRaw: unknown, body: unknown, originalName: string | undefined, caption: unknown, meta: RequestMeta) {
    const purpose = MECHANIC_PHOTO_PURPOSES.find((p) => p === purposeRaw);
    if (!purpose) {
      throw new UnprocessableEntityException({
        code: 'PHOTO_PURPOSE_INVALID',
        message: `Say what the picture is for: ${MECHANIC_PHOTO_PURPOSES.join(', ')}.`,
        errors: [{ field: 'purpose', messages: [`must be one of ${MECHANIC_PHOTO_PURPOSES.join(', ')}`] }],
      });
    }
    const text = this.caption(caption);
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.statuses.lock(tx, bookingId);
      if (booking.currentMechanicId !== mechanic.id) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'That job was not found.' });
      if (!mechanicPhotoPurposes(booking.status).includes(purpose)) {
        throw new ConflictException({ code: 'PHOTO_NOT_ALLOWED_NOW', message: WHEN[purpose] });
      }
      await this.store(tx, auth, booking, purpose, body, originalName, text, meta);
    });
    return this.views.detail(bookingId, { kind: 'mechanic', mechanicId: mechanic.id });
  }

  private caption(raw: unknown): string | null {
    try {
      return cleanCaption(raw);
    } catch (e) {
      throw new UnprocessableEntityException({ code: 'PHOTO_CAPTION_INVALID', message: (e as Error).message.replace(/^caption/, 'The caption'), errors: [{ field: 'caption', messages: [(e as Error).message] }] });
    }
  }

  private async store(tx: DbClient, auth: AuthContext, booking: Booking, purpose: AttachmentPurpose, body: unknown, originalName: string | undefined, caption: string | null, meta: RequestMeta) {
    // The booking row is locked, so two uploads at once cannot both slip under the limit.
    const have = await tx.attachment.count({ where: { bookingId: booking.id, purpose, kind: AttachmentKind.PHOTO } });
    const limit = MAX_PHOTOS_PER_PURPOSE[purpose];
    if (have >= limit) {
      throw new ConflictException({ code: 'PHOTO_LIMIT_REACHED', message: `This booking already has ${limit} pictures of this kind. That is the most that can be added.` });
    }
    const file = await this.files.saveImage(tx, auth, body, originalName, FileSensitivity.PRIVATE);
    await tx.attachment.create({ data: { fileId: file.id, bookingId: booking.id, kind: AttachmentKind.PHOTO, purpose, caption } });
    await this.audit.record(tx, { actor: auth, meta, action: 'booking.photo_add', entityType: 'booking', entityId: booking.id, after: { purpose, fileId: file.id, sizeBytes: file.sizeBytes } });
  }
}
