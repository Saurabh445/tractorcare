/**
 * The SQL every usage view starts from: one row per registered (not deleted) tractor with what analytics needs, then the
 * admin's filters. All charts are computed in the database from this one filtered set, so they always agree.
 *
 * "Hours known" means the tractor has an hour figure at all: a dated reading, or a figure from before readings were kept
 * (engine_hours > 0 with no date). A tractor never given hours has hours NULL here, never 0, so it does not pull the
 * figures down.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { UsageFiltersDto } from './dto/usage.dto.js';

/**
 * A reporting period and which tractors it selects. These are four different sets and are never mixed up:
 * - registered: tractors added during the period (hours shown are their CURRENT reading);
 * - reading: tractors with at least one counted reading timestamped in the period (hours = the latest reading IN the period);
 * - updated: tractors with at least one counted update in the period, i.e. not just the figure given when the tractor was
 *   added (hours = the latest update in the period);
 * - not_updated: tractors that existed by the end of the period and received no update during it (hours = the latest
 *   counted reading before the period ended; a legacy figure with no date is not used, because its date is unknown).
 */
export interface Period {
  from: Date;
  to: Date;
  basis: 'registered' | 'reading' | 'updated' | 'not_updated';
}

const CURRENT_HOURS = Prisma.sql`(CASE WHEN t.engine_hours_updated_at IS NOT NULL OR t.engine_hours > 0 THEN t.engine_hours END)::float8 AS hours,
      t.engine_hours_updated_at AS hours_at`;

function periodReading(p: Period): Prisma.Sql {
  switch (p.basis) {
    case 'reading': return Prisma.sql`r.reading_at >= ${p.from} AND r.reading_at < ${p.to}`;
    case 'updated': return Prisma.sql`r.origin <> 'REGISTRATION' AND r.reading_at >= ${p.from} AND r.reading_at < ${p.to}`;
    default: return Prisma.sql`r.reading_at < ${p.to}`;
  }
}

/** One row per registered (not deleted) tractor. With a period that is about readings, hours come from that period. */
export function baseCte(p?: Period | null): Prisma.Sql {
  const byPeriod = p && p.basis !== 'registered';
  const hours = byPeriod ? Prisma.sql`pr.hours::float8 AS hours, pr.reading_at AS hours_at` : CURRENT_HOURS;
  const join = byPeriod
    ? Prisma.sql`LEFT JOIN LATERAL (
        SELECT r.hours, r.reading_at FROM tractor_hour_readings r
         WHERE r.tractor_id = t.id AND r.status = 'ACTIVE' AND ${periodReading(p)}
         ORDER BY r.reading_at DESC, r.created_at DESC LIMIT 1
      ) pr ON true`
    : Prisma.empty;
  return Prisma.sql`
  base AS (
    SELECT
      t.id,
      t.customer_id,
      t.created_at,
      t.manufacturing_year,
      t.purchase_year,
      t.registration_number,
      t.location_label,
      t.tractor_model_id,
      COALESCE(b.id::text, 'other:' || lower(NULLIF(trim(t.brand_other), '')), 'other:unknown') AS brand_key,
      COALESCE(b.name, NULLIF(trim(t.brand_other), ''), 'Unknown brand') AS brand,
      COALESCE(m.id::text, 'other:' || lower(NULLIF(trim(t.model_other), '')), 'other:unknown') AS model_key,
      COALESCE(m.name, NULLIF(trim(t.model_other), ''), 'Unknown model') AS model,
      v.id::text AS variant_id,
      v.name AS variant,
      COALESCE(m.horsepower::numeric, s.engine_hp)::float8 AS hp,
      ${hours},
      c.full_name AS customer_name,
      u.phone AS phone,
      u.status::text AS customer_status,
      NULLIF(trim(COALESCE(c.district, sa.district)), '') AS district,
      NULLIF(trim(COALESCE(c.state, sa.state)), '') AS state,
      COALESCE(c.village_town, sa.village_town) AS village,
      (SELECT count(*) FROM tractor_service_records sr WHERE sr.tractor_id = t.id)::int AS service_records,
      (SELECT count(*) FROM bookings bk WHERE bk.tractor_id = t.id AND bk.status = 'COMPLETED')::int AS completed_jobs,
      (SELECT count(*) FROM tractor_hour_readings r WHERE r.tractor_id = t.id AND r.status = 'ACTIVE')::int AS readings,
      EXISTS (SELECT 1 FROM tractor_hour_readings r WHERE r.tractor_id = t.id AND r.status = 'ACTIVE' AND r.flag_reason IS NOT NULL AND r.reviewed_at IS NULL) AS flagged,
      (SELECT r.verification::text FROM tractor_hour_readings r WHERE r.tractor_id = t.id AND r.status = 'ACTIVE' ORDER BY r.reading_at DESC, r.created_at DESC LIMIT 1) AS latest_verification,
      GREATEST(
        (SELECT max(sr.performed_on)::timestamptz FROM tractor_service_records sr WHERE sr.tractor_id = t.id),
        (SELECT max(j.completed_at) FROM job_records j JOIN bookings bk ON bk.id = j.booking_id WHERE bk.tractor_id = t.id AND bk.status = 'COMPLETED')
      ) AS last_service_at
    FROM tractors t
    JOIN customers c ON c.id = t.customer_id
    JOIN users u ON u.id = c.user_id
    LEFT JOIN tractor_models m ON m.id = t.tractor_model_id
    LEFT JOIN tractor_brands b ON b.id = m.brand_id
    LEFT JOIN tractor_variants v ON v.id = t.tractor_variant_id
    LEFT JOIN tractor_specs s ON s.variant_id = t.tractor_variant_id
    LEFT JOIN LATERAL (
      SELECT a.district, a.state, a.village_town FROM saved_addresses a WHERE a.user_id = c.user_id AND a.is_selected LIMIT 1
    ) sa ON true
    ${join}
    WHERE t.deleted_at IS NULL AND c.deleted_at IS NULL
  )`;
}

