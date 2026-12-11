import type { SpecSheet } from '../tractors/tractors.service.js';
import type { Reminder } from './reminders.js';

/**
 * What the apps and the dashboard are shown for a tractor. Every figure that came from a spreadsheet carries its
 * verification status and the file, worksheet and row it was read from; every tie between a spreadsheet row and a tractor
 * carries how sure it is (`tier`). Nothing here is a manufacturer's statement until `verification.status` is VERIFIED.
 */
export type Tier = 'EXACT' | 'FAMILY' | 'GROUP' | 'UNMATCHED';
export type Verification = 'UNVERIFIED' | 'NEEDS_REVIEW' | 'VERIFIED';

export const SPEC_NOT_VERIFIED = 'Specifications not yet verified.';
export const INDICATIVE_NOTICE = 'Quantities, intervals and prices are indicative, taken from the supplied lists. Confirm them against the manufacturer\'s manual for this exact model before relying on them.';
export const PRICE_NOTICE = 'Approximate retail price from the supplied list. Not a quotation.';

export interface SourceView {
  file: string | null;
  sheet: string | null;
  row: number | null;
}
export interface VerificationView {
  status: Verification;
  note: string | null;
  verifiedAt: string | null;
}

export interface PartReferenceView {
  kind: 'OEM' | 'AFTERMARKET' | 'INTERCHANGE';
  brand: string | null;
  partNumber: string | null;
  description: string | null;
  priceHint: number | null;
  note: string | null;
  inSet: boolean;
}

export interface FilterView {
  entryId: string;
  /** The spare part an estimate line for this filter uses; null when it has been switched off. */
  sparePartId: string | null;
  category: 'ENGINE_OIL' | 'FUEL' | 'HYDRAULIC' | 'AIR' | 'KIT';
  categoryLabel: string;
  typeText: string | null;
  /** The model cell as the source writes it, so the exact list the part is meant for is always visible. */
  modelsText: string;
  qualifier: string | null;
  /** How sure the tie to this tractor's model is; null when listing parts without a model in mind. */
  tier: Tier | null;
  fitmentNotes: string[];
  oem: PartReferenceView[];
  aftermarket: PartReferenceView[];
  interchange: PartReferenceView[];
  approxPrice: number | null;
  notes: string | null;
  intervalHoursMin: number | null;
  intervalHoursMax: number | null;
  verification: VerificationView;
  source: SourceView;
  warnings: string[];
}

export interface FluidLineView {
  kind: 'ENGINE_OIL' | 'TRANSMISSION_HYDRAULIC_OIL' | 'GEAR_OIL' | 'STEERING_OIL' | 'COOLANT';
  label: string | null;
  gradeText: string | null;
  litresMin: number | null;
  litresMax: number | null;
  notApplicable: boolean;
  intervalHoursMin: number | null;
  intervalHoursMax: number | null;
  rawText: string;
}
export interface FluidView {
  groupId: string;
  tier: Tier;
  fitmentNotes: string[];
  modelsText: string;
  qualifier: string | null;
  notes: string | null;
  lines: FluidLineView[];
  verification: VerificationView;
  source: SourceView;
  warnings: string[];
}

export interface ScheduleView {
  task: string;
  label: string;
  gradeText: string | null;
  intervalHoursMin: number | null;
  intervalHoursMax: number | null;
  intervalMonths: number | null;
  intervalText: string | null;
  ruleText: string | null;
  fitmentCheck: string | null;
  verification: VerificationView;
  source: SourceView;
}

export interface HourReadingView {
  hours: number;
  source: 'CUSTOMER' | 'MECHANIC' | 'ADMIN';
  at: string;
}
export interface ServiceRecordView {
  id: string;
  task: string | null;
  description: string;
  partNumber: string | null;
  sparePartId: string | null;
  performedOn: string;
  engineHours: number | null;
  bookingId: string | null;
}

export interface TractorProfile {
  /** False for a tractor entered by hand (brand and model typed in): nothing about it is looked up. */
  matched: boolean;
  tractor: {
    id: string | null;
    brand: string;
    model: string;
    variant: string | null;
    driveType: string | null;
    manufacturingYear: number | null;
    purchaseYear: number | null;
    engineHours: number | null;
    engineHoursUpdatedAt: string | null;
  };
  overview: null | {
    modelId: string;
    brand: string;
    manufacturer: string | null;
    model: string;
    nameNote: string | null;
    series: { id: string; name: string; hpMin: number | null; hpMax: number | null; segment: string | null; driveTypes: string | null; offers2wd: boolean; offers4wd: boolean; verification: Verification } | null;
    horsepower: number | null;
    imageUrl: string | null;
    photos: string[];
    source: SourceView;
    verification: Verification;
  };
  specs: SpecSheet | null;
  fluids: FluidView[];
  filters: FilterView[];
  maintenance: {
    schedule: ScheduleView[];
    reminders: Reminder[];
    /** False until an admin sets the general inspection interval: no reminder is shown for it before that. */
    inspectionConfigured: boolean;
  };
  history: { hours: HourReadingView[]; services: ServiceRecordView[] };
  /** Notices to show at the top: unverified specifications, indicative figures, an unmatched tractor. */
  notices: string[];
}
