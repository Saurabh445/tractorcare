/**
 * Reference data the platform needs on day one. Everything here is editable by an admin afterwards, and the seed
 * never overwrites an edit (see seed.ts). Items that stand in for a business decision are flagged provisional;
 * the full list with the questions to answer lives in docs/PLACEHOLDERS.md.
 *
 * Deliberately NOT seeded (no business default is invented): prices, tax rates, cancellation windows or fees,
 * reschedule limits, the emergency cap, quote validity, tractor models, users, payments.
 */

/** The 13 service categories from the product brief, in the brief's order. */
export const SERVICE_CATEGORIES: readonly string[] = [
  'Regular servicing',
  'Engine servicing',
  'Engine repair',
  'Oil change',
  'Filter replacement',
  'Brake repair',
  'Clutch repair',
  'Tyre and wheel services',
  'Battery and electrical repairs',
  'Hydraulic system repair',
  'Washing and cleaning',
  'Transmission and gearbox repair',
  'Other mechanical repairs',
];

/**
 * Starter list of widely used tractor brands (names only: no models, no specifications). The brief did not name
 * brands, so this is a convenience list for the admin to add to or deactivate: confirm it in PLACEHOLDERS.md.
 */
export const TRACTOR_BRANDS: readonly string[] = [
  'Mahindra',
  'Sonalika',
  'Swaraj',
  'TAFE',
  'Massey Ferguson',
  'John Deere',
  'New Holland',
  'Kubota',
  'Eicher',
  'Farmtrac',
  'Powertrac',
  'Force',
  'Preet',
  'Captain',
  'VST Shakti',
  'Indo Farm',
  'Same Deutz-Fahr',
];

export interface TimeSlotSeed {
  label: string;
  /** 24h "HH:MM". */
  start: string;
  end: string;
}

/** Four starting slots. Editable; the admin decides the real working hours. */
export const TIME_SLOTS: readonly TimeSlotSeed[] = [
  { label: 'Morning (8:00 am – 11:00 am)', start: '08:00', end: '11:00' },
  { label: 'Midday (11:00 am – 2:00 pm)', start: '11:00', end: '14:00' },
  { label: 'Afternoon (2:00 pm – 5:00 pm)', start: '14:00', end: '17:00' },
  { label: 'Evening (5:00 pm – 7:00 pm)', start: '17:00', end: '19:00' },
];

export interface SettingSeed {
  key: string;
  value: string | number | boolean;
  description: string;
  provisional: boolean;
}

/** Platform settings the code reads instead of hardcoding. Keys use dotted namespaces. */
export const PLATFORM_SETTINGS: readonly SettingSeed[] = [
  {
    key: 'brand.name',
    value: 'TractorMitra',
    description: 'Product name shown in all three apps and on documents. Temporary working name.',
    provisional: true,
  },
  {
    key: 'dispatch.mode',
    value: 'manual',
    description:
      'manual: every request waits for an admin to pick the mechanic in the dashboard. automatic: nearby mechanics are offered the job (built, switched off). Decided by the owner: manual for the first version.',
    provisional: false,
  },
  {
    key: 'dispatch.offer_ttl_seconds',
    value: 120,
    description: 'How long a mechanic has to accept a job offer before it expires and the next mechanic is tried.',
    provisional: true,
  },
  {
    key: 'dispatch.max_offers',
    value: 5,
    description: 'How many nearby mechanics are offered a job at the same time. First to accept wins.',
    provisional: true,
  },
  {
    key: 'business.utc_offset_minutes',
    value: 330,
    description:
      'Time zone used to turn a booking date and time slot into a moment in time. 330 = UTC+05:30. Provisional: the pilot region is not confirmed.',
    provisional: true,
  },
  {
    key: 'legal.terms_version',
    value: 'draft',
    description:
      'Version label recorded when someone accepts the Terms of Service. No Terms document exists yet; set a real version once it does.',
    provisional: true,
  },
  {
    key: 'legal.privacy_version',
    value: 'draft',
    description:
      'Version label recorded when someone accepts the Privacy Policy. No policy document exists yet; set a real version once it does.',
    provisional: true,
  },
];

/**
 * Starting commission: one GLOBAL rule. Real rules are created by the admin (per category or per mechanic);
 * each booking snapshots the rule it was charged under, so changing this never rewrites history.
 */
export const DEFAULT_COMMISSION = {
  percent: '15',
  appliesTo: 'LABOUR_AND_SERVICE',
  notes: 'Provisional starting value: confirm the commission model with the business.',
} as const;
