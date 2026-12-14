/**
 * What each platform setting IS: its type, limits and where it appears. The VALUES live in the database
 * (`platform_settings`) so an admin can change them without a deploy; this registry only decides what a valid
 * value looks like. A setting that is not listed here cannot be edited through the API.
 *
 * Each phase adds the settings its own features read. Business policy values (prices, cancellation rules...) are
 * deliberately absent until the phase that needs them: see docs/PLACEHOLDERS.md.
 */
export type SettingType = 'string' | 'integer' | 'boolean';

export interface SettingDefinition {
  key: string;
  type: SettingType;
  group: string;
  label: string;
  /** Strings: length limits. */
  minLength?: number;
  maxLength?: number;
  /** Integers: inclusive range. These are sanity bounds, not business rules. */
  min?: number;
  max?: number;
  /** Strings: the only values accepted (a fixed list of choices). */
  allowed?: readonly string[];
  /** Strings: a comma-separated list of whole numbers, each larger than the one before, none above this number. */
  ascendingUpTo?: number;
}

export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  { key: 'brand.name', type: 'string', group: 'Brand', label: 'Product name', minLength: 1, maxLength: 60 },
  {
    key: 'dispatch.mode',
    type: 'string',
    group: 'Dispatch',
    label: 'How mechanics are assigned: manual (an admin picks) or automatic (offered to nearby mechanics)',
    allowed: ['manual', 'automatic'],
  },
  {
    key: 'dispatch.offer_ttl_seconds',
    type: 'integer',
    group: 'Dispatch',
    label: 'Job offer expiry (seconds)',
    min: 10,
    max: 3600,
  },
  {
    key: 'dispatch.max_offers',
    type: 'integer',
    group: 'Dispatch',
    label: 'Mechanics offered each job at once',
    min: 1,
    max: 50,
  },
  {
    key: 'business.utc_offset_minutes',
    type: 'integer',
    group: 'Business',
    label: 'Business time zone, minutes ahead of UTC (e.g. 330 = UTC+05:30)',
    min: -720,
    max: 840,
  },
  {
    key: 'estimate.labour_tax_percent',
    type: 'integer',
    group: 'Estimates',
    label: 'Tax rate (%) added to labour lines of a mechanic estimate. Leave unset for none. Parts carry no tax.',
    min: 0,
    max: 100,
  },
  {
    key: 'invoice.issuer_legal_name',
    type: 'string',
    group: 'Invoicing',
    label: 'Invoice issuer: legal name',
    minLength: 1,
    maxLength: 150,
  },
  {
    key: 'invoice.issuer_address',
    type: 'string',
    group: 'Invoicing',
    label: 'Invoice issuer: address',
    minLength: 1,
    maxLength: 300,
  },
  {
    key: 'invoice.issuer_tax_id',
    type: 'string',
    group: 'Invoicing',
    label: 'Invoice issuer: tax registration number',
    minLength: 1,
    maxLength: 40,
  },
  {
    key: 'legal.terms_version',
    type: 'string',
    group: 'Legal',
    label: 'Terms of Service version',
    minLength: 1,
    maxLength: 40,
  },
  {
    key: 'legal.privacy_version',
    type: 'string',
    group: 'Legal',
    label: 'Privacy Policy version',
    minLength: 1,
    maxLength: 40,
  },
  // Shown in the apps under Help & Support and About. Leave a field unset and the apps say it is not available yet.
  { key: 'legal.terms_url', type: 'string', group: 'Legal', label: 'Terms of Service web page (https link, opened by the apps)', minLength: 12, maxLength: 300 },
  { key: 'legal.privacy_url', type: 'string', group: 'Legal', label: 'Privacy Policy web page (https link, opened by the apps)', minLength: 12, maxLength: 300 },
  { key: 'support.phone', type: 'string', group: 'Support', label: 'Support phone number with country code (Call support)', minLength: 8, maxLength: 20 },
  { key: 'support.whatsapp', type: 'string', group: 'Support', label: 'Support WhatsApp number with country code (WhatsApp support)', minLength: 8, maxLength: 20 },
  { key: 'support.email', type: 'string', group: 'Support', label: 'Support email address', minLength: 5, maxLength: 160 },
  { key: 'support.hours', type: 'string', group: 'Support', label: 'When support answers, as shown in the apps (e.g. Mon–Sat, 9 am–7 pm)', minLength: 3, maxLength: 80 },
  // Usage analytics. Unset = the documented stand-ins in hour-rules.ts (USAGE_DEFAULTS), listed in docs/PLACEHOLDERS.md.
  {
    key: 'usage.hour_ranges',
    type: 'string',
    group: 'Usage analytics',
    label: 'Engine-hour ranges for analytics: the upper limits, comma-separated (500,1000,2000,3000,5000 makes 0–500 … 5,000+)',
    minLength: 1,
    maxLength: 200,
    ascendingUpTo: 200000,
  },
  {
    key: 'usage.hp_ranges',
    type: 'string',
    group: 'Usage analytics',
    label: 'Horsepower groups for analytics: the upper limits, comma-separated (30,40,50 makes 0–30 … 50+ HP)',
    minLength: 1,
    maxLength: 100,
    ascendingUpTo: 1000,
  },
  { key: 'usage.stale_after_days', type: 'integer', group: 'Usage analytics', label: 'A tractor\'s hour reading counts as out of date after this many days', min: 1, max: 3650 },
  {
    key: 'usage.warn_hours_per_day',
    type: 'integer',
    group: 'Usage analytics',
    label: 'Ask the customer to confirm, and flag for review, a rise above this many engine hours a day since the last reading',
    min: 1,
    max: 24,
  },
];

