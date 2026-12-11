const MINUTE = 60_000;

/**
 * Turns a calendar date + a time of day into a real moment, in the business time zone (a fixed offset from UTC,
 * the `business.utc_offset_minutes` setting). India has no daylight saving, so a fixed offset is exact.
 */
export function momentAt(date: string, hour: number, minute: number, offsetMinutes: number): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new RangeError(`Not a YYYY-MM-DD date: ${date}`);
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const utc = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(utc);
  // Date.UTC silently rolls 2026-02-31 into March: reject impossible dates instead.
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new RangeError(`Not a real calendar date: ${date}`);
  }
  return new Date(utc - offsetMinutes * MINUTE);
}

/** A `time` column arrives as a Date on 1970-01-01 (UTC): read its clock time. */
export function clockOf(time: Date): { hour: number; minute: number } {
  return { hour: time.getUTCHours(), minute: time.getUTCMinutes() };
}

export function slotWindow(date: string, start: Date, end: Date, offsetMinutes: number): { start: Date; end: Date } {
  const s = clockOf(start);
  const e = clockOf(end);
  return { start: momentAt(date, s.hour, s.minute, offsetMinutes), end: momentAt(date, e.hour, e.minute, offsetMinutes) };
}

/** The business-local calendar date of a moment, as YYYY-MM-DD. */
export function localDate(at: Date, offsetMinutes: number): string {
  return new Date(at.getTime() + offsetMinutes * MINUTE).toISOString().slice(0, 10);
}

/** Indian-style financial year label ("2026-27" for 1 Apr 2026 to 31 Mar 2027), by business-local date. */
export function financialYear(at: Date, offsetMinutes: number): string {
  const local = new Date(at.getTime() + offsetMinutes * MINUTE);
  const year = local.getUTCFullYear();
  const startYear = local.getUTCMonth() >= 3 ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export const pad = (value: number, width = 6): string => String(value).padStart(width, '0');
