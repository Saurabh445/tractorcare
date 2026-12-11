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

export interface Stats { sent: number; delivered: number; read: number; clicked: number; archived: number; booked: number }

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
export interface AudiencePreview { tooMany: boolean; max: number; total: number; send: number; optedOut: number; incompatible: number; notDue: number; verified: number; sample: PreviewRecipient[] }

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