const BY_KEY = new Map(SETTING_DEFINITIONS.map((d) => [d.key, d]));

export function settingDefinition(key: string): SettingDefinition | undefined {
  return BY_KEY.get(key);
}

/** Returns the cleaned value, or a human-readable reason it is not acceptable. */
export function checkSettingValue(
  definition: SettingDefinition,
  value: unknown,
): { ok: true; value: string | number | boolean } | { ok: false; reason: string } {
  switch (definition.type) {
    case 'string': {
      if (typeof value !== 'string') return { ok: false, reason: 'must be text' };
      const text = value.trim();
      if (definition.allowed && !definition.allowed.includes(text)) return { ok: false, reason: `must be one of: ${definition.allowed.join(', ')}` };
      if (definition.ascendingUpTo !== undefined) {
        const parts = text.split(',').map((p) => p.trim());
        const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : Number.NaN));
        const rising = nums.every((n, i) => Number.isSafeInteger(n) && n > 0 && n <= definition.ascendingUpTo! && (i === 0 || n > nums[i - 1]!));
        if (!rising || nums.length > 20) return { ok: false, reason: `must be whole numbers separated by commas, each larger than the one before (at most 20, up to ${definition.ascendingUpTo})` };
        return { ok: true, value: nums.join(',') };
      }
      const min = definition.minLength ?? 0;
      const max = definition.maxLength ?? 500;
      if (text.length < min) return { ok: false, reason: min === 1 ? 'must not be empty' : `must be at least ${min} characters` };
      if (text.length > max) return { ok: false, reason: `must be at most ${max} characters` };
      return { ok: true, value: text };
    }
    case 'integer': {
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) return { ok: false, reason: 'must be a whole number' };
      if (definition.min !== undefined && value < definition.min) return { ok: false, reason: `must be at least ${definition.min}` };
      if (definition.max !== undefined && value > definition.max) return { ok: false, reason: `must be at most ${definition.max}` };
      return { ok: true, value };
    }
    case 'boolean':
      return typeof value === 'boolean' ? { ok: true, value } : { ok: false, reason: 'must be true or false' };
  }
}
