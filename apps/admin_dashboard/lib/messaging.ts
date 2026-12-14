import type { Tone } from '@/lib/format';

/** Types and labels for Recommendations & Messages (`/admin/messaging/*`). */
export type CampaignKind = 'CUSTOM' | 'RECOMMENDATION';
export type CampaignStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'SCHEDULED' | 'SENT' | 'CANCELLED';
export type Basis = 'VERIFIED_TECHNICAL' | 'SUPPLIED_DATA' | 'MANUAL';
export type Action = 'NONE' | 'BOOK_SERVICE' | 'VIEW_PARTS' | 'EXPLORE_OIL' | 'VIEW_DETAILS' | 'VIEW_TRACTOR';
export type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';

export interface Audience {
  allCustomers?: boolean;
  customerIds?: string[];
  tractorIds?: string[];
  brandIds?: string[];
  modelIds?: string[];
  variantIds?: string[];
  hpMin?: number;
  hpMax?: number;
  yearFrom?: number;
  yearTo?: number;
}

/** `failed`: the push was refused and the app has not fetched the message since (optional: older API builds). */
export interface Stats { sent: number; delivered: number; read: number; clicked: number; archived: number; booked: number; failed?: number }

export interface CampaignRow {
  id: string;
  kind: CampaignKind;
  category: string;
  priority: Priority;
  title: string;
  basis: Basis;
  status: CampaignStatus;
  scheduledFor: string | null;
  nextRunAt: string | null;
  repeatEveryDays: number | null;
  lastSentAt: string | null;
  createdBy: string;
  updatedAt: string;
  stats: Stats;
}

export interface RunSummary { run: number; at: string; targeted: number; sent: number; duplicates: number; optedOut: number; incompatible: number; notDue: number; tooMany: boolean }

export interface Campaign {
  id: string;
  kind: CampaignKind;
  category: string;
  priority: Priority;
  title: string;
  body: string;
  imageUrl: string | null;
  action: Action;
  actionLabel: string | null;
  actionData: { requestKind?: string } | null;
  basis: Basis;
  isPromotional: boolean;
  audience: Audience;
  sparePart: { id: string; name: string; partNumber: string | null; verified: boolean } | null;
  maintenanceTask: string | null;
  onlyWhenDue: boolean;
  status: CampaignStatus;
  scheduledFor: string | null;
  repeatEveryDays: number | null;
  repeatUntil: string | null;
  nextRunAt: string | null;
  runCount: number;
  lastSentAt: string | null;
  lastRunSummary: RunSummary | null;
  createdBy: string;
  createdAt: string;
  updatedBy: string | null;
  submittedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  stats: Stats;
}

export interface Delivery {
  id: string;
  customer: string;
  phone: string | null;
  tractor: string | null;
  title: string;
  basis: Basis | null;
  sentAt: string;
  deliveredAt: string | null;
  deliveredVia: string | null;
  readAt: string | null;
  clickedAt: string | null;
  clickAction: string | null;
  archivedAt: string | null;
  pushState: string | null;
}

export interface PreviewRecipient {
  customerId: string;
  customerName: string;
  tractor: { id: string; name: string; registration: string | null; engineHours: number } | null;
  outcome: 'SEND' | 'OPTED_OUT' | 'INCOMPATIBLE' | 'NOT_DUE';
  note: string | null;
  basis: Basis;
  due: { status: string; text: string | null } | null;
}
/** `tractors`: live tractors the audience covers; `customers`: distinct people who will receive it. */
export interface AudiencePreview { tooMany: boolean; max: number; total: number; send: number; optedOut: number; incompatible: number; notDue: number; verified: number; tractors?: number; customers?: number; sample: PreviewRecipient[] }

export interface TractorRow {
  id: string;
  name: string;
  variant: string | null;
  inCatalogue: boolean;
  horsepower: number | null;
  specVerified: boolean;
  year: number | null;
  engineHours: number;
  driveType: string | null;
  registration: string | null;
  serviceRecords: number;
  customer: { id: string; name: string; phone: string | null };
  preferences: { promotional: boolean; maintenance: boolean };
}

export interface Suggestion {
  id: string;
  task: string;
  dueStatus: 'DUE' | 'OVERDUE';
  due: string | null;
  basis: Basis;
  ruleSource: string;
  title: string;
  body: string;
  status: 'PENDING' | 'SENT' | 'DISMISSED' | 'OUTDATED';
  outdatedReason: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  tractor: { id: string; name: string; registration: string | null; engineHours: number };
  customer: { id: string; name: string; phone: string | null };
}

export interface CatalogueTree { brands: { id: string; name: string; models: { id: string; name: string; horsepower: number | null; variants: { id: string; name: string }[] }[] }[] }
export interface CustomerHit { id: string; name: string; phone: string | null; place: string | null; tractors: number }
export interface PartHit { id: string; name: string; brand: string | null; partNumber: string | null; price: number | null; verified: boolean; listedFor: string | null; exactFitments: number }

