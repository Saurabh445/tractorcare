import { AttachmentPurpose as P, BookingStatus as S } from '../../generated/prisma/client.js';

/**
 * Which pictures may be added to a booking, and when. One place, so the server, the apps and the tests agree.
 *
 * The customer's pictures of the problem (REQUEST) can be added until the booking is over. The mechanic's pictures
 * follow the job: BEFORE the work, INSPECTION findings, PROGRESS while working, AFTER the finished work. The server
 * tells each app which purposes are open right now, so the apps never guess.
 */
export type MechanicPhotoPurpose = typeof P.BEFORE | typeof P.INSPECTION | typeof P.PROGRESS | typeof P.AFTER;

export const MECHANIC_PHOTO_PURPOSES: readonly MechanicPhotoPurpose[] = [P.BEFORE, P.INSPECTION, P.PROGRESS, P.AFTER];

const WINDOW: Readonly<Record<MechanicPhotoPurpose, readonly S[]>> = {
  [P.BEFORE]: [S.ARRIVED, S.INSPECTING, S.AWAITING_APPROVAL, S.IN_PROGRESS],
  [P.INSPECTION]: [S.INSPECTING, S.AWAITING_APPROVAL],
  [P.PROGRESS]: [S.IN_PROGRESS, S.AWAITING_APPROVAL],
  [P.AFTER]: [S.IN_PROGRESS, S.COMPLETION_PENDING],
};

/** The picture purposes the assigned mechanic may add while the booking is in `status`. */
export const mechanicPhotoPurposes = (status: S): MechanicPhotoPurpose[] => MECHANIC_PHOTO_PURPOSES.filter((p) => WINDOW[p].includes(status));

/** The customer may keep adding pictures of the problem until the booking is over. */
export const customerCanAddPhotos = (status: S): boolean => status !== S.COMPLETED && status !== S.CANCELLED;

/**
 * Technical guard rails (storage and screen space), not business policy: at most this many pictures per booking and
 * purpose. Each is 6 MB at most (see files/image-sniff.ts).
 */
export const MAX_PHOTOS_PER_PURPOSE: Readonly<Record<P, number>> = {
  [P.REQUEST]: 6,
  [P.INSPECTION]: 10,
  [P.PROGRESS]: 10,
  [P.BEFORE]: 6,
  [P.AFTER]: 6,
};

export const MAX_CAPTION_LENGTH = 140;

/** A caption is optional short text; anything longer than the limit is refused rather than cut. Returns null for blank. */
export function cleanCaption(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new TypeError('caption must be text');
  const text = raw.trim();
  if (text.length === 0) return null;
  if (text.length > MAX_CAPTION_LENGTH) throw new RangeError(`caption is longer than ${MAX_CAPTION_LENGTH} characters`);
  return text;
}
