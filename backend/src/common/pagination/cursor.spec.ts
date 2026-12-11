import { decodeCursor, encodeCursor, olderThan, toPage } from './cursor.js';

const id = (n: number) => `0192b3c4-0000-7000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number, minute: number) => ({ id: id(n), createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)) });

describe('cursor', () => {
  it('round-trips a position', () => {
    const position = row(7, 30);
    expect(decodeCursor(encodeCursor(position))).toEqual(position);
  });

  it.each(['', 'not-base64-!!', Buffer.from('2026-01-01T00:00:00.000Z').toString('base64url'), Buffer.from('nope|nope').toString('base64url'), Buffer.from(`2026-01-01T00:00:00.000Z|${id(1)}|extra`).toString('base64url')])(
    'rejects a malformed cursor (%j) with a 400',
    (cursor) => {
      expect(() => decodeCursor(cursor)).toThrow(expect.objectContaining({ status: 400 }));
    },
  );

  it('builds an "older than" filter on (createdAt, id)', () => {
    const position = row(5, 10);
    expect(olderThan(position)).toEqual({
      OR: [{ createdAt: { lt: position.createdAt } }, { createdAt: position.createdAt, id: { lt: position.id } }],
    });
  });
});

describe('toPage', () => {
  it('returns every row and no cursor when the page is not full', () => {
    const page = toPage([row(1, 3), row(2, 2)], 5);
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
  });

  it('is not fooled by exactly `limit` rows: no extra row means no next page', () => {
    expect(toPage([row(1, 3), row(2, 2)], 2).nextCursor).toBeNull();
  });

  it('drops the look-ahead row and points the cursor at the last row KEPT', () => {
    const page = toPage([row(1, 3), row(2, 2), row(3, 1)], 2);
    expect(page.items.map((r) => r.id)).toEqual([id(1), id(2)]);
    expect(decodeCursor(page.nextCursor!)).toEqual(row(2, 2));
  });
});
