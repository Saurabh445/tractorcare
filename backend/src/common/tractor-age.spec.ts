import { businessYear, tractorAgeYears } from './tractor-age.js';

describe('tractor age', () => {
  it('counts whole calendar years from the purchase year', () => {
    expect(tractorAgeYears(2026, 2026)).toBe(0);
    expect(tractorAgeYears(2025, 2026)).toBe(1);
    expect(tractorAgeYears(2016, 2026)).toBe(10);
  });

  it('is unknown without a purchase year and never negative', () => {
    expect(tractorAgeYears(null, 2026)).toBeNull();
    expect(tractorAgeYears(undefined, 2026)).toBeNull();
    expect(tractorAgeYears(2030, 2026)).toBe(0);
  });

  it('takes the year in the business time zone, not UTC', () => {
    // 2026-12-31 19:00 UTC is already 2027-01-01 00:30 in India (UTC+5:30).
    const lateNewYearsEve = new Date('2026-12-31T19:00:00Z');
    expect(businessYear(lateNewYearsEve, 330)).toBe(2027);
    expect(businessYear(lateNewYearsEve, 0)).toBe(2026);
  });
});
