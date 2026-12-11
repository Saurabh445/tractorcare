import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type TractorSpec } from '../../generated/prisma/client.js';

/**
 * The tractor specification, defined once. This table drives three things so they can never disagree: what an admin
 * or an import file may contain (and its limits), how a spec is grouped for display in the apps and the dashboard,
 * and which database columns exist. A blank is "not known", never zero.
 */
export type SpecFieldType = 'text' | 'int' | 'decimal';

/** The specification columns an admin can edit (everything except ids, flags and timestamps). */
export type SpecKey = Exclude<keyof TractorSpec, 'id' | 'variantId' | 'extra' | 'source' | 'sourceUrl' | 'notes' | 'isVerified' | 'verifiedAt' | 'createdAt' | 'updatedAt'>;

export interface SpecField {
  key: SpecKey;
  label: string;
  group: string;
  type: SpecFieldType;
  unit?: string;
  min?: number;
  max?: number;
}

export const GROUP_ORDER = [
  'Engine',
  'Transmission',
  'Clutch, brakes and steering',
  'Hydraulics and power take-off',
  'Tyres',
  'Battery and electrical',
  'Other hardware',
] as const;

export const SPEC_FIELDS: readonly SpecField[] = [
  { key: 'engineType', label: 'Engine type', group: 'Engine', type: 'text' },
  { key: 'cylinders', label: 'Cylinders', group: 'Engine', type: 'int', min: 1, max: 12 },
  { key: 'displacementCc', label: 'Displacement', group: 'Engine', type: 'int', unit: 'cc', min: 1, max: 20000 },
  { key: 'aspiration', label: 'Aspiration', group: 'Engine', type: 'text' },
  { key: 'coolingSystem', label: 'Cooling', group: 'Engine', type: 'text' },
  { key: 'engineHp', label: 'Engine power', group: 'Engine', type: 'decimal', unit: 'hp', min: 0.1, max: 500 },
  { key: 'ptoHp', label: 'PTO power', group: 'Engine', type: 'decimal', unit: 'hp', min: 0.1, max: 500 },
  { key: 'ratedRpm', label: 'Rated engine speed', group: 'Engine', type: 'int', unit: 'rpm', min: 500, max: 6000 },
  { key: 'maxTorqueNm', label: 'Maximum torque', group: 'Engine', type: 'int', unit: 'Nm', min: 1, max: 2000 },
  { key: 'fuelTankLitres', label: 'Fuel tank', group: 'Engine', type: 'int', unit: 'L', min: 1, max: 500 },
  { key: 'airFilter', label: 'Air filter', group: 'Engine', type: 'text' },

  { key: 'transmissionType', label: 'Transmission type', group: 'Transmission', type: 'text' },
  { key: 'gearbox', label: 'Gearbox', group: 'Transmission', type: 'text' },
  { key: 'forwardGears', label: 'Forward gears', group: 'Transmission', type: 'int', min: 1, max: 40 },
  { key: 'reverseGears', label: 'Reverse gears', group: 'Transmission', type: 'int', min: 0, max: 40 },

  { key: 'clutch', label: 'Clutch', group: 'Clutch, brakes and steering', type: 'text' },
  { key: 'brakes', label: 'Brakes', group: 'Clutch, brakes and steering', type: 'text' },
  { key: 'steering', label: 'Steering', group: 'Clutch, brakes and steering', type: 'text' },

  { key: 'liftCapacityKg', label: 'Hydraulic lift capacity', group: 'Hydraulics and power take-off', type: 'int', unit: 'kg', min: 1, max: 10000 },
  { key: 'hydraulics', label: 'Hydraulic system', group: 'Hydraulics and power take-off', type: 'text' },
  { key: 'ptoType', label: 'PTO', group: 'Hydraulics and power take-off', type: 'text' },

  { key: 'frontTyre', label: 'Front tyres', group: 'Tyres', type: 'text' },
  { key: 'rearTyre', label: 'Rear tyres', group: 'Tyres', type: 'text' },

  { key: 'batteryVoltage', label: 'Battery voltage', group: 'Battery and electrical', type: 'int', unit: 'V', min: 1, max: 48 },
  { key: 'batteryCapacityAh', label: 'Battery capacity', group: 'Battery and electrical', type: 'int', unit: 'Ah', min: 1, max: 500 },
  { key: 'electrical', label: 'Electrical system', group: 'Battery and electrical', type: 'text' },

  { key: 'weightKg', label: 'Weight', group: 'Other hardware', type: 'int', unit: 'kg', min: 1, max: 20000 },
  { key: 'wheelbaseMm', label: 'Wheelbase', group: 'Other hardware', type: 'int', unit: 'mm', min: 500, max: 5000 },
  { key: 'groundClearanceMm', label: 'Ground clearance', group: 'Other hardware', type: 'int', unit: 'mm', min: 50, max: 1000 },
];

