import { describe, expect, it } from 'vitest';
import { computeReminder, type ReminderRule } from './reminders.js';

const engineOil: ReminderRule = { task: 'ENGINE_OIL_CHANGE', label: 'Engine oil', intervalHoursMin: 250, intervalHoursMax: 300, intervalMonths: null, source: 'test' };
const coolant: ReminderRule = { task: 'COOLANT', label: 'Coolant', intervalHoursMin: 1000, intervalHoursMax: 1000, intervalMonths: 12, source: 'test' };

describe('service reminders', () => {
  it('calculates nothing without an earlier service, and says so', () => {
    expect(computeReminder(engineOil, null, 1200, '2026-12-09')).toMatchObject({ status: 'NO_HISTORY', dueAtHours: null, dueOn: null });
  });

  it('is OK before the lower figure, DUE from it, OVERDUE past the upper figure', () => {
    const last = { hours: 1000, on: '2026-06-01' };
    expect(computeReminder(engineOil, last, 1200, '2026-12-09')).toMatchObject({ status: 'OK', dueAtHours: 1250, hoursRemaining: 50 });
    expect(computeReminder(engineOil, last, 1250, '2026-12-09').status).toBe('DUE');
    expect(computeReminder(engineOil, last, 1300, '2026-12-09').status).toBe('DUE');
    expect(computeReminder(engineOil, last, 1301, '2026-12-09')).toMatchObject({ status: 'OVERDUE', hoursRemaining: -51 });
  });

  it('keeps a single figure DUE rather than inventing a grace period', () => {
    const rule = { ...engineOil, intervalHoursMin: 600, intervalHoursMax: 600 };
    expect(computeReminder(rule, { hours: 0, on: '2026-01-01' }, 5000, '2026-12-09').status).toBe('DUE');
  });

  it('uses the month interval too, and the worse of hours and date wins', () => {
    const last = { hours: 100, on: '2025-12-09' };
    expect(computeReminder(coolant, last, 300, '2026-12-08')).toMatchObject({ status: 'OK', dueOn: '2026-12-09' });
    expect(computeReminder(coolant, last, 300, '2026-12-09').status).toBe('DUE');
    expect(computeReminder(coolant, last, 1200, '2026-01-01').status).toBe('DUE');
  });

  it('clamps month-end dates', () => {
    expect(computeReminder({ ...coolant, intervalMonths: 1 }, { hours: null, on: '2026-01-31' }, null, '2026-02-01').dueOn).toBe('2026-02-28');
  });

  it('cannot check hours without a meter reading, but still checks the date', () => {
    expect(computeReminder(engineOil, { hours: 1000, on: '2026-06-01' }, null, '2026-12-09').status).toBe('NO_HOURS');
    expect(computeReminder(coolant, { hours: 1000, on: '2025-06-01' }, null, '2026-12-09').status).toBe('DUE');
  });

  it('cannot check hours when the last service has none recorded', () => {
    expect(computeReminder(engineOil, { hours: null, on: '2026-06-01' }, 1200, '2026-12-09').status).toBe('NO_HOURS');
  });
});
