/** Shapes of the Tractor Intelligence admin endpoints (`admin/intelligence/*`). */
export type Verification = 'UNVERIFIED' | 'NEEDS_REVIEW' | 'VERIFIED';
export type Tier = 'EXACT' | 'FAMILY' | 'GROUP' | 'UNMATCHED';
export type EntityKind = 'series' | 'model' | 'filter' | 'fluid' | 'schedule';
export type FilterCategory = 'ENGINE_OIL' | 'FUEL' | 'HYDRAULIC' | 'AIR' | 'KIT';

export interface Source { file: string | null; sheet: string | null; row: number | null }
export interface Tiers { exact: number; family: number; group: number; unmatched: number }

export interface Summary {
  brands: number;
  series: number;
  models: number;
  filters: Record<Verification, number>;
  fluids: Record<Verification, number>;
  schedules: Record<Verification, number>;
  specs: { verified: number; unverified: number };
  unmatchedModels: number;
  inspectionIntervalSet: boolean;
  lastImport: { id: string; dataset: string; sourceFile: string; status: string; startedAt: string } | null;
}

export interface SeriesRow {
  id: string;
  brand: { id: string; name: string };
  name: string;
  hpMin: number | null;
  hpMax: number | null;
  driveTypes: string | null;
  offers2wd: boolean;
  offers4wd: boolean;
  segment: string | null;
  models: number;
  isActive: boolean;
  verificationStatus: Verification;
  source: Source;
}

export interface ModelRow {
  id: string;
  brand: { id: string; name: string };
  series: { id: string; name: string } | null;
  name: string;
  nameNote: string | null;
  nameDerived: boolean;
  sourceText: string | null;
  horsepower: number | null;
  imageUrl: string | null;
  isActive: boolean;
  variants: { id: string; name: string; hasSpec: boolean; specVerified: boolean }[];
  verificationStatus: Verification;
  source: Source;
}

export interface FilterRow {
  id: string;
  brandText: string;
  modelsText: string;
  category: FilterCategory;
  categoryText: string;
  typeText: string | null;
  oemText: string | null;
  approxPrice: number | null;
  references: number;
  tiers: Tiers;
  isActive: boolean;
  verificationStatus: Verification;
  source: Source;
}

export interface Reference { id: string; kind: 'OEM' | 'AFTERMARKET' | 'INTERCHANGE'; brand: string | null; partNumber: string | null; description: string | null; priceHint: number | null; note: string | null; inSet: boolean; rawText: string }
export interface FitmentRow { id: string; token: string; tier: Tier; isManual: boolean; note: string | null; model: { id: string; name: string; brand: string } | null; brand: { id: string; name: string } | null }

export interface FilterDetail {
  id: string;
  brandText: string;
  modelsText: string;
  modelsQualifier: string | null;
  category: FilterCategory;
  categoryText: string;
  typeText: string | null;
  original: { oem: string | null; aftermarket: string | null; interchange: string | null; notes: string | null };
  approxPrice: number | null;
  intervalHoursMin: number | null;
  intervalHoursMax: number | null;
  sparePart: { id: string; name: string; partNumber: string | null; isActive: boolean } | null;
  isActive: boolean;
  verification: { status: Verification; note: string | null; verifiedAt: string | null };
  source: Source;
  references: Reference[];
  fitments: FitmentRow[];
}

export interface CapacityRow { id: string; kind: string; label: string | null; gradeText: string | null; litresMin: number | null; litresMax: number | null; notApplicable: boolean; intervalHoursMin: number | null; intervalHoursMax: number | null; rawText: string }
export interface FluidRow {
  id: string;
  brandText: string;
  modelsText: string;
  modelsQualifier: string | null;
  notesText: string | null;
  capacities: CapacityRow[];
  tiers: Tiers;
  isActive: boolean;
  verificationStatus: Verification;
  verificationNote: string | null;
  source: Source;
}

export interface ScheduleRow { id: string; task: string; label: string; gradeText: string | null; intervalHoursMin: number | null; intervalHoursMax: number | null; intervalMonths: number | null; intervalText: string | null; ruleText: string | null; fitmentCheck: string | null; verificationStatus: Verification; verificationNote: string | null; source: Source }
export interface Schedules { items: ScheduleRow[]; notSet: string[] }

export interface UnmappedRow { kind: 'filter' | 'fluid'; fitmentId: string; token: string; brandId: string | null; ownerId: string; brandText: string; modelsText: string; context: string; row: number | null }

