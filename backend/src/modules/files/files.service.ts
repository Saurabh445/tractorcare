import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { FileSensitivity, UserRole, type File } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { EXTENSION, MAX_IMAGE_BYTES, sniffImage } from './image-sniff.js';

/** Repo root: this file is backend/src/modules/files (or backend/dist/modules/files). */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** The browser sends the name URL-encoded; keep only harmless characters so it is safe to show anywhere. */
function cleanName(raw: string | undefined): string {
  let name = raw ?? 'picture';
  try {
    name = decodeURIComponent(name);
  } catch {
    // not encoded: use it as is
  }
  return name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'picture';
}

/**
 * Stores uploaded pictures on local disk (development and a single-server pilot) and records each in `files`.
 * Bytes are never served by path: every download goes through `assertCanRead`, which decides from the database
 * who may see which file. Swapping the disk for object storage later only changes `put` and `stream`.
 */
@Injectable()
export class FilesService {
  private readonly root: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    const configured = config.get<string | undefined>('FILE_STORAGE_DIR');
    this.root = configured ? (isAbsolute(configured) ? configured : resolve(REPO_ROOT, configured)) : resolve(REPO_ROOT, 'storage', 'uploads');
  }

  /** Saves a picture. Throws 413 when too large and 422 when the bytes are not a JPEG, PNG or WebP picture. */
  async saveImage(db: DbClient, auth: AuthContext, body: unknown, originalName: string | undefined, sensitivity: FileSensitivity): Promise<File> {
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new UnprocessableEntityException({ code: 'IMAGE_REQUIRED', message: 'Send the picture as the request body with Content-Type image/jpeg, image/png or image/webp.' });
    }
    if (body.length > MAX_IMAGE_BYTES) {
      throw new PayloadTooLargeException({ code: 'IMAGE_TOO_LARGE', message: `That picture is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB. Choose a smaller one.` });
    }
    const mime = sniffImage(body);
    if (!mime) throw new UnprocessableEntityException({ code: 'IMAGE_TYPE_NOT_ALLOWED', message: 'Only JPEG, PNG or WebP pictures are accepted.' });

    const now = new Date();
    const storageKey = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}.${EXTENSION[mime]}`;
    const target = this.pathOf(storageKey);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body, { flag: 'wx' });
    return db.file.create({
      data: {
        storageKey,
        originalName: cleanName(originalName),
        mimeType: mime,
        sizeBytes: body.length,
        sha256: createHash('sha256').update(body).digest('hex'),
        sensitivity,
        uploadedById: auth.userId,
      },
    });
  }

  /** The disk path of a key, refusing anything that would escape the storage folder. */
  private pathOf(storageKey: string): string {
    const full = resolve(this.root, storageKey);
    if (!full.startsWith(this.root + sep)) throw new Error('Refusing a storage key outside the storage folder');
    return full;
  }

  stream(file: File) {
    const path = this.pathOf(file.storageKey);
    if (!existsSync(path)) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'That file is no longer available.' });
    return createReadStream(path);
  }

  /**
   * Who may read a file. 404 (never 403) when they may not, so ids cannot be probed.
   *  - an admin: any file
   *  - anyone signed in: public media (the tractor catalogue pictures)
   *  - the uploader
   *  - a tractor photo: the customer who owns the tractor, and the mechanic who has (or had) a booking for it
   *  - a booking photo: the booking's customer, and the mechanic it is assigned to now
   */
  async assertCanRead(auth: AuthContext, fileId: string): Promise<File> {
    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    const hidden = () => new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'That file was not found.' });
    if (!file) throw hidden();
    if (auth.role === UserRole.ADMIN || auth.role === UserRole.SUPER_ADMIN) return file;
    if (file.sensitivity === FileSensitivity.PUBLIC_MEDIA || file.uploadedById === auth.userId) return file;

    const docs = await this.prisma.tractorDocument.findMany({ where: { fileId }, select: { tractor: { select: { id: true, customerId: true } } } });
    // A booking photo: the booking's customer, and the mechanic the booking is assigned to right now.
    const onBookings = await this.prisma.attachment.findMany({ where: { fileId, bookingId: { not: null } }, select: { booking: { select: { customerId: true, currentMechanicId: true } } } });
    if (auth.role === UserRole.CUSTOMER) {
      const customer = await this.prisma.customer.findFirst({ where: { userId: auth.userId, deletedAt: null }, select: { id: true } });
      if (customer && docs.some((d) => d.tractor.customerId === customer.id)) return file;
      if (customer && onBookings.some((a) => a.booking?.customerId === customer.id)) return file;
    }
    if (auth.role === UserRole.MECHANIC) {
      const mechanic = await this.prisma.mechanic.findFirst({ where: { userId: auth.userId, deletedAt: null }, select: { id: true } });
      if (mechanic && onBookings.some((a) => a.booking?.currentMechanicId === mechanic.id)) return file;
      if (mechanic && docs.length > 0) {
        const job = await this.prisma.booking.findFirst({ where: { currentMechanicId: mechanic.id, tractorId: { in: docs.map((d) => d.tractor.id) } }, select: { id: true } });
        if (job) return file;
      }
    }
    throw hidden();
  }

  forbidden(): ForbiddenException {
    return new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have permission to do this.' });
  }
}