export interface ExtraSpecRow {
  group: string;
  label: string;
  value: string;
}

/** What an admin may set on a spec, already checked. Every key is optional; null clears a value. */
export type SpecInput = Partial<Record<SpecKey, string | number | null>> & {
  extra?: ExtraSpecRow[] | null;
  source?: string | null;
  /** The page the figures were checked against (https). Required while the specification is verified. */
  sourceUrl?: string | null;
  notes?: string | null;
};

const bad = (field: string, message: string) => ({ field, messages: [message] });

/** An https link with a host, no spaces, at most 500 characters (the same rule the database enforces). */
export function isHttpsUrl(value: string): boolean {
  if (value.length > 500 || /\s/.test(value)) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname.includes('.');
  } catch {
    return false;
  }
}

/** Checks a spec payload (from the admin form or an import file) and returns clean values, or throws 422. */
export function parseSpecInput(raw: unknown): SpecInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new UnprocessableEntityException({ code: 'SPEC_INVALID', message: 'The specification must be an object.', errors: [bad('spec', 'must be an object')] });
  }
  const input = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const errors: { field: string; messages: string[] }[] = [];
  const known = new Set<string>([...SPEC_FIELDS.map((f) => f.key), 'extra', 'source', 'sourceUrl', 'notes', 'isVerified']);

  for (const key of Object.keys(input)) if (!known.has(key)) errors.push(bad(key, 'is not a specification field'));

  for (const f of SPEC_FIELDS) {
    if (!(f.key in input)) continue;
    const v = input[f.key];
    if (v === null || v === '') {
      out[f.key] = null;
      continue;
    }
    if (f.type === 'text') {
      if (typeof v !== 'string') errors.push(bad(f.key, 'must be text'));
      else if (v.trim().length > 200) errors.push(bad(f.key, 'must be at most 200 characters'));
      else out[f.key] = v.trim();
      continue;
    }
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
    if (!Number.isFinite(n)) errors.push(bad(f.key, 'must be a number'));
    else if (f.type === 'int' && !Number.isInteger(n)) errors.push(bad(f.key, 'must be a whole number'));
    else if (f.type === 'decimal' && Math.round(n * 10) !== n * 10 && Math.abs(Math.round(n * 10) / 10 - n) > 1e-9) errors.push(bad(f.key, 'can have at most one decimal place'));
    else if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) errors.push(bad(f.key, `must be between ${f.min} and ${f.max}`));
    else out[f.key] = n;
  }

  for (const key of ['source', 'notes'] as const) {
    if (!(key in input)) continue;
    const v = input[key];
    if (v === null || v === '') out[key] = null;
    else if (typeof v !== 'string') errors.push(bad(key, 'must be text'));
    else if (v.trim().length > (key === 'source' ? 200 : 1000)) errors.push(bad(key, 'is too long'));
    else out[key] = v.trim();
  }

  if ('sourceUrl' in input) {
    const v = input.sourceUrl;
    if (v === null || v === '') out.sourceUrl = null;
    else if (typeof v !== 'string') errors.push(bad('sourceUrl', 'must be a link'));
    else if (!isHttpsUrl(v.trim())) errors.push(bad('sourceUrl', 'must be a full https:// link of at most 500 characters'));
    else out.sourceUrl = v.trim();
  }

  if ('extra' in input) {
    const v = input.extra;
    if (v === null) out.extra = null;
    else if (!Array.isArray(v) || v.length > 40) errors.push(bad('extra', 'must be a list of at most 40 rows'));
    else {
      const rows: ExtraSpecRow[] = [];
      v.forEach((r, i) => {
        const row = r as Record<string, unknown>;
        const ok = (x: unknown, max: number) => typeof x === 'string' && x.trim().length > 0 && x.trim().length <= max;
        if (ok(row?.group, 60) && ok(row?.label, 80) && ok(row?.value, 200)) rows.push({ group: (row.group as string).trim(), label: (row.label as string).trim(), value: (row.value as string).trim() });
        else errors.push(bad(`extra[${i}]`, 'needs a group, a label and a value'));
      });
      out.extra = rows;
    }
  }

  if (errors.length > 0) throw new UnprocessableEntityException({ code: 'SPEC_INVALID', message: 'The specification has problems.', errors });
  return out as SpecInput;
}

