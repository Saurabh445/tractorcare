/**
 * Service reminders: when each routine job on a tractor is next due, from the engine hours on its meter and the date and
 * hours of the last time that job was done. Pure (no database, no clock of its own) so the rules are easy to test.
 *
 * The rules are deliberately plain and add nothing the source did not say:
 *  - The interval is the spreadsheet's range ("250 to 300 hours"). The job is DUE once the hours since the last service
 *    reach the lower figure, and OVERDUE once they pass the upper figure (when the range has one wider than a single number).
 *    A single figure ("600 hours") is DUE at that figure and stays DUE; no grace period is invented.
 *  - A month interval ("or 1 year") makes the job DUE from that date, whichever of hours and date comes first.
 *  - With no earlier service on record nothing can be calculated: the status is NO_HISTORY, never a guessed date.
 *  - With no hours on the meter, or no hours on the last service record, the hour interval cannot be checked: NO_HOURS
 *    (unless the date already makes it DUE).
 *  - "Due soon" is not a state: how early to warn is a business choice nobody has made (see docs/PLACEHOLDERS.md).
 */
export type ReminderStatus = 'OK' | 'DUE' | 'OVERDUE' | 'NO_HISTORY' | 'NO_HOURS';

export interface ReminderRule {
  task: string;
  label: string;
  intervalHoursMin: number | null;
  intervalHoursMax: number | null;
  intervalMonths: number | null;
  /** Where the interval comes from ("Oil & coolant chart, row 4" or "General schedule"). */
  source: string;
  /**
   * True only when every figure used was checked against the manufacturer (the record is VERIFIED and, for a model row,
   * tied to this exact model). Recommendations built on an unverified rule are labelled "from the supplied lists".
   */
  verified?: boolean;
}
export interface LastService {
  hours: number | null;
  /** YYYY-MM-DD */
  on: string;
}
export interface Reminder extends ReminderRule {
  lastServiceHours: number | null;
  lastServiceOn: string | null;
  /** Engine hours at which it falls due (last service hours + the lower interval), when both are known. */
  dueAtHours: number | null;
  /** The date it falls due by the month interval, when there is one. */
  dueOn: string | null;
  /** Hours left until due (negative once past). */
  hoursRemaining: number | null;
  status: ReminderStatus;
}

function addMonths(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const total = (y * 12 + (m - 1)) + months;
  const year = Math.floor(total / 12);
  const month = total % 12;
  // Clamp to the last day of the target month ("31 January + 1 month" is 28 or 29 February).
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export function computeReminder(rule: ReminderRule, last: LastService | null, currentHours: number | null, today: string): Reminder {
  const base: Reminder = { ...rule, lastServiceHours: last?.hours ?? null, lastServiceOn: last?.on ?? null, dueAtHours: null, dueOn: null, hoursRemaining: null, status: 'NO_HISTORY' };
  if (!last) return base;

  const min = rule.intervalHoursMin;
  const max = rule.intervalHoursMax;
  if (min !== null && last.hours !== null) {
    base.dueAtHours = last.hours + min;
    if (currentHours !== null) base.hoursRemaining = base.dueAtHours - currentHours;
  }
  if (rule.intervalMonths !== null) base.dueOn = addMonths(last.on, rule.intervalMonths);

  let byHours: ReminderStatus | null = null;
  if (min !== null && last.hours !== null && currentHours !== null) {
    const since = currentHours - last.hours;
    byHours = max !== null && max > min && since > max ? 'OVERDUE' : since >= min ? 'DUE' : 'OK';
  }
  const byDate: ReminderStatus | null = base.dueOn ? (today >= base.dueOn ? 'DUE' : 'OK') : null;

  const rank: Record<ReminderStatus, number> = { OVERDUE: 4, DUE: 3, OK: 2, NO_HOURS: 1, NO_HISTORY: 0 };
  const known = ([byHours, byDate] as (ReminderStatus | null)[]).filter((s): s is ReminderStatus => s !== null);
  if (known.length > 0) base.status = known.sort((a, b) => rank[b] - rank[a])[0]!;
  else base.status = min !== null ? 'NO_HOURS' : 'NO_HISTORY';
  return base;
}
