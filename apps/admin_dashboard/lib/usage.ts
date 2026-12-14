/** Types and helpers for the Tractor Usage Analytics workspace (`/usage`). Shapes follow `admin/usage-analytics/*`. */

export interface UsageSettings {
  hourRanges: number[];
  hourRangeLabels: string[];
  hpRanges: number[];
  hpRangeLabels: string[];
  staleAfterDays: number;
  warnHoursPerDay: number;
  isDefault: Record<'hourRanges' | 'hpRanges' | 'staleAfterDays' | 'warnHoursPerDay', boolean>;
}

export interface UsageOptions {
  brands: { key: string; label: string; tractors: number }[];
  models: { key: string; label: string; brandKey: string; tractors: number }[];
  variants: { key: string; label: string; modelKey: string; tractors: number }[];
  states: string[];
  districts: { state: string; district: string; tractors: number }[];
  years: { made_min: number | null; made_max: number | null; bought_min: number | null; bought_max: number | null; hp_min: number | null; hp_max: number | null } | null;
  settings: UsageSettings;
  latestReadingAt: string | null;
}

export interface Stats {
  key: string;
  label: string;
  tractors: number;
  withHours: number;
  min: number | null;
  q1: number | null;
  median: number | null;
  q3: number | null;
  max: number | null;
  mean: number | null;
  total: number;
}

export interface UsagePoint {
  id: string;
  brandKey: string;
  brand: string;
  model: string;
  variant: string | null;
  hp: number | null;
  hours: number;
  hoursAt: string | null;
  stale: boolean;
  flagged: boolean;
  readings: number;
  verified: boolean;
  /** Only for admins who may see customers. */
  owner?: string;
  registration?: string | null;
  place?: string | null;
}

export type PeriodBasis = 'registered' | 'reading' | 'updated' | 'not_updated';

export interface PeriodSummary {
  from: string;
  to: string;
  utcOffsetMinutes: number;
  generatedAt: string;
  existing: number;
  registered: number;
  withReading: number;
  updated: number;
  notUpdated: number;
  readings: number;
}

export interface UsageOverview {
  period: { from: string; to: string; basis: PeriodBasis } | null;
  generatedAt: string;
  latestReadingAt: string | null;
  settings: UsageSettings;
  kpis: { tractors: number; brands: number; withHours: number; noHours: number; totalHours: number; current: number; stale: number; undated: number; flagged: number; updated7d: number; updated30d: number };
  points: UsagePoint[];
  pointsTruncated: boolean;
  brands: Stats[];
  models: (Stats & { brandKey: string })[];
  hp: Stats[];
  ranges: { label: string; min: number; max: number | null; total: number; byBrand: Record<string, number> }[];
  brandOrder: string[];
  geography: { state: string; tractors: number; districts: Stats[] }[];
  freshness: { bucket: string; tractors: number }[];
}

export interface MaintenanceItem {
  tractorId: string;
  brand: string;
  model: string;
  hours: number;
  task: string;
  label: string;
  status: string;
  dueAtHours: number | null;
  hoursRemaining: number | null;
  dueOn: string | null;
  verified: boolean;
}

export interface UsageService {
  generatedAt: string;
  settings: UsageSettings;
  serviceByRange: { label: string; records: Record<string, number>; tractors: number; serviced: number; completedJobs: number; serviceRecords: number }[];
  tasks: string[];
  serviceRecordsWithoutHours: number;
  jobsVsHours: { id: string; brandKey: string; brand: string; model: string; hours: number; completedJobs: number; serviceRecords: number }[];
  parts: { part: string; partNumber: string | null; replaced: number; requested: number; byRange: Record<string, { replaced: number; requested: number }> }[];
  partsRangeLabels: string[];
  maintenance: {
    computedAt: string;
    tractorsChecked: number;
    tractorsEligible: number;
    tractorsWithDue: number;
    dueTractorIds: string[];
    byTask: { task: string; label: string; ok: number; due: number; overdue: number; noHistory: number; noHours: number; unverifiedRules: number }[];
    due: MaintenanceItem[];
    upcoming: MaintenanceItem[];
  };
}

