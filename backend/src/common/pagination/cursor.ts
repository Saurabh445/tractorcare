import { BadRequestException } from '@nestjs/common';

/**
 * Keyset pagination for lists ordered newest-first by (createdAt, id). The cursor is opaque to clients: they pass
 * back `nextCursor` exactly as received. Keyset (not OFFSET) keeps pages stable while new rows arrive.
 */
export interface CursorPosition {
  createdAt: Date;
  id: string;
}

export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(`${position.createdAt.toISOString()}|${position.id}`, 'utf8').toString('base64url');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeCursor(cursor: string): CursorPosition {
  const bad = () => new BadRequestException({ code: 'INVALID_CURSOR', message: 'The page cursor is not valid.' });
  const [iso, id, ...rest] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (rest.length > 0 || !iso || !id || !UUID.test(id)) throw bad();
  const createdAt = new Date(iso);
  if (Number.isNaN(createdAt.getTime())) throw bad();
  return { createdAt, id };
}

/** Prisma `where` fragment selecting rows strictly older than the cursor in (createdAt desc, id desc) order. */
export function olderThan(position: CursorPosition) {
  return {
    OR: [{ createdAt: { lt: position.createdAt } }, { createdAt: position.createdAt, id: { lt: position.id } }],
  };
}

export interface Page<T> {
  items: T[];
  /** Pass as `cursor` to fetch the next page; null when this was the last one. */
  nextCursor: string | null;
}

/** Turns "limit + 1 rows" into a page: the extra row only signals that more exist. */
export function toPage<T extends CursorPosition>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last) : null };
}
