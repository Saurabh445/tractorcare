/**
 * The rules of smart recommendations and admin messages that need no database: who an audience means, which key makes a
 * message unique for a person (so nothing is sent twice), when a recurring campaign runs next, what a campaign must say
 * before it may go out, and how a maintenance reminder becomes words. Pure, so every rule is a unit test.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import type { Reminder } from '../tractor-intelligence/reminders.js';

export const MESSAGE_CATEGORIES = ['BOOKING', 'MAINTENANCE', 'ENGINE_OIL', 'SPARE_PARTS', 'SEASONAL', 'SERVICE', 'OFFER', 'ANNOUNCEMENT', 'SERVICE_CAMP', 'URGENT'] as const;
export type MessageCategoryName = (typeof MESSAGE_CATEGORIES)[number];
/** What an admin may choose: BOOKING is only ever written by the booking workflow itself. */
export const ADMIN_CATEGORIES = MESSAGE_CATEGORIES.filter((c) => c !== 'BOOKING');
export const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export const ACTIONS = ['NONE', 'BOOK_SERVICE', 'VIEW_PARTS', 'EXPLORE_OIL', 'VIEW_DETAILS', 'VIEW_TRACTOR'] as const;
export type MessageActionName = (typeof ACTIONS)[number];
export const BASES = ['VERIFIED_TECHNICAL', 'SUPPLIED_DATA', 'MANUAL'] as const;
export type BasisName = (typeof BASES)[number];
export const REQUEST_KINDS = ['SERVICING', 'REPAIR', 'SPARE_PARTS', 'LUBRICANTS', 'OTHER'] as const;

export const ACTION_DEFAULT_LABEL: Record<MessageActionName, string | null> = {
  NONE: null,
  BOOK_SERVICE: 'Book service',
  VIEW_PARTS: 'View parts',
  EXPLORE_OIL: 'Explore oil',
  VIEW_DETAILS: 'View details',
  VIEW_TRACTOR: 'View tractor',
};

/** Actions that open something about one tractor: they need a tractor, so they make no sense in a message to a customer with none. */
export const TRACTOR_ACTIONS: ReadonlySet<MessageActionName> = new Set(['VIEW_PARTS', 'EXPLORE_OIL', 'VIEW_TRACTOR']);

// ------------------------------------------------------------------------------------------------------- audience