export interface Overview {
  campaigns: Partial<Record<CampaignStatus, number>>;
  pendingSuggestions: number;
  last30Days: { sent: number; delivered: number; read: number; clicked: number; byCategory: { category: string; sent: number; read: number }[] };
  push: { pending: number };
  pushEnabled: boolean;
}

export const CATEGORY_LABEL: Record<string, string> = {
  BOOKING: 'Booking update',
  MAINTENANCE: 'Maintenance',
  ENGINE_OIL: 'Engine oil',
  SPARE_PARTS: 'Spare parts',
  SEASONAL: 'Seasonal advice',
  SERVICE: 'Service',
  OFFER: 'Offer',
  ANNOUNCEMENT: 'Announcement',
  SERVICE_CAMP: 'Service camp',
  URGENT: 'Urgent update',
};
export const ADMIN_CATEGORIES = Object.keys(CATEGORY_LABEL).filter((c) => c !== 'BOOKING');
export const RECOMMENDATION_CATEGORIES = ['MAINTENANCE', 'ENGINE_OIL', 'SPARE_PARTS', 'SEASONAL', 'SERVICE'];

export const STATUS_LABEL: Record<CampaignStatus, string> = { DRAFT: 'Draft', PENDING_APPROVAL: 'Waiting for approval', SCHEDULED: 'Scheduled', SENT: 'Sent', CANCELLED: 'Cancelled' };
export const statusTone = (s: CampaignStatus): Tone => ({ DRAFT: 'neutral', PENDING_APPROVAL: 'brand', SCHEDULED: 'info', SENT: 'success', CANCELLED: 'neutral' })[s] as Tone;

export const BASIS_LABEL: Record<Basis, string> = { VERIFIED_TECHNICAL: 'Verified technical', SUPPLIED_DATA: 'From supplied data (unverified)', MANUAL: 'Written by our team' };
export const basisTone = (b: Basis): Tone => (b === 'VERIFIED_TECHNICAL' ? 'success' : b === 'SUPPLIED_DATA' ? 'warning' : 'neutral');
/** The short label the customer app shows on the card. */
export const BASIS_SHORT: Record<Basis, string> = { VERIFIED_TECHNICAL: 'Verified', SUPPLIED_DATA: 'Unverified data', MANUAL: 'From our team' };

export const ACTION_LABEL: Record<Action, string> = { NONE: 'No button', BOOK_SERVICE: 'Book service', VIEW_PARTS: 'View parts', EXPLORE_OIL: 'Explore oil', VIEW_DETAILS: 'View details', VIEW_TRACTOR: 'View tractor' };
export const PRIORITY_LABEL: Record<Priority, string> = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent' };
export const priorityTone = (p: Priority): Tone => (p === 'URGENT' ? 'danger' : p === 'HIGH' ? 'brand' : p === 'LOW' ? 'neutral' : 'info');

export const REQUEST_KIND_LABEL: Record<string, string> = { SERVICING: 'Servicing', REPAIR: 'Repair', SPARE_PARTS: 'Spare parts', LUBRICANTS: 'Engine oil & lubricants', OTHER: 'Other' };

export const pct = (part: number, whole: number): string => (whole === 0 ? '—' : `${Math.round((part / whole) * 100)}%`);

/** A one-line description of an audience, for lists and confirmations. */
export function audienceText(a: Audience, names: { brands?: Map<string, string>; models?: Map<string, string>; variants?: Map<string, string> } = {}): string {
  const parts: string[] = [];
  if (a.customerIds?.length) parts.push(`${a.customerIds.length} chosen customer${a.customerIds.length === 1 ? '' : 's'}`);
  if (a.tractorIds?.length) parts.push(`${a.tractorIds.length} chosen tractor${a.tractorIds.length === 1 ? '' : 's'}`);
  const f: string[] = [];
  const nm = (ids: string[] | undefined, map?: Map<string, string>) => ids?.map((id) => map?.get(id) ?? 'one').join(', ');
  if (a.brandIds?.length) f.push(`brand ${nm(a.brandIds, names.brands)}`);
  if (a.modelIds?.length) f.push(`model ${nm(a.modelIds, names.models)}`);
  if (a.variantIds?.length) f.push(`variant ${nm(a.variantIds, names.variants)}`);
  if (a.hpMin != null || a.hpMax != null) f.push(`${a.hpMin ?? 0}–${a.hpMax ?? '∞'} hp`);
  if (a.yearFrom != null || a.yearTo != null) f.push(`year ${a.yearFrom ?? '…'}–${a.yearTo ?? '…'}`);
  if (f.length) parts.push(`tractors with ${f.join(', ')}`);
  else if (a.allCustomers) parts.push('all customers');
  return parts.join(' + ') || 'nobody yet';
}

