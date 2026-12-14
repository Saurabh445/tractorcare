/**
 * The rules for an engine-hour (hour-meter) reading. Pure: no database, no clock of its own, so they are easy to test.
 *
 *  - The meter only counts up. A reading lower than the last counted one is refused: it is almost always a typing mistake,
 *    and the fix is a CORRECTION of the wrong reading (which keeps both), never a silent overwrite.
 *  - A rise larger than the clock time since the last reading is impossible (an engine runs at most one hour per hour). It
 *    usually means this reading or the last one is wrong, but it can also mean the last one was a rough guess, so it is not
 *    refused: the person must confirm it, and it is FLAGGED for an admin to look at.
 *  - A rise above the "unusual" daily rate (an admin setting) is flagged the same way. The rate is a review threshold,
 *    not a claim about how tractors are used.
 *  - With no earlier reading, or an earlier figure with no date (entered before dates were kept), nothing can be compared.
 */
export interface PreviousReading {
  hours: number;
  /** When the meter showed it. Null for a figure whose date was never recorded. */
  at: Date | null;
}

export interface UsageSettings {
  /** Upper bounds of the engine-hour ranges, ascending ("0–500, 500–1,000 … 5,000+"). */
  hourRanges: number[];
  /** Upper bounds of the horsepower groups, ascending. */
  hpRanges: number[];
  /** A reading older than this many days is "stale": shown, but not treated as current. */
  staleAfterDays: number;
  /** A rise of more than this many hours per day since the last reading asks for confirmation and is flagged. */
  warnHoursPerDay: number;
}

/**
 * Used while an admin has not set the matching `usage.*` setting. The hour ranges are the ones in the owner's brief; the
 * others are stand-ins listed in docs/PLACEHOLDERS.md, to be confirmed by the owner.
 */
export const USAGE_DEFAULTS: UsageSettings = {
  hourRanges: [500, 1000, 2000, 3000, 5000],
  hpRanges: [30, 40, 50],
  staleAfterDays: 90,
  warnHoursPerDay: 16,
};

export const MAX_HOURS = 200000;

export type ReadingCheck =
  | { ok: true; flag: string | null }
  | { ok: false; code: 'ENGINE_HOURS_LOWER'; message: string }
  | { ok: false; code: 'HOURS_CONFIRM_REQUIRED'; message: string; warning: string };

const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-IN', { maximumFractionDigits: 1 });

/** Hours of clock time between two moments (never negative). */
export const clockHours = (from: Date, to: Date): number => Math.max(0, (to.getTime() - from.getTime()) / 3_600_000);

/** Why a rise looks implausible, or null when it does not. */
export function plausibilityFlag(hours: number, previous: PreviousReading | null, now: Date, warnHoursPerDay: number): string | null {
  if (!previous || previous.at === null) return null;
  const rise = hours - previous.hours;
  if (rise <= 0) return null;
  const elapsed = clockHours(previous.at, now);
  if (rise > elapsed) {
    return `A rise of ${fmt(rise)} h in ${fmt(elapsed)} h of clock time since the last reading, which an engine cannot run.`;
  }
  const days = elapsed / 24;
  if (days > 0 && rise / days > warnHoursPerDay) {
    return `A rise of ${fmt(rise)} h in ${fmt(days)} days (about ${fmt(rise / days)} h a day), above the review threshold of ${warnHoursPerDay} h a day.`;
  }
  return null;
}

/**
 * Checks a new reading against the last counted one. [confirmed] is the person saying "yes, the meter really shows this"
 * after being warned. A mechanic reads the meter in person, so their reading never needs the extra confirmation, but it
 * is still flagged.
 */
export function checkNewReading(input: { hours: number; previous: PreviousReading | null; now: Date; warnHoursPerDay: number; confirmed: boolean; needsConfirmation: boolean }): ReadingCheck {
  const { hours, previous } = input;
  if (previous && hours < previous.hours) {
    return {
      ok: false,
      code: 'ENGINE_HOURS_LOWER',
      message: `The meter cannot read less than the last recorded ${fmt(previous.hours)} hours. If that reading was wrong, correct it instead.`,
    };
  }
  const flag = plausibilityFlag(hours, previous, input.now, input.warnHoursPerDay);
  if (flag && input.needsConfirmation && !input.confirmed) {
    return { ok: false, code: 'HOURS_CONFIRM_REQUIRED', message: 'This is a much bigger rise than usual. Check the meter and confirm the reading.', warning: flag };
  }
  return { ok: true, flag };
}

/**
 * Where a corrected figure may lie: not below the counted reading before the wrong one, not above the one after it.
 * Returns a reason, or null when it fits.
 */
export function correctionOutOfBounds(hours: number, before: number | null, after: number | null): string | null {
  if (before !== null && hours < before) return `It cannot be lower than the reading before it (${fmt(before)} hours).`;
  if (after !== null && hours > after) return `It cannot be higher than the reading after it (${fmt(after)} hours).`;
  return null;
}

/** "500,1000,2000" -> [500, 1000, 2000]; null unless the numbers are whole, positive and strictly rising. */
export function parseBoundaries(text: string, max = MAX_HOURS): number[] | null {
  const parts = text.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  if (parts.length === 0 || parts.length > 20) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n <= 0 || n > max || (out.length > 0 && n <= out[out.length - 1]!)) return null;
    out.push(n);
  }
  return out;
}

/** Labels for the ranges a list of boundaries makes: [500, 1000] -> "0–500", "500–1,000", "1,000+". */
export function rangeLabels(bounds: number[], unit = ''): { label: string; min: number; max: number | null }[] {
  const n = (v: number) => v.toLocaleString('en-IN');
  const out: { label: string; min: number; max: number | null }[] = [];
  let lo = 0;
  for (const b of bounds) {
    out.push({ label: `${n(lo)}–${n(b)}${unit}`, min: lo, max: b });
    lo = b;
  }
  out.push({ label: `${n(lo)}+${unit}`, min: lo, max: null });
  return out;
}

/** Which range (index into rangeLabels) a value falls in: lower bound inclusive, upper bound exclusive. */
export function rangeIndex(bounds: number[], value: number): number {
  let i = 0;
  while (i < bounds.length && value >= bounds[i]!) i++;
  return i;
}

/** Average hours a day between two readings, when the gap is long enough to mean anything (at least [minDays]). */
export function ratePerDay(fromHours: number, fromAt: Date, toHours: number, toAt: Date, minDays = 1): number | null {
  const days = clockHours(fromAt, toAt) / 24;
  if (days < minDays) return null;
  return (toHours - fromHours) / days;
}