export interface Audience {
  /** Every active customer (narrowed by the filters below, when any is set). */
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

export const hasFilters = (a: Audience): boolean =>
  Boolean(a.brandIds?.length || a.modelIds?.length || a.variantIds?.length || a.hpMin != null || a.hpMax != null || a.yearFrom != null || a.yearTo != null);

export const isEmptyAudience = (a: Audience): boolean => !a.allCustomers && !a.customerIds?.length && !a.tractorIds?.length && !hasFilters(a);

/**
 * The tractors a filter group means. Horsepower is the catalogue model's figure, or the variant's engine figure when the
 * model has none. The year is the manufacturing year, or the purchase year when the customer gave only that.
 * Only live tractors of active customers are ever matched.
 */
export function tractorFilterWhere(a: Audience): Prisma.TractorWhereInput {
  const and: Prisma.TractorWhereInput[] = [{ deletedAt: null }, { customer: { deletedAt: null, user: { status: 'ACTIVE', deletedAt: null } } }];
  if (a.brandIds?.length) and.push({ tractorModel: { brandId: { in: a.brandIds } } });
  if (a.modelIds?.length) and.push({ tractorModelId: { in: a.modelIds } });
  if (a.variantIds?.length) and.push({ tractorVariantId: { in: a.variantIds } });
  if (a.hpMin != null || a.hpMax != null) {
    const range = { ...(a.hpMin != null ? { gte: a.hpMin } : {}), ...(a.hpMax != null ? { lte: a.hpMax } : {}) };
    and.push({
      OR: [
        { tractorModel: { horsepower: range } },
        { tractorModel: { horsepower: null }, tractorVariant: { spec: { engineHp: range } } },
      ],
    });
  }
  if (a.yearFrom != null || a.yearTo != null) {
    const range = { ...(a.yearFrom != null ? { gte: a.yearFrom } : {}), ...(a.yearTo != null ? { lte: a.yearTo } : {}) };
    and.push({ OR: [{ manufacturingYear: range }, { manufacturingYear: null, purchaseYear: range }] });
  }
  return { AND: and };
}

// ------------------------------------------------------------------------------------------------------ dedupe keys

/** The point at which a job falls due, as a short stable key: by hours when known, otherwise by date. Null: not computable. */
export function dueKeyOf(r: Pick<Reminder, 'dueAtHours' | 'dueOn'>): string | null {
  if (r.dueAtHours !== null) return `h${r.dueAtHours}`;
  if (r.dueOn !== null) return `d${r.dueOn}`;
  return null;
}

/**
 * The key that makes a message unique for one person. A maintenance reminder for a given tractor, job and due point has
 * the same key whether it came from the automatic scan or from an admin's recommendation, so the customer never gets it
 * twice. Anything else is unique per campaign run (and per tractor for a recommendation).
 */
export function dedupeKey(input: { campaignId: string; run: number; kind: 'CUSTOM' | 'RECOMMENDATION'; tractorId: string | null; task: string | null; dueKey: string | null }): string {
  if (input.task && input.tractorId && input.dueKey) return maintenanceKey(input.tractorId, input.task, input.dueKey);
  if (input.kind === 'RECOMMENDATION' && input.tractorId) return `c:${input.campaignId}:${input.run}:${input.tractorId}`;
  return `c:${input.campaignId}:${input.run}`;
}
export const maintenanceKey = (tractorId: string, task: string, dueKey: string): string => `m:${tractorId}:${task}:${dueKey}`;

// ------------------------------------------------------------------------------------------------------- schedule

const DAY = 86_400_000;

/** The next run of a recurring campaign after `ranAt`, or null when it does not repeat or the next run is past its end. */
export function nextRunAfter(ranAt: Date, everyDays: number | null, until: Date | null): Date | null {
  if (!everyDays || everyDays < 1) return null;
  const next = new Date(ranAt.getTime() + everyDays * DAY);
  return until && next > until ? null : next;
}

// ----------------------------------------------------------------------------------------------------- validation

export interface CampaignDraft {
  kind: 'CUSTOM' | 'RECOMMENDATION';
  category: string;
  title: string;
  body: string;
  action: MessageActionName;
  actionData?: { requestKind?: string } | null;
  basis: BasisName;
  audience: Audience;
  sparePartId?: string | null;
  maintenanceTask?: string | null;
  onlyWhenDue?: boolean;
  scheduledFor?: Date | null;
  repeatEveryDays?: number | null;
  repeatUntil?: Date | null;
}

/** What the server checks a campaign against before it may be submitted, approved or sent. Empty = fine. */
export function campaignProblems(d: CampaignDraft, facts: { now: Date; partVerified: boolean | null; scheduleVerified: boolean | null }): string[] {
  const out: string[] = [];
  if (isEmptyAudience(d.audience)) out.push('Choose who receives it: customers, tractors, or a group by brand, model, variant, horsepower or year.');
  if (d.kind === 'CUSTOM' && (d.sparePartId || d.maintenanceTask)) out.push('A part or a maintenance job makes this a recommendation, not a custom message.');
  if (d.category === 'BOOKING') out.push('Booking updates are sent by the booking workflow itself.');
  if (d.onlyWhenDue && !d.maintenanceTask) out.push('"Only when due" needs a maintenance job.');
  if (d.basis === 'VERIFIED_TECHNICAL') {
    // A "verified" badge is a claim to the customer: it must rest on a record a person checked against the manufacturer.
    if (!d.sparePartId && !d.maintenanceTask) out.push('A verified recommendation must name the part or the maintenance job it is based on.');
    if (d.sparePartId && facts.partVerified === false) out.push('That part has not been verified against the manufacturer, so the recommendation cannot be marked verified.');
    if (d.maintenanceTask && facts.scheduleVerified === false) out.push('That maintenance interval has not been verified against the manufacturer, so the recommendation cannot be marked verified.');
  }
  if (d.kind === 'CUSTOM' && d.basis !== 'MANUAL') out.push('A custom message is always marked as written by our team.');
  if (d.action === 'BOOK_SERVICE' && d.actionData?.requestKind && !(REQUEST_KINDS as readonly string[]).includes(d.actionData.requestKind)) out.push('Unknown kind of request for the "Book service" button.');
  if (d.scheduledFor && d.scheduledFor.getTime() < facts.now.getTime() - 60_000) out.push('The send time is in the past.');
  if (d.repeatEveryDays != null && (d.repeatEveryDays < 1 || d.repeatEveryDays > 366)) out.push('Repeat every 1 to 366 days.');
  if (d.repeatUntil && d.repeatEveryDays == null) out.push('An end date needs a repeat interval.');
  if (d.repeatUntil && d.scheduledFor && d.repeatUntil <= d.scheduledFor) out.push('The repeat end date must be after the first send.');
  return out;
}

// -------------------------------------------------------------------------------------------------- personalising

export interface Personal {
  customer: string;
  tractor: string | null;
  hours: number | null;
  /** "1,250 hours" or "1 Mar 2027" when a maintenance job is named and its due point is known. */
  due: string | null;
}

/**
 * Fills {customer}, {tractor}, {hours} and {due} in an admin's text. A placeholder with nothing to put in it becomes a plain
 * phrase ("your tractor"), never a blank or a raw brace.
 */
export function personalise(text: string, p: Personal): string {
  return (
    text
      .replaceAll('{customer}', p.customer.split(' ')[0] || 'there')
      .replaceAll('{tractor}', p.tractor ?? 'your tractor')
      .replaceAll('{hours}', p.hours !== null ? `${formatHours(p.hours)} hours` : 'its current hours')
      .replaceAll('{due}', p.due ?? 'soon')
      // "Bring your {tractor}" for a customer with no one tractor in mind would read "Bring your your tractor".
      .replace(/\b(your) your tractor\b/gi, '$1 tractor')
  );
}

export const formatHours = (h: number): string => h.toLocaleString('en-IN', { maximumFractionDigits: 1 });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const formatDate = (iso: string): string => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
};