export interface TrendSummary {
  readings: number;
  tractors: number;
  customer: number;
  mechanic: number;
  admin: number;
  increase: number;
  intervals: number;
}

export interface UsageTrends {
  generatedAt: string;
  latestReadingAt: string | null;
  from: string;
  to: string;
  granularity: 'day' | 'week' | 'month';
  periods: { period: string; readings: number; tractors: number; customer: number; mechanic: number; admin: number; recordedIncrease: number }[];
  byBrand: { period: string; brandKey: string; readings: number; recordedIncrease: number }[];
  current: TrendSummary | null;
  comparison: TrendSummary | null;
  compareFrom: string | null;
  compareTo: string | null;
  estimates: {
    minIntervalDays: number;
    intervals: number;
    byBrand: { key: string; label: string; intervals: number; tractors: number; medianHoursPerDay: number | null }[];
    byModel: { key: string; label: string; intervals: number; tractors: number; medianHoursPerDay: number | null }[];
  };
  increasing: { tractorId: string; brand: string; model: string; hours: number | null; previousHoursPerDay: number | null; latestHoursPerDay: number | null; latestAt: string }[];
  notUpdated: { total: number; staleAfterDays: number; items: { tractorId: string; brand: string; model: string; hours: number | null; hoursAt: string | null; registeredAt: string }[] };
}

export interface UsageTractorRow {
  id: string;
  brandKey: string;
  brand: string;
  model: string;
  variant: string | null;
  hp: number | null;
  hours: number | null;
  hoursAt: string | null;
  stale: boolean;
  flagged: boolean;
  verified: boolean;
  readings: number;
  manufacturingYear: number | null;
  purchaseYear: number | null;
  registrationNumber: string | null;
  registeredAt: string;
  customer: { id: string; name: string; phone: string | null; status: string };
  district: string | null;
  state: string | null;
  completedJobs: number;
  serviceRecords: number;
  lastServiceAt: string | null;
}

export interface TractorIds {
  total: number;
  customers: number;
  max: number;
  tooMany: boolean;
  items: { id: string; name: string; registration: string | null; customerId: string; customer: string }[];
}

export interface ReadingRow {
  id: string;
  hours: number;
  previousHours: number | null;
  deltaHours: number | null;
  source: 'CUSTOMER' | 'MECHANIC' | 'ADMIN';
  origin: 'REGISTRATION' | 'UPDATE' | 'SERVICE' | 'CORRECTION';
  status: 'ACTIVE' | 'CORRECTED' | 'VOIDED';
  verification: 'UNVERIFIED' | 'VERIFIED';
  flagReason: string | null;
  reviewed: boolean;
  correctsReadingId: string | null;
  correctionReason: string | null;
  reviewNote: string | null;
  bookingId: string | null;
  bookingNo: string | null;
  /** A photo of the meter the owner added with the reading (a backend path under /files), or null. */
  photoUrl?: string | null;
  at: string;
  recordedAt: string;
  recordedBy: string | null;
  recordedByRole: string | null;
  reviewedBy: string | null;
}

export interface Reminder {
  task: string;
  label: string;
  intervalHoursMin: number | null;
  intervalHoursMax: number | null;
  intervalMonths: number | null;
  source: string;
  verified?: boolean;
  lastServiceHours: number | null;
  lastServiceOn: string | null;
  dueAtHours: number | null;
  dueOn: string | null;
  hoursRemaining: number | null;
  status: string;
}