/** Converts clean input into columns Prisma accepts (decimals as strings, JSON as JSON, null clearing a column). */
export function specColumns(input: SpecInput): Prisma.TractorSpecUncheckedUpdateInput {
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'extra') data.extra = value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
    else data[key] = value;
  }
  return data as Prisma.TractorSpecUncheckedUpdateInput;
}


const number = (n: number): string => n.toLocaleString('en-IN');

function show(f: SpecField, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = typeof value === 'string' ? value : (value as { toString(): string }).toString(); // a Prisma.Decimal prints its digits
  const shown = f.type === 'text' ? text : f.type === 'decimal' ? String(Number(text)) : number(Number(text));
  return f.unit ? `${shown} ${f.unit}` : shown;
}

export interface SpecGroupView {
  title: string;
  rows: { label: string; value: string }[];
}

/** A spec as grouped, labelled rows ready to print. Unknown values are left out, not shown as zero or dashes. */
export function specGroups(spec: TractorSpec | null): SpecGroupView[] {
  if (!spec) return [];
  const groups = new Map<string, { label: string; value: string }[]>(GROUP_ORDER.map((g) => [g, []]));
  for (const f of SPEC_FIELDS) {
    const v = show(f, spec[f.key]);
    if (v !== null) groups.get(f.group)!.push({ label: f.label, value: v });
  }
  // Battery reads better as one line than as two.
  const battery = groups.get('Battery and electrical')!;
  const volts = battery.findIndex((r) => r.label === 'Battery voltage');
  const amps = battery.findIndex((r) => r.label === 'Battery capacity');
  if (volts >= 0 && amps >= 0) {
    const merged = { label: 'Battery', value: `${battery[volts]!.value}, ${battery[amps]!.value}` };
    groups.set('Battery and electrical', [merged, ...battery.filter((_, i) => i !== volts && i !== amps)]);
  }
  const extra = Array.isArray(spec.extra) ? (spec.extra as unknown as ExtraSpecRow[]) : [];
  for (const row of extra) {
    if (!groups.has(row.group)) groups.set(row.group, []);
    groups.get(row.group)!.push({ label: row.label, value: row.value });
  }
  return [...groups.entries()].filter(([, rows]) => rows.length > 0).map(([title, rows]) => ({ title, rows }));
}

/** The raw spec for the admin editor: every field, plus the verification state. */
export function specRaw(spec: TractorSpec | null) {
  if (!spec) return null;
  const out: Record<string, unknown> = {};
  for (const f of SPEC_FIELDS) {
    const v = spec[f.key];
    out[f.key] = v === null || v === undefined ? null : typeof v === 'string' ? v : Number((v as { toString(): string }).toString());
  }
  return { ...out, extra: spec.extra ?? [], source: spec.source, sourceUrl: spec.sourceUrl, notes: spec.notes, isVerified: spec.isVerified, verifiedAt: spec.verifiedAt?.toISOString() ?? null };
}