export function dueText(r: Pick<Reminder, 'dueAtHours' | 'dueOn'>): string | null {
  const parts: string[] = [];
  if (r.dueAtHours !== null) parts.push(`${formatHours(r.dueAtHours)} hours`);
  if (r.dueOn !== null) parts.push(formatDate(r.dueOn));
  return parts.length ? parts.join(' or ') : null;
}

/** Which inbox tab a maintenance job belongs in. */
export const categoryOfTask = (task: string): MessageCategoryName => (task === 'ENGINE_OIL_CHANGE' ? 'ENGINE_OIL' : 'MAINTENANCE');

/** The words of an automatic maintenance reminder for one tractor. Plain: it states what the rule says and nothing more. */
export function reminderMessage(tractor: string, r: Reminder): { title: string; body: string } {
  const overdue = r.status === 'OVERDUE';
  const title = `${r.label} ${overdue ? 'is overdue' : 'is due'} for your ${tractor}`;
  const since = r.lastServiceOn ? ` Last done on ${formatDate(r.lastServiceOn)}${r.lastServiceHours !== null ? ` at ${formatHours(r.lastServiceHours)} hours` : ''}.` : '';
  const due = dueText(r);
  const body = `${overdue ? 'It is past' : 'It has reached'} the recommended interval${due ? ` (due at ${due})` : ''}.${since} Book a service so a mechanic can do it at your farm.`;
  return { title, body };
}

/** The "what is next" line sent when a job is completed: the soonest routine job that is not yet due. */
export function nextMaintenance(reminders: Reminder[], currentHours: number | null): Reminder | null {
  const upcoming = reminders.filter((r) => r.status === 'OK' && (r.dueAtHours !== null || r.dueOn !== null));
  if (upcoming.length === 0) return null;
  const score = (r: Reminder) => (r.hoursRemaining !== null ? r.hoursRemaining : r.dueAtHours !== null && currentHours !== null ? r.dueAtHours - currentHours : Number.POSITIVE_INFINITY);
  return [...upcoming].sort((a, b) => score(a) - score(b) || (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999'))[0]!;
}

export function nextMaintenanceMessage(tractor: string, bookingNo: string, r: Reminder): { title: string; body: string } {
  const due = dueText(r);
  return {
    title: `Next service for your ${tractor}`,
    body: `Thank you for ${bookingNo}. Next due: ${r.label.toLowerCase()}${due ? ` at ${due}` : ''}${r.hoursRemaining !== null ? ` (about ${formatHours(Math.max(r.hoursRemaining, 0))} hours from now)` : ''}. We will remind you when it is time.`,
  };
}
