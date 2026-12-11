import { localDate } from './business-time.js';

/** The calendar year it is right now in the business time zone. */
export const businessYear = (now: Date, offsetMinutes: number): number => Number(localDate(now, offsetMinutes).slice(0, 4));

/**
 * A tractor's age in whole calendar years, worked out from the purchase year so it is never stored and never stale:
 * bought this year is 0, last year is 1. A purchase year in the future (which validation refuses) counts as 0 rather
 * than a negative age. `null` when the customer has not said when they bought it.
 */
export function tractorAgeYears(purchaseYear: number | null | undefined, currentYear: number): number | null {
  if (purchaseYear === null || purchaseYear === undefined) return null;
  return Math.max(0, currentYear - purchaseYear);
}