export const BASE_CTE = baseCte();

/** `day` as the start of that day in the business time zone, as an instant. */
export const dayStart = (day: string, offsetMinutes: number) => new Date(Date.parse(`${day}T00:00:00Z`) - offsetMinutes * 60_000);
export const dayAfter = (day: string, offsetMinutes: number) => new Date(dayStart(day, offsetMinutes).getTime() + 86_400_000);

/** The period the filters ask for, or null. A basis needs both dates, in order (checked here, so every view agrees). */
export function periodOf(f: UsageFiltersDto, offsetMinutes: number): Period | null {
  if (!f.periodBasis && !f.periodFrom && !f.periodTo) return null;
  if (!f.periodFrom || !f.periodTo) throw new BadRequestException({ code: 'PERIOD_INCOMPLETE', message: 'Choose both the first and the last day of the period.' });
  if (f.periodFrom > f.periodTo) throw new BadRequestException({ code: 'PERIOD_REVERSED', message: 'The period ends before it starts.' });
  if (!f.periodBasis) return null; // dates alone are used by the period summary, which counts every basis
  return { from: dayStart(f.periodFrom, offsetMinutes), to: dayAfter(f.periodTo, offsetMinutes), basis: f.periodBasis };
}

/** The WHERE conditions for the filters (an empty list means "every tractor"). */
export function filterConditions(f: UsageFiltersDto, ctx: { staleAfterDays: number; offsetMinutes: number; now: Date }): Prisma.Sql[] {
  const w: Prisma.Sql[] = [];
  if (f.brand?.length) w.push(Prisma.sql`brand_key IN (${Prisma.join(f.brand.map((k) => k.toLowerCase().startsWith('other:') ? k.toLowerCase() : k))})`);
  if (f.model?.length) w.push(Prisma.sql`model_key IN (${Prisma.join(f.model.map((k) => k.toLowerCase().startsWith('other:') ? k.toLowerCase() : k))})`);
  if (f.variant?.length) w.push(Prisma.sql`variant_id IN (${Prisma.join(f.variant)})`);
  if (f.hpMin !== undefined) w.push(Prisma.sql`hp >= ${f.hpMin}`);
  if (f.hpMax !== undefined) w.push(Prisma.sql`hp <= ${f.hpMax}`);
  if (f.madeFrom !== undefined) w.push(Prisma.sql`manufacturing_year >= ${f.madeFrom}`);
  if (f.madeTo !== undefined) w.push(Prisma.sql`manufacturing_year <= ${f.madeTo}`);
  if (f.boughtFrom !== undefined) w.push(Prisma.sql`purchase_year >= ${f.boughtFrom}`);
  if (f.boughtTo !== undefined) w.push(Prisma.sql`purchase_year <= ${f.boughtTo}`);
  if (f.hoursMin !== undefined) w.push(Prisma.sql`hours >= ${f.hoursMin}`);
  if (f.hoursMax !== undefined) w.push(Prisma.sql`hours < ${f.hoursMax}`);
  if (f.state) w.push(f.state === '(unknown)' ? Prisma.sql`state IS NULL` : Prisma.sql`lower(state) = lower(${f.state})`);
  if (f.district) w.push(f.district === '(unknown)' ? Prisma.sql`district IS NULL` : Prisma.sql`lower(district) = lower(${f.district})`);
  if (f.registeredFrom) w.push(Prisma.sql`created_at >= ${dayStart(f.registeredFrom, ctx.offsetMinutes)}`);
  if (f.registeredTo) w.push(Prisma.sql`created_at < ${dayAfter(f.registeredTo, ctx.offsetMinutes)}`);
  if (f.readingFrom) w.push(Prisma.sql`hours_at >= ${dayStart(f.readingFrom, ctx.offsetMinutes)}`);
  if (f.readingTo) w.push(Prisma.sql`hours_at < ${dayAfter(f.readingTo, ctx.offsetMinutes)}`);
  if (f.service === 'serviced') w.push(Prisma.sql`(service_records > 0 OR completed_jobs > 0)`);
  if (f.service === 'never') w.push(Prisma.sql`(service_records = 0 AND completed_jobs = 0)`);
  if (f.customer === 'active') w.push(Prisma.sql`customer_status = 'ACTIVE'`);
  if (f.customer === 'suspended') w.push(Prisma.sql`customer_status <> 'ACTIVE'`);
  const staleBefore = new Date(ctx.now.getTime() - ctx.staleAfterDays * 86_400_000);
  switch (f.reading) {
    case 'with': w.push(Prisma.sql`hours IS NOT NULL`); break;
    case 'none': w.push(Prisma.sql`hours IS NULL`); break;
    case 'current': w.push(Prisma.sql`hours IS NOT NULL AND hours_at >= ${staleBefore}`); break;
    case 'stale': w.push(Prisma.sql`hours IS NOT NULL AND (hours_at IS NULL OR hours_at < ${staleBefore})`); break;
    case 'flagged': w.push(Prisma.sql`flagged`); break;
    case 'verified': w.push(Prisma.sql`latest_verification = 'VERIFIED'`); break;
  }
  const p = periodOf(f, ctx.offsetMinutes);
  if (p) {
    switch (p.basis) {
      case 'registered': w.push(Prisma.sql`created_at >= ${p.from} AND created_at < ${p.to}`); break;
      case 'reading':
      case 'updated': w.push(Prisma.sql`hours IS NOT NULL`); break; // hours are null unless such a reading is in the period
      case 'not_updated':
        w.push(Prisma.sql`created_at < ${p.to} AND NOT EXISTS (
          SELECT 1 FROM tractor_hour_readings r WHERE r.tractor_id = base.id AND r.status = 'ACTIVE'
             AND r.origin <> 'REGISTRATION' AND r.reading_at >= ${p.from} AND r.reading_at < ${p.to})`);
        break;
    }
  }
  return w;
}

