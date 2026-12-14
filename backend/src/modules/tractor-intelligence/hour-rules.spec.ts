import { describe, expect, it } from 'vitest';
import { checkNewReading, correctionOutOfBounds, parseBoundaries, plausibilityFlag, rangeIndex, rangeLabels, ratePerDay } from './hour-rules.js';

const at = (iso: string) => new Date(iso);
const now = at('2026-12-13T12:00:00Z');

describe('hour readings: a new reading', () => {
  it('accepts the first reading of a tractor without any check', () => {
    expect(checkNewReading({ hours: 1234.5, previous: null, now, warnHoursPerDay: 16, confirmed: false, needsConfirmation: true })).toEqual({ ok: true, flag: null });
  });

  it('refuses a reading lower than the last one and points to the correction', () => {
    const r = checkNewReading({ hours: 999, previous: { hours: 1000, at: at('2026-12-01T00:00:00Z') }, now, warnHoursPerDay: 16, confirmed: true, needsConfirmation: true });
    expect(r).toMatchObject({ ok: false, code: 'ENGINE_HOURS_LOWER' });
    expect(r.ok ? '' : r.message).toMatch(/correct/i);
  });

  it('accepts the same figure again (the tractor was not used)', () => {
    expect(checkNewReading({ hours: 1000, previous: { hours: 1000, at: at('2026-12-01T00:00:00Z') }, now, warnHoursPerDay: 16, confirmed: false, needsConfirmation: true })).toEqual({ ok: true, flag: null });
  });

  it('accepts an ordinary rise without asking', () => {
    // 12 days, 60 hours: 5 h a day.
    expect(checkNewReading({ hours: 1060, previous: { hours: 1000, at: at('2026-12-01T12:00:00Z') }, now, warnHoursPerDay: 16, confirmed: false, needsConfirmation: true })).toEqual({ ok: true, flag: null });
  });

  it('asks a customer to confirm a rise larger than the clock time since the last reading, then flags it', () => {
    const previous = { hours: 1000, at: at('2026-12-13T10:00:00Z') }; // 2 hours ago
    const asked = checkNewReading({ hours: 1010, previous, now, warnHoursPerDay: 16, confirmed: false, needsConfirmation: true });
    expect(asked).toMatchObject({ ok: false, code: 'HOURS_CONFIRM_REQUIRED' });
    expect(asked.ok ? '' : 'warning' in asked ? asked.warning : '').toMatch(/cannot run/);
    const confirmed = checkNewReading({ hours: 1010, previous, now, warnHoursPerDay: 16, confirmed: true, needsConfirmation: true });
    expect(confirmed.ok && confirmed.flag).toMatch(/10 h in 2 h/);
  });

  it('flags a rise above the review threshold per day', () => {
    // 10 days, 200 hours: 20 h a day, above 16.
    expect(plausibilityFlag(1200, { hours: 1000, at: at('2026-12-03T12:00:00Z') }, now, 16)).toMatch(/about 20 h a day/);
    expect(plausibilityFlag(1150, { hours: 1000, at: at('2026-12-03T12:00:00Z') }, now, 16)).toBeNull();
  });

  it('never asks a mechanic to confirm, but still flags', () => {
    const r = checkNewReading({ hours: 1500, previous: { hours: 1000, at: at('2026-12-13T11:00:00Z') }, now, warnHoursPerDay: 16, confirmed: false, needsConfirmation: false });
    expect(r.ok).toBe(true);
    expect(r.ok && r.flag).toBeTruthy();
  });

  it('cannot judge a rise from a figure with no date', () => {
    expect(plausibilityFlag(9000, { hours: 10, at: null }, now, 16)).toBeNull();
  });
});

describe('hour readings: corrections', () => {
  it('keeps the corrected figure between its neighbours', () => {
    expect(correctionOutOfBounds(500, 400, 600)).toBeNull();
    expect(correctionOutOfBounds(400, 400, 600)).toBeNull();
    expect(correctionOutOfBounds(399, 400, 600)).toMatch(/lower than the reading before/);
    expect(correctionOutOfBounds(601, 400, 600)).toMatch(/higher than the reading after/);
    expect(correctionOutOfBounds(5, null, null)).toBeNull();
  });
});

describe('hour readings: ranges and rates', () => {
  it('parses range boundaries strictly', () => {
    expect(parseBoundaries('500, 1000,2000')).toEqual([500, 1000, 2000]);
    expect(parseBoundaries('500,500')).toBeNull();
    expect(parseBoundaries('1000,500')).toBeNull();
    expect(parseBoundaries('0,500')).toBeNull();
    expect(parseBoundaries('5.5')).toBeNull();
    expect(parseBoundaries('')).toBeNull();
    expect(parseBoundaries('abc')).toBeNull();
  });

  it('labels and places values in ranges (lower bound inclusive)', () => {
    const bounds = [500, 1000];
    expect(rangeLabels(bounds).map((r) => r.label)).toEqual(['0–500', '500–1,000', '1,000+']);
    expect(rangeIndex(bounds, 0)).toBe(0);
    expect(rangeIndex(bounds, 499.9)).toBe(0);
    expect(rangeIndex(bounds, 500)).toBe(1);
    expect(rangeIndex(bounds, 1000)).toBe(2);
    expect(rangeIndex(bounds, 99999)).toBe(2);
  });

  it('works out hours a day only over a gap of at least a day', () => {
    expect(ratePerDay(1000, at('2026-12-01T12:00:00Z'), 1060, now)).toBeCloseTo(5);
    expect(ratePerDay(1000, at('2026-12-13T00:00:00Z'), 1005, now)).toBeNull();
  });
});
