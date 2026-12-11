/**
 * Decides what an uploaded file really is from its first bytes, never from the name or the Content-Type the client
 * claims. Only three picture formats are accepted, so an uploaded script, page or archive is refused.
 */
export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export function sniffImage(bytes: Buffer): ImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

export const EXTENSION: Record<ImageMime, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Largest picture accepted, in bytes. Phone photos are compressed by the apps before upload. */
export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