/** `WITH base AS (...), f AS (filtered)`: put a SELECT after it. */
export function filteredCte(f: UsageFiltersDto, ctx: { staleAfterDays: number; offsetMinutes: number; now: Date }, extra: Prisma.Sql[] = []): Prisma.Sql {
  const w = [...filterConditions(f, ctx), ...extra];
  const where = w.length ? Prisma.sql`WHERE ${Prisma.join(w, ' AND ')}` : Prisma.empty;
  return Prisma.sql`WITH ${baseCte(periodOf(f, ctx.offsetMinutes))}, f AS (SELECT * FROM base ${where})`;
}

/** `CASE WHEN x < b1 THEN 0 WHEN x < b2 THEN 1 ... ELSE n END`: the range index of x for ascending bounds. */
export function bucketSql(column: Prisma.Sql, bounds: number[]): Prisma.Sql {
  // Written as literals, not parameters (a parameter inside CASE is typed as text). Only finite numbers get here: the
  // bounds come from parseBoundaries and the indexes are loop counters, so this cannot inject anything.
  const lit = (n: number) => {
    if (!Number.isFinite(n)) throw new Error(`Not a number: ${n}`);
    return Prisma.raw(String(n));
  };
  if (bounds.length === 0) return Prisma.sql`0`;
  const whens = bounds.map((b, i) => Prisma.sql`WHEN ${column} < ${lit(b)} THEN ${lit(i)}`);
  return Prisma.sql`CASE ${Prisma.join(whens, ' ')} ELSE ${lit(bounds.length)} END`;
}

/** count / spread of hours for one grouping, computed in the database. */
export const STATS_COLUMNS = Prisma.sql`
  count(*)::int AS tractors,
  count(hours)::int AS with_hours,
  min(hours)::float8 AS min,
  percentile_cont(0.25) WITHIN GROUP (ORDER BY hours)::float8 AS q1,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY hours)::float8 AS median,
  percentile_cont(0.75) WITHIN GROUP (ORDER BY hours)::float8 AS q3,
  max(hours)::float8 AS max,
  avg(hours)::float8 AS mean,
  COALESCE(sum(hours), 0)::float8 AS total`;

export interface StatsRow {
  key: string;
  label: string;
  tractors: number;
  with_hours: number;
  min: number | null;
  q1: number | null;
  median: number | null;
  q3: number | null;
  max: number | null;
  mean: number | null;
  total: number;
}

const r1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
export const statsView = (s: StatsRow) => ({
  key: s.key,
  label: s.label,
  tractors: s.tractors,
  withHours: s.with_hours,
  min: r1(s.min),
  q1: r1(s.q1),
  median: r1(s.median),
  q3: r1(s.q3),
  max: r1(s.max),
  mean: r1(s.mean),
  total: r1(s.total) ?? 0,
});
export type StatsView = ReturnType<typeof statsView>;
