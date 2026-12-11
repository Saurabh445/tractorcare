import { financialYear, localDate, momentAt, slotWindow } from './business-time.js';

const IST = 330;

describe('business time', () => {
  it('turns a local date and time into the right UTC moment', () => {
    expect(momentAt('2026-12-10', 8, 0, IST).toISOString()).toBe('2026-12-10T02:30:00.000Z');
    expect(momentAt('2026-12-10', 0, 15, IST).toISOString()).toBe('2026-12-09T18:45:00.000Z'); // previous UTC day
    expect(momentAt('2026-12-10', 8, 0, 0).toISOString()).toBe('2026-12-10T08:00:00.000Z');
  });

  it('rejects impossible dates instead of rolling them over', () => {
    expect(() => momentAt('2026-02-31', 8, 0, IST)).toThrow(RangeError);
    expect(() => momentAt('2026-13-01', 8, 0, IST)).toThrow(RangeError);
    expect(() => momentAt('10/12/2026', 8, 0, IST)).toThrow(RangeError);
  });

  it('reads a slot from Postgres time columns', () => {
    const w = slotWindow('2026-12-10', new Date('1970-01-01T08:00:00Z'), new Date('1970-01-01T11:00:00Z'), IST);
    expect(w.start.toISOString()).toBe('2026-12-10T02:30:00.000Z');
    expect(w.end.toISOString()).toBe('2026-12-10T05:30:00.000Z');
  });

  it('gives the business-local date of a moment', () => {
    expect(localDate(new Date('2026-12-09T20:00:00Z'), IST)).toBe('2026-12-10');
    expect(localDate(new Date('2026-12-09T20:00:00Z'), 0)).toBe('2026-12-09');
  });

  it('labels the financial year by local date, switching on 1 April', () => {
    expect(financialYear(new Date('2026-12-08T00:00:00Z'), IST)).toBe('2026-27');
    expect(financialYear(new Date('2027-03-31T18:30:00Z'), IST)).toBe('2027-28'); // 00:00 on 1 April local
    expect(financialYear(new Date('2027-03-31T18:29:00Z'), IST)).toBe('2026-27'); // 23:59 on 31 March local
    expect(financialYear(new Date('2099-04-01T00:00:00Z'), 0)).toBe('2099-00');
  });
});