export interface UsageTractorProfile {
  generatedAt: string;
  settings: UsageSettings;
  tractor: UsageTractorRow & { village: string | null; locationLabel: string | null; lat: number | null; lng: number | null; initialHours: number | null; initialHoursAt: string | null; driveType: string | null };
  readings: ReadingRow[];
  intervals: { from: string; to: string; days: number | null; fromHours: number; toHours: number; difference: number | null; hoursPerDay: number | null }[];
  maintenance: { reminders: Reminder[]; inspectionConfigured: boolean };
  services: { id: string; task: string | null; description: string; partNumber: string | null; performedOn: string; engineHours: number | null; bookingId: string | null }[];
  notices: string[];
  matched: boolean;
  bookings: { id: string; bookingNo: string; status: string; requestKind: string; createdAt: string; scheduledStart: string | null; completedAt: string | null; hoursAtService: number | null }[];
  parts: { id: string; name: string; partNumber: string | null; quantity: number; status: string; addedAt: string; installedAt: string | null; hoursAtService: number | null; bookingId: string; bookingNo: string }[];
}

// ---------------------------------------------------------------------------------------------------------- filters

export interface UsageFilters {
  brand: string[];
  model: string[];
  variant: string[];
  hpMin?: string;
  hpMax?: string;
  madeFrom?: string;
  madeTo?: string;
  boughtFrom?: string;
  boughtTo?: string;
  hoursMin?: string;
  hoursMax?: string;
  state?: string;
  district?: string;
  registeredFrom?: string;
  registeredTo?: string;
  readingFrom?: string;
  readingTo?: string;
  service?: '' | 'serviced' | 'never';
  customer?: '' | 'active' | 'suspended';
  reading?: '' | 'with' | 'none' | 'current' | 'stale' | 'flagged' | 'verified';
  /** The reporting period (YYYY-MM-DD, India time) and which tractors it selects. */
  periodFrom?: string;
  periodTo?: string;
  periodBasis?: PeriodBasis;
  /** Which preset made the period ("7d", "custom"...), for the buttons only; not sent to the server. */
  periodPreset?: string;
}

export const EMPTY_FILTERS: UsageFilters = { brand: [], model: [], variant: [] };

const SCALARS = ['hpMin', 'hpMax', 'madeFrom', 'madeTo', 'boughtFrom', 'boughtTo', 'hoursMin', 'hoursMax', 'state', 'district', 'registeredFrom', 'registeredTo', 'readingFrom', 'readingTo', 'service', 'customer', 'reading', 'periodFrom', 'periodTo', 'periodBasis', 'periodPreset'] as const;
/** Filters the server does not know (kept in the address only). */
const CLIENT_ONLY = new Set<string>(['periodPreset']);

/** The filters as query parameters (empty ones left out), the same for every view. */
export function filterParams(f: UsageFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.brand.length) p.set('brand', f.brand.join(','));
  if (f.model.length) p.set('model', f.model.join(','));
  if (f.variant.length) p.set('variant', f.variant.join(','));
  for (const k of SCALARS) {
    const v = f[k];
    if (v !== undefined && v !== '') p.set(k, String(v));
  }
  return p;
}

/** The filters as the server takes them (client-only keys dropped). */
export function serverParams(f: UsageFilters): string {
  const p = filterParams(f);
  for (const k of CLIENT_ONLY) p.delete(k);
  return p.toString();
}

/** The filters without the period: the period summary counts every basis for the same dates. */
export function withoutPeriod(f: UsageFilters): UsageFilters {
  const rest = { ...f };
  delete rest.periodFrom;
  delete rest.periodTo;
  delete rest.periodBasis;
  delete rest.periodPreset;
  return rest;
}

export function parseFilters(search: string): UsageFilters {
  const p = new URLSearchParams(search);
  const list = (k: string) => (p.get(k) ?? '').split(',').filter(Boolean);
  const f: UsageFilters = { brand: list('brand'), model: list('model'), variant: list('variant') };
  for (const k of SCALARS) {
    const v = p.get(k);
    if (v) (f as unknown as Record<string, string>)[k] = v;
  }
  return f;
}