export interface ImportRun { id: string; dataset: string; sourceFile: string; sourceSha256: string | null; status: string; dryRun: boolean; by: string | null; rowsRead: number; created: number; updated: number; unchanged: number; skippedVerified: number; issueCount: number; startedAt: string; finishedAt: string | null }
export interface SheetStat { sheet: string; rowsDeclared: number; rowsWithData: number; rowsImported: number; role: 'DATA' | 'CROSS_CHECK' | 'IGNORED' }
export interface IssueRow { id?: string; sheet: string; row: number | null; severity: 'INFO' | 'WARNING' | 'ERROR'; code: string; message: string }
export interface ImportReport extends Omit<ImportRun, 'id' | 'sourceSha256' | 'by' | 'startedAt' | 'finishedAt'> {
  runId: string | null;
  details: Record<string, { created: number; updated: number; unchanged: number; skippedVerified: number }>;
  fitments: Record<Tier, number>;
  sheets: SheetStat[];
  issues: IssueRow[];
}
export interface ImportDetail {
  run: ImportRun;
  sheets: SheetStat[];
  severities: Partial<Record<'INFO' | 'WARNING' | 'ERROR', number>>;
  issues: { total: number; page: number; pageSize: number; items: IssueRow[] };
}

/** What a customer or mechanic is shown for a model: the dashboard's preview. */
export interface ProfilePreview {
  matched: boolean;
  tractor: { brand: string; model: string };
  overview: { series: { name: string; hpMin: number | null; hpMax: number | null } | null; horsepower: number | null; manufacturer: string | null } | null;
  specs: { isVerified: boolean; groups: { title: string; rows: { label: string; value: string }[] }[] } | null;
  fluids: { groupId: string; tier: Tier; modelsText: string; verification: { status: Verification }; lines: { kind: string; gradeText: string | null; litresMin: number | null; litresMax: number | null; intervalHoursMin: number | null; intervalHoursMax: number | null; rawText: string; notApplicable: boolean }[]; warnings: string[] }[];
  filters: { entryId: string; categoryLabel: string; typeText: string | null; modelsText: string; tier: Tier | null; approxPrice: number | null; oem: { partNumber: string | null }[]; aftermarket: { brand: string | null; partNumber: string | null }[]; interchange: { brand: string | null; partNumber: string | null }[]; verification: { status: Verification }; warnings: string[] }[];
  notices: string[];
}

export const TASK_LABELS: Record<string, string> = {
  ENGINE_OIL_CHANGE: 'Engine oil change',
  OIL_FILTER: 'Engine oil filter',
  FUEL_FILTER: 'Fuel filter',
  HYDRAULIC_OIL: 'Hydraulic / transmission oil',
  HYDRAULIC_FILTER: 'Hydraulic filter',
  AIR_FILTER: 'Air filter',
  GEAR_OIL: 'Gear oil',
  STEERING_OIL: 'Steering oil',
  COOLANT: 'Coolant',
  INSPECTION: 'General inspection',
};
export const CATEGORY_LABELS: Record<FilterCategory, string> = { ENGINE_OIL: 'Engine oil filter', FUEL: 'Fuel filter', HYDRAULIC: 'Hydraulic filter', AIR: 'Air filter', KIT: 'Kit' };
export const FLUID_LABELS: Record<string, string> = { ENGINE_OIL: 'Engine oil', TRANSMISSION_HYDRAULIC_OIL: 'Transmission / hydraulic oil', GEAR_OIL: 'Gear oil', STEERING_OIL: 'Steering oil', COOLANT: 'Coolant' };
export const DATASET_LABELS: Record<string, string> = { BRANDS_MODELS: 'Brands and models', FILTERS: 'Filter interchange and prices', FLUIDS: 'Oil and coolant capacities' };

export const range = (lo: number | null, hi: number | null, unit: string): string | null => {
  if (lo === null && hi === null) return null;
  const a = lo ?? hi!;
  const b = hi ?? lo!;
  return a === b ? `${a} ${unit}` : `${a} to ${b} ${unit}`;
};
/** The model list as written in the sheet. `modelsText` usually already carries the qualifier, e.g. "(Bhumiputra / Sarpanch)": show it once. */
export const modelsLabel = (text: string, qualifier: string | null): string => (qualifier && !text.includes(qualifier) ? `${text} (${qualifier})` : text);
export const sourceText =(s: Source): string => [s.sheet, s.row !== null ? `row ${s.row}` : null].filter(Boolean).join(', ') || s.file || '—';
