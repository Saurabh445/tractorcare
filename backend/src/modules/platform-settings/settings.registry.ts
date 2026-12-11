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