/** Filters set in the filter panel (the period has its own bar and its own reset). */
export const activeFilterCount = (f: UsageFilters) => (f.brand.length ? 1 : 0) + (f.model.length ? 1 : 0) + (f.variant.length ? 1 : 0) + SCALARS.filter((k) => !k.startsWith('period') && f[k] !== undefined && f[k] !== '').length;

// ---------------------------------------------------------------------------------------------------------- periods

export const PERIOD_PRESETS: { key: string; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: '3m', label: 'Last 3 months' },
  { key: '6m', label: 'Last 6 months' },
  { key: '12m', label: 'Last 12 months' },
];

const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const shiftMonths = (day: string, months: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return target.toISOString().slice(0, 10);
};

/** A preset as first and last day, both inclusive, in India time; "last 7 days" means today and the six days before it. */
export function presetRange(key: string, today: string): { from: string; to: string } {
  switch (key) {
    case 'today': return { from: today, to: today };
    case '7d': return { from: shiftDay(today, -6), to: today };
    case '30d': return { from: shiftDay(today, -29), to: today };
    case '3m': return { from: shiftDay(shiftMonths(today, -3), 1), to: today };
    case '6m': return { from: shiftDay(shiftMonths(today, -6), 1), to: today };
    default: return { from: shiftDay(shiftMonths(today, -12), 1), to: today };
  }
}

export const BASIS_TEXT: Record<PeriodBasis, { label: string; hint: string; hours: string }> = {
  registered: { label: 'Registered in the period', hint: 'Tractors added to TractorMitra during these dates', hours: 'Hours shown: each tractor\'s current reading' },
  reading: { label: 'With a reading in the period', hint: 'At least one counted hour-meter reading dated in the period, including the figure given when a tractor was added', hours: 'Hours shown: the latest reading inside the period' },
  updated: { label: 'Updated in the period', hint: 'Received a new reading in the period (not just the figure given when it was added)', hours: 'Hours shown: the latest update inside the period' },
  not_updated: { label: 'Not updated in the period', hint: 'Existed by the end of the period but received no new reading during it', hours: 'Hours shown: the last dated reading before the period ended' },
};

// ---------------------------------------------------------------------------------------------------------- colours

/**
 * Categorical brand colours: the validated 8-hue order (dataviz reference palette, light mode, checked against the white
 * card surface: CVD and normal-vision separation pass; four hues sit below 3:1 contrast, so every chart has a table view).
 * Each brand keeps its colour whatever the filters show, because the order comes from ALL registered tractors (most first),
 * not from the filtered result. A ninth brand and beyond share the neutral "other" grey.
 */
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const OTHER_GREY = '#8c918d';

export function brandColours(allBrands: { key: string }[]): (key: string) => string {
  const index = new Map(allBrands.map((b, i) => [b.key, i]));
  return (key) => {
    const i = index.get(key);
    return i !== undefined && i < SERIES.length ? SERIES[i]! : OTHER_GREY;
  };
}

// ---------------------------------------------------------------------------------------------------------- formats

export const hoursText = (h: number | null | undefined) => (h === null || h === undefined ? '—' : `${h.toLocaleString('en-IN', { maximumFractionDigits: 1 })} h`);
export const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('en-IN', { maximumFractionDigits: 1 }));

export const FRESHNESS_LABEL: Record<string, string> = {
  d7: 'Within 7 days',
  d30: '8–30 days',
  d90: '31–90 days',
  d180: '91–180 days',
  d365: '181–365 days',
  older: 'Over a year',
  undated: 'Date not known',
  none: 'Never given',
};

export const ORIGIN_LABEL: Record<string, string> = { REGISTRATION: 'When added', UPDATE: 'Update', SERVICE: 'At a service', CORRECTION: 'Correction' };
export const SOURCE_LABEL: Record<string, string> = { CUSTOMER: 'Customer', MECHANIC: 'Mechanic', ADMIN: 'Admin' };

/** YYYY-MM-DD in India time (the business time zone is UTC+05:30 by default). */
export const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