// ------------------------------------------------------------------------------------------------- standard templates

/**
 * Standard starting points for a message: they fill the existing editor (nothing is sent until the admin reviews and
 * confirms). {customer} {tractor} {hours} {due} are filled in for each person from their own tractor's records. Wording
 * only: no dates, prices or intervals are written in, so nothing here can state a figure that is not in the data.
 * A recommendation needs approval before it is sent; a maintenance job limits it to tractors whose model has an interval.
 */
export interface MessageTemplate {
  key: string;
  name: string;
  description: string;
  kind: CampaignKind;
  category: string;
  priority: Priority;
  title: string;
  body: string;
  action: Action;
  requestKind?: string;
  maintenanceTask?: string;
  onlyWhenDue?: boolean;
  basis?: Basis;
  /** What the admin still has to choose in the editor. */
  todo?: string;
}

export const MESSAGE_TEMPLATES: MessageTemplate[] = [
  {
    key: 'service-reminder', name: 'Service reminder', kind: 'RECOMMENDATION', category: 'SERVICE', priority: 'NORMAL', action: 'BOOK_SERVICE', requestKind: 'SERVICING', basis: 'MANUAL',
    description: 'A general reminder to book a routine service, with the tractor\'s current hours.',
    title: 'Time to service your {tractor}',
    body: 'Namaste {customer}, your {tractor} has run {hours}. A regular service keeps it reliable in the field. Book a TractorMitra mechanic in a few taps.',
  },
  {
    key: 'engine-oil', name: 'Engine oil change reminder', kind: 'RECOMMENDATION', category: 'ENGINE_OIL', priority: 'NORMAL', action: 'BOOK_SERVICE', requestKind: 'SERVICING', maintenanceTask: 'ENGINE_OIL_CHANGE', onlyWhenDue: false, basis: 'SUPPLIED_DATA',
    description: 'Tied to the engine-oil interval of each tractor\'s model; {due} is worked out per tractor from its hours and last oil change.',
    title: 'Engine oil change for your {tractor}',
    body: 'Namaste {customer}, your {tractor} has run {hours}. Next engine oil change: {due}. Fresh oil protects the engine. Book the oil change with TractorMitra.',
    todo: 'Tick "only when due" in step 2 to send it only to tractors where the oil change is due now.',
  },
  {
    key: 'maintenance-due', name: 'Maintenance due', kind: 'RECOMMENDATION', category: 'MAINTENANCE', priority: 'HIGH', action: 'BOOK_SERVICE', requestKind: 'SERVICING', basis: 'SUPPLIED_DATA',
    description: 'For a maintenance job that has fallen due. Choose the job in step 2.',
    title: 'Maintenance due on your {tractor}',
    body: 'Namaste {customer}, maintenance is due on your {tractor} (now at {hours}; due: {due}). Booking it now avoids a breakdown during work.',
    todo: 'Choose the maintenance job in step 2, and tick "only when due".',
  },
  {
    key: 'spare-parts', name: 'Spare parts recommendation', kind: 'RECOMMENDATION', category: 'SPARE_PARTS', priority: 'NORMAL', action: 'VIEW_PARTS', basis: 'SUPPLIED_DATA',
    description: 'Recommend a part; only tractors of the models it is listed for receive it. Choose the part in step 2.',
    title: 'A recommended part for your {tractor}',
    body: 'Namaste {customer}, at {hours} your {tractor} may need this part replaced. It is listed for your model. Ask us to fit it at your next service.',
    todo: 'Choose the part in step 2.',
  },
  {
    key: 'seasonal', name: 'Seasonal maintenance', kind: 'RECOMMENDATION', category: 'SEASONAL', priority: 'NORMAL', action: 'BOOK_SERVICE', requestKind: 'SERVICING', basis: 'MANUAL',
    description: 'Get tractors ready before the busy season.',
    title: 'Get your {tractor} ready for the season',
    body: 'Namaste {customer}, the busy season is coming. A check-up now (filters, oil, tyres, brakes) keeps your {tractor} working when you need it most.',
  },
  {
    key: 'booking-reminder', name: 'Booking reminder', kind: 'CUSTOM', category: 'SERVICE', priority: 'NORMAL', action: 'BOOK_SERVICE', requestKind: 'SERVICING',
    description: 'A friendly nudge to book; one message per customer.',
    title: 'Book your next service, {customer}',
    body: 'Your {tractor} is due for attention. Book a TractorMitra mechanic and we will come to your farm.',
  },
  {
    key: 'follow-up', name: 'Service follow-up', kind: 'CUSTOM', category: 'SERVICE', priority: 'LOW', action: 'VIEW_TRACTOR',
    description: 'Ask how the tractor is running after a service; one message per customer.',
    title: 'How is your {tractor} running?',
    body: 'Namaste {customer}, we hope your {tractor} is running well. If anything is not right, open the app and tell us. We are happy to help.',
  },
];
