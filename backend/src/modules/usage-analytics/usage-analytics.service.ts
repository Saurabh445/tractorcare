import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { SettingsService } from '../platform-settings/settings.service.js';
import { correctReading, readingView, usageSettings, verifyReading, voidReading } from '../tractor-intelligence/hour-readings.js';
import { rangeLabels, ratePerDay } from '../tractor-intelligence/hour-rules.js';
import { IntelligenceService } from '../tractor-intelligence/intelligence.service.js';
import type { Reminder } from '../tractor-intelligence/reminders.js';
import type { UsageFiltersDto, UsageTractorsQueryDto, UsageTrendsQueryDto } from './dto/usage.dto.js';
import { BASE_CTE, bucketSql, dayAfter, dayStart, filteredCte, periodOf, STATS_COLUMNS, statsView, type StatsRow } from './usage-sql.js';

const DAY_MS = 86_400_000;
/** At most this many tractors get a full maintenance calculation per request (each needs its own profile). */
const MAINTENANCE_CAP = 300;
/** The scatter chart draws at most this many points; the response says when there were more. */
const POINTS_CAP = 5000;
/** "Select every matching tractor" returns at most this many: the same ceiling the notification audience accepts. */
export const SELECT_ALL_CAP = 5000;
/** A gap shorter than this between two readings gives no meaningful "hours a day". */
const MIN_INTERVAL_DAYS = 1;

const r1 = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

async function pool<T, R>(items: T[], size: number, run: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await run(items[i]!);
    }
  }));
  return out;
}

interface TableRow {
  id: string;
  brand_key: string;
  brand: string;
  model_key: string;
  model: string;
  variant: string | null;
  hp: number | null;
  hours: number | null;
  hours_at: Date | null;
  manufacturing_year: number | null;
  purchase_year: number | null;
  registration_number: string | null;
  created_at: Date;
  customer_id: string;
  customer_name: string;
  phone: string | null;
  customer_status: string;
  district: string | null;
  state: string | null;
  village: string | null;
  location_label: string | null;
  service_records: number;
  completed_jobs: number;
  readings: number;
  flagged: boolean;
  latest_verification: string | null;
  last_service_at: Date | null;
  total_count?: number;
}

/**
 * Tractor usage analytics for the dashboard: engine hours by brand, model, horsepower, place, service history, parts and
 * time, all computed in the database from real records. Nothing is estimated unless it says so ("estimate" fields come from
 * the difference between two dated readings), and nothing is invented to fill a chart: an empty result is returned as such.
 */
@Injectable()
export class UsageAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly intelligence: IntelligenceService,
    private readonly audit: AuditService,
  ) {}

  private async ctx() {
    const [usage, offsetMinutes] = await Promise.all([usageSettings(this.prisma), this.settings.getInteger('business.utc_offset_minutes')]);
    return { usage, offsetMinutes, staleAfterDays: usage.staleAfterDays, now: new Date() };
  }

  private settingsView(usage: Awaited<ReturnType<typeof usageSettings>>) {
    return {
      hourRanges: usage.hourRanges,
      hourRangeLabels: rangeLabels(usage.hourRanges).map((r) => r.label),
      hpRanges: usage.hpRanges,
      hpRangeLabels: rangeLabels(usage.hpRanges, ' HP').map((r) => r.label),
      staleAfterDays: usage.staleAfterDays,
      warnHoursPerDay: usage.warnHoursPerDay,
      isDefault: usage.isDefault,
    };
  }

  /** When the newest counted reading was taken: the "data as of" time shown on every view. */
  private async latestReadingAt(): Promise<string | null> {
    const r = await this.prisma.tractorHourReading.findFirst({ where: { status: 'ACTIVE' }, orderBy: { readingAt: 'desc' }, select: { readingAt: true } });
    return iso(r?.readingAt);
  }

  // ------------------------------------------------------------------------------------------------------- options

  /** What the filters can offer: only values that occur on registered tractors. */
  async options() {
    const c = await this.ctx();
    const q = <T>(sql: Prisma.Sql) => this.prisma.$queryRaw<T[]>(Prisma.sql`WITH ${BASE_CTE} ${sql}`);
    const [brands, models, variants, places, years] = await Promise.all([
      q<{ key: string; label: string; n: number }>(Prisma.sql`SELECT brand_key AS key, brand AS label, count(*)::int AS n FROM base GROUP BY 1, 2 ORDER BY n DESC, label`),
      q<{ key: string; label: string; brand_key: string; n: number }>(Prisma.sql`SELECT model_key AS key, model AS label, brand_key, count(*)::int AS n FROM base GROUP BY 1, 2, 3 ORDER BY label`),
      q<{ key: string; label: string; model_key: string; n: number }>(Prisma.sql`SELECT variant_id AS key, variant AS label, model_key, count(*)::int AS n FROM base WHERE variant_id IS NOT NULL GROUP BY 1, 2, 3 ORDER BY label`),
      q<{ state: string | null; district: string | null; n: number }>(Prisma.sql`SELECT state, district, count(*)::int AS n FROM base GROUP BY 1, 2 ORDER BY state NULLS LAST, district NULLS LAST`),
      q<{ made_min: number | null; made_max: number | null; bought_min: number | null; bought_max: number | null; hp_min: number | null; hp_max: number | null }>(
        Prisma.sql`SELECT min(manufacturing_year) AS made_min, max(manufacturing_year) AS made_max, min(purchase_year) AS bought_min, max(purchase_year) AS bought_max, min(hp)::float8 AS hp_min, max(hp)::float8 AS hp_max FROM base`,
      ),
    ]);
    return {
      brands: brands.map((b) => ({ key: b.key, label: b.label, tractors: b.n })),
      models: models.map((m) => ({ key: m.key, label: m.label, brandKey: m.brand_key, tractors: m.n })),
      variants: variants.map((v) => ({ key: v.key, label: v.label, modelKey: v.model_key, tractors: v.n })),
      states: [...new Set(places.map((p) => p.state ?? '(unknown)'))],
      districts: places.map((p) => ({ state: p.state ?? '(unknown)', district: p.district ?? '(unknown)', tractors: p.n })),
      years: years[0] ?? null,
      settings: this.settingsView(c.usage),
      latestReadingAt: await this.latestReadingAt(),
    };
  }

  // ------------------------------------------------------------------------------------------------------ overview

  async overview(f: UsageFiltersDto, withPeople = false) {
    const c = await this.ctx();
    const cte = filteredCte(f, c);
    const staleBefore = new Date(c.now.getTime() - c.staleAfterDays * DAY_MS);
    const q = <T>(sql: Prisma.Sql) => this.prisma.$queryRaw<T[]>(Prisma.sql`${cte} ${sql}`);
    const hourIdx = bucketSql(Prisma.sql`hours`, c.usage.hourRanges);
    const hpIdx = bucketSql(Prisma.sql`hp`, c.usage.hpRanges);
    const days = Prisma.sql`(extract(epoch FROM (${c.now}::timestamptz - hours_at)) / 86400)`;

    const [kpiRows, points, brands, models, hp, ranges, geo, fresh] = await Promise.all([
      q<{ tractors: number; brands: number; with_hours: number; total_hours: number; current: number; stale: number; no_hours: number; flagged: number; updated_7d: number; updated_30d: number; undated: number }>(Prisma.sql`
        SELECT count(*)::int AS tractors, count(DISTINCT brand_key)::int AS brands, count(hours)::int AS with_hours,
               COALESCE(sum(hours), 0)::float8 AS total_hours,
               count(*) FILTER (WHERE hours IS NOT NULL AND hours_at >= ${staleBefore})::int AS current,
               count(*) FILTER (WHERE hours IS NOT NULL AND (hours_at IS NULL OR hours_at < ${staleBefore}))::int AS stale,
               count(*) FILTER (WHERE hours IS NOT NULL AND hours_at IS NULL)::int AS undated,
               count(*) FILTER (WHERE hours IS NULL)::int AS no_hours,
               count(*) FILTER (WHERE flagged)::int AS flagged,
               count(*) FILTER (WHERE hours_at >= ${new Date(c.now.getTime() - 7 * DAY_MS)})::int AS updated_7d,
               count(*) FILTER (WHERE hours_at >= ${new Date(c.now.getTime() - 30 * DAY_MS)})::int AS updated_30d
          FROM f`),
      q<{ id: string; brand_key: string; brand: string; model: string; variant: string | null; hp: number | null; hours: number; hours_at: Date | null; flagged: boolean; readings: number; latest_verification: string | null; customer_name: string; registration_number: string | null; district: string | null; state: string | null; village: string | null }>(Prisma.sql`
        SELECT id, brand_key, brand, model, variant, hp::float8 AS hp, hours::float8 AS hours, hours_at, flagged, readings, latest_verification,
               customer_name, registration_number, district, state, village
          FROM f WHERE hours IS NOT NULL ORDER BY hours, id LIMIT ${POINTS_CAP + 1}`),
      q<StatsRow>(Prisma.sql`SELECT brand_key AS key, brand AS label, ${STATS_COLUMNS} FROM f GROUP BY 1, 2 ORDER BY tractors DESC, label`),
      q<StatsRow & { brand_key: string }>(Prisma.sql`SELECT model_key AS key, brand || ' ' || model AS label, brand_key, ${STATS_COLUMNS} FROM f GROUP BY model_key, brand, model, brand_key ORDER BY tractors DESC, label LIMIT 25`),
      q<StatsRow>(Prisma.sql`SELECT (CASE WHEN hp IS NULL THEN -1 ELSE ${hpIdx} END)::text AS key, '' AS label, ${STATS_COLUMNS} FROM f GROUP BY 1 ORDER BY 1`),
      q<{ idx: number; brand_key: string; n: number }>(Prisma.sql`SELECT ${hourIdx} AS idx, brand_key, count(*)::int AS n FROM f WHERE hours IS NOT NULL GROUP BY 1, 2`),
      q<StatsRow & { state: string }>(Prisma.sql`SELECT COALESCE(district, '(unknown)') AS key, COALESCE(district, '(unknown)') AS label, COALESCE(state, '(unknown)') AS state, ${STATS_COLUMNS} FROM f GROUP BY district, state ORDER BY tractors DESC, label LIMIT 100`),
      q<{ bucket: string; n: number }>(Prisma.sql`
        SELECT CASE WHEN hours IS NULL THEN 'none' WHEN hours_at IS NULL THEN 'undated'
                    WHEN ${days} <= 7 THEN 'd7' WHEN ${days} <= 30 THEN 'd30' WHEN ${days} <= 90 THEN 'd90'
                    WHEN ${days} <= 180 THEN 'd180' WHEN ${days} <= 365 THEN 'd365' ELSE 'older' END AS bucket,
               count(*)::int AS n
          FROM f GROUP BY 1`),
    ]);
    const k = kpiRows[0]!;
    const labels = rangeLabels(c.usage.hourRanges);
    const hpLabels = rangeLabels(c.usage.hpRanges, ' HP');
    const brandOrder = brands.map((b) => b.key);
    const states = new Map<string, StatsRow[]>();
    for (const g of geo) states.set(g.state, [...(states.get(g.state) ?? []), g]);
    return {
      generatedAt: c.now.toISOString(),
      latestReadingAt: await this.latestReadingAt(),
      settings: this.settingsView(c.usage),
      kpis: {
        tractors: k.tractors,
        brands: k.brands,
        withHours: k.with_hours,
        noHours: k.no_hours,
        totalHours: r1(k.total_hours) ?? 0,
        current: k.current,
        stale: k.stale,
        undated: k.undated,
        flagged: k.flagged,
        updated7d: k.updated_7d,
        updated30d: k.updated_30d,
      },
      points: points.slice(0, POINTS_CAP).map((p) => ({
        id: p.id,
        brandKey: p.brand_key,
        brand: p.brand,
        model: p.model,
        variant: p.variant,
        hp: r1(p.hp),
        hours: r1(p.hours)!,
        hoursAt: iso(p.hours_at),
        stale: p.hours_at === null || p.hours_at < staleBefore,
        flagged: p.flagged,
        readings: p.readings,
        verified: p.latest_verification === 'VERIFIED',
        // Names and places only for admins who may see customers (the aggregate charts need reports.view alone).
        ...(withPeople ? { owner: p.customer_name, registration: p.registration_number, place: [p.village, p.district, p.state].filter(Boolean).join(', ') || null } : {}),
      })),
      period: f.periodBasis ? { from: f.periodFrom!, to: f.periodTo!, basis: f.periodBasis } : null,
      pointsTruncated: points.length > POINTS_CAP,
      brands: brands.map(statsView),
      models: models.map((m) => ({ ...statsView(m), brandKey: m.brand_key })),
      hp: hp.map((h) => ({ ...statsView(h), label: h.key === '-1' ? 'HP not known' : hpLabels[Number(h.key)]!.label })),
      ranges: labels.map((r, i) => {
        const byBrand: Record<string, number> = {};
        for (const row of ranges) if (row.idx === i) byBrand[row.brand_key] = row.n;
        return { label: r.label, min: r.min, max: r.max, total: Object.values(byBrand).reduce((a, b) => a + b, 0), byBrand };
      }),
      brandOrder,
      geography: [...states.entries()].map(([state, rows]) => ({
        state,
        tractors: rows.reduce((a, r) => a + r.tractors, 0),
        districts: rows.map(statsView),
      })).sort((a, b) => b.tractors - a.tractors),
      freshness: ['d7', 'd30', 'd90', 'd180', 'd365', 'older', 'undated', 'none'].map((b) => ({ bucket: b, tractors: fresh.find((x) => x.bucket === b)?.n ?? 0 })),
    };
  }

  // ------------------------------------------------------------------------------------- service, parts, maintenance

  async service(f: UsageFiltersDto) {
    const c = await this.ctx();
    const cte = filteredCte(f, c);
    const q = <T>(sql: Prisma.Sql) => this.prisma.$queryRaw<T[]>(Prisma.sql`${cte} ${sql}`);
    const srIdx = bucketSql(Prisma.sql`sr.engine_hours`, c.usage.hourRanges);
    const hourIdx = bucketSql(Prisma.sql`hours`, c.usage.hourRanges);
    const partIdx = bucketSql(Prisma.sql`p.hours`, c.usage.hourRanges);

    const [byTask, noHoursRecords, rangeJobs, jobPoints, parts] = await Promise.all([
      q<{ idx: number; task: string; n: number }>(Prisma.sql`
        SELECT ${srIdx} AS idx, COALESCE(sr.task::text, 'OTHER') AS task, count(*)::int AS n
          FROM tractor_service_records sr JOIN f ON f.id = sr.tractor_id
         WHERE sr.engine_hours IS NOT NULL GROUP BY 1, 2`),
      q<{ n: number }>(Prisma.sql`SELECT count(*)::int AS n FROM tractor_service_records sr JOIN f ON f.id = sr.tractor_id WHERE sr.engine_hours IS NULL`),
      q<{ idx: number; tractors: number; jobs: number; serviced: number; records: number }>(Prisma.sql`
        SELECT ${hourIdx} AS idx, count(*)::int AS tractors, COALESCE(sum(completed_jobs), 0)::int AS jobs,
               count(*) FILTER (WHERE completed_jobs > 0 OR service_records > 0)::int AS serviced, COALESCE(sum(service_records), 0)::int AS records
          FROM f WHERE hours IS NOT NULL GROUP BY 1`),
      q<{ id: string; brand_key: string; brand: string; model: string; hours: number; completed_jobs: number; service_records: number }>(Prisma.sql`
        SELECT id, brand_key, brand, model, hours::float8 AS hours, completed_jobs, service_records FROM f WHERE hours IS NOT NULL ORDER BY hours LIMIT ${POINTS_CAP}`),
      // Parts fitted at a job (INSTALLED) or put forward for one (proposed / approved, not yet fitted), plus parts entered by
      // hand in a tractor's service history. Hours: the meter at the job, else the last reading before the part was added.
      q<{ idx: number | null; part: string; part_no: string | null; kind: string; n: number }>(Prisma.sql`
        , p AS (
          SELECT COALESCE(sp.name, pu.name_snapshot) AS part, sp.part_number AS part_no,
                 CASE WHEN pu.status = 'INSTALLED' THEN 'REPLACED' ELSE 'REQUESTED' END AS kind,
                 COALESCE(j.engine_hours_at_service,
                          (SELECT r.hours FROM tractor_hour_readings r WHERE r.tractor_id = b.tractor_id AND r.status = 'ACTIVE' AND r.reading_at <= pu.created_at
                            ORDER BY r.reading_at DESC LIMIT 1)) AS hours
            FROM parts_usage pu
            JOIN job_records j ON j.id = pu.job_record_id
            JOIN bookings b ON b.id = j.booking_id
            JOIN f ON f.id = b.tractor_id
            LEFT JOIN spare_parts sp ON sp.id = pu.spare_part_id
           WHERE pu.status <> 'REJECTED'
          UNION ALL
          SELECT COALESCE(sp.name, sr.description), COALESCE(sp.part_number, sr.part_number), 'REPLACED', sr.engine_hours
            FROM tractor_service_records sr
            JOIN f ON f.id = sr.tractor_id
            LEFT JOIN spare_parts sp ON sp.id = sr.spare_part_id
           WHERE sr.booking_id IS NULL AND (sr.spare_part_id IS NOT NULL OR sr.part_number IS NOT NULL)
        )
        SELECT CASE WHEN p.hours IS NULL THEN NULL ELSE ${partIdx} END AS idx, p.part, p.part_no, p.kind, count(*)::int AS n
          FROM p GROUP BY 1, 2, 3, 4`),
    ]);

    const labels = rangeLabels(c.usage.hourRanges);
    const tasks = [...new Set(byTask.map((t) => t.task))];
    const partKey = (p: { part: string; part_no: string | null }) => `${p.part}|${p.part_no ?? ''}`;
    const partTotals = new Map<string, { part: string; partNumber: string | null; replaced: number; requested: number; byRange: Record<string, { replaced: number; requested: number }> }>();
    for (const p of parts) {
      const key = partKey(p);
      const e = partTotals.get(key) ?? { part: p.part, partNumber: p.part_no, replaced: 0, requested: 0, byRange: {} };
      const kind = p.kind === 'REPLACED' ? 'replaced' : 'requested';
      e[kind] += p.n;
      const rk = p.idx === null ? 'unknown' : labels[p.idx]!.label;
      e.byRange[rk] = e.byRange[rk] ?? { replaced: 0, requested: 0 };
      e.byRange[rk][kind] += p.n;
      partTotals.set(key, e);
    }

    return {
      generatedAt: c.now.toISOString(),
      settings: this.settingsView(c.usage),
      serviceByRange: labels.map((r, i) => {
        const counts: Record<string, number> = {};
        for (const t of byTask) if (t.idx === i) counts[t.task] = t.n;
        const jobs = rangeJobs.find((x) => x.idx === i);
        return {
          label: r.label,
          records: counts,
          tractors: jobs?.tractors ?? 0,
          serviced: jobs?.serviced ?? 0,
          completedJobs: jobs?.jobs ?? 0,
          serviceRecords: jobs?.records ?? 0,
        };
      }),
      tasks,
      serviceRecordsWithoutHours: noHoursRecords[0]?.n ?? 0,
      jobsVsHours: jobPoints.map((p) => ({ id: p.id, brandKey: p.brand_key, brand: p.brand, model: p.model, hours: r1(p.hours)!, completedJobs: p.completed_jobs, serviceRecords: p.service_records })),
      parts: [...partTotals.values()].sort((a, b) => b.replaced + b.requested - (a.replaced + a.requested)).slice(0, 25),
      partsRangeLabels: [...labels.map((l) => l.label), 'unknown'],
      maintenance: await this.maintenance(cte, c.now),
    };
  }

  /**
   * Due and overdue maintenance from the same reminder rules the apps show (manufacturer intervals from the imported lists,
   * marked unverified where they are). "Due soon" is deliberately not a state (no warning window has been decided); the
   * nearest upcoming jobs are listed with the hours left instead.
   */
  private async maintenance(cte: Prisma.Sql, now: Date) {
    const rows = await this.prisma.$queryRaw<{ id: string; brand: string; model: string; hours: number; n: number }[]>(Prisma.sql`
      ${cte} SELECT id, brand, model, hours::float8 AS hours, count(*) OVER ()::int AS n FROM f
       WHERE hours IS NOT NULL AND tractor_model_id IS NOT NULL ORDER BY hours DESC LIMIT ${MAINTENANCE_CAP}`);
    const eligible = rows[0]?.n ?? 0;
    const profiles = await pool(rows, 4, async (t) => {
      try {
        return { t, reminders: (await this.intelligence.profileForTractor(this.prisma, t.id)).maintenance.reminders };
      } catch {
        return { t, reminders: [] as Reminder[] };
      }
    });
    const byTask = new Map<string, { task: string; label: string; ok: number; due: number; overdue: number; noHistory: number; noHours: number; unverifiedRules: number }>();
    const due: { tractorId: string; brand: string; model: string; hours: number; task: string; label: string; status: string; dueAtHours: number | null; hoursRemaining: number | null; dueOn: string | null; verified: boolean }[] = [];
    const upcoming: typeof due = [];
    for (const { t, reminders } of profiles) {
      for (const r of reminders) {
        const e = byTask.get(r.task) ?? { task: r.task, label: r.label, ok: 0, due: 0, overdue: 0, noHistory: 0, noHours: 0, unverifiedRules: 0 };
        if (r.status === 'OK') e.ok++;
        else if (r.status === 'DUE') e.due++;
        else if (r.status === 'OVERDUE') e.overdue++;
        else if (r.status === 'NO_HISTORY') e.noHistory++;
        else e.noHours++;
        if (!r.verified) e.unverifiedRules++;
        byTask.set(r.task, e);
        const item = { tractorId: t.id, brand: t.brand, model: t.model, hours: r1(t.hours)!, task: r.task, label: r.label, status: r.status, dueAtHours: r.dueAtHours, hoursRemaining: r1(r.hoursRemaining), dueOn: r.dueOn, verified: Boolean(r.verified) };
        if (r.status === 'DUE' || r.status === 'OVERDUE') due.push(item);
        else if (r.status === 'OK' && r.hoursRemaining !== null) upcoming.push(item);
      }
    }
    due.sort((a, b) => (a.status === b.status ? (a.hoursRemaining ?? 0) - (b.hoursRemaining ?? 0) : a.status === 'OVERDUE' ? -1 : 1));
    upcoming.sort((a, b) => (a.hoursRemaining ?? 0) - (b.hoursRemaining ?? 0));
    return {
      computedAt: now.toISOString(),
      tractorsChecked: rows.length,
      tractorsEligible: eligible,
      tractorsWithDue: new Set(due.map((d) => d.tractorId)).size,
      // Every tractor with a job due or overdue (not just the first 100 listed), so the dashboard can count each tractor once.
      dueTractorIds: [...new Set(due.map((d) => d.tractorId))],
      byTask: [...byTask.values()],
      due: due.slice(0, 100),
      upcoming: upcoming.slice(0, 20),
    };
  }

  // ------------------------------------------------------------------------------------------------------- trends

  async trends(qd: UsageTrendsQueryDto) {
    const c = await this.ctx();
    const cte = filteredCte(qd, c);
    const gran = qd.granularity ?? 'week';
    const shift = Prisma.sql`make_interval(mins => ${c.offsetMinutes})`;
    const from = dayStart(qd.from, c.offsetMinutes);
    const to = new Date(dayStart(qd.to, c.offsetMinutes).getTime() + DAY_MS);
    // Every counted reading of the filtered tractors, with the one before it (any date), so a difference is always between
    // two real, dated readings.
    const rCte = Prisma.sql`${cte}, r AS (
      SELECT r.tractor_id, r.hours::float8 AS hours, r.reading_at, r.source::text AS source, r.origin::text AS origin, f.brand_key, f.brand, f.model_key, f.brand || ' ' || f.model AS model_label,
             (lag(r.hours) OVER w)::float8 AS prev_hours, lag(r.reading_at) OVER w AS prev_at
        FROM tractor_hour_readings r JOIN f ON f.id = r.tractor_id
       WHERE r.status = 'ACTIVE'
      WINDOW w AS (PARTITION BY r.tractor_id ORDER BY r.reading_at, r.created_at)
    )`;
    const q = <T>(sql: Prisma.Sql) => this.prisma.$queryRaw<T[]>(Prisma.sql`${rCte} ${sql}`);
    const period = Prisma.sql`to_char(date_trunc(${gran}, r.reading_at + ${shift}), 'YYYY-MM-DD')`;
    const summary = (a: Date, b: Date) =>
      q<{ readings: number; tractors: number; customer: number; mechanic: number; admin: number; increase: number; intervals: number }>(Prisma.sql`
        SELECT count(*)::int AS readings, count(DISTINCT r.tractor_id)::int AS tractors,
               count(*) FILTER (WHERE r.source = 'CUSTOMER')::int AS customer, count(*) FILTER (WHERE r.source = 'MECHANIC')::int AS mechanic,
               count(*) FILTER (WHERE r.source = 'ADMIN')::int AS admin,
               COALESCE(sum(r.hours - r.prev_hours) FILTER (WHERE r.prev_hours IS NOT NULL), 0)::float8 AS increase,
               count(*) FILTER (WHERE r.prev_hours IS NOT NULL)::int AS intervals
          FROM r WHERE r.reading_at >= ${a} AND r.reading_at < ${b}`);

    const [periods, byBrand, intervals, comparison, current] = await Promise.all([
      q<{ period: string; readings: number; tractors: number; customer: number; mechanic: number; admin: number; increase: number }>(Prisma.sql`
        SELECT ${period} AS period, count(*)::int AS readings, count(DISTINCT r.tractor_id)::int AS tractors,
               count(*) FILTER (WHERE r.source = 'CUSTOMER')::int AS customer, count(*) FILTER (WHERE r.source = 'MECHANIC')::int AS mechanic,
               count(*) FILTER (WHERE r.source = 'ADMIN')::int AS admin,
               COALESCE(sum(r.hours - r.prev_hours) FILTER (WHERE r.prev_hours IS NOT NULL), 0)::float8 AS increase
          FROM r WHERE r.reading_at >= ${from} AND r.reading_at < ${to} GROUP BY 1 ORDER BY 1`),
      q<{ period: string; brand_key: string; readings: number; increase: number }>(Prisma.sql`
        SELECT ${period} AS period, r.brand_key, count(*)::int AS readings,
               COALESCE(sum(r.hours - r.prev_hours) FILTER (WHERE r.prev_hours IS NOT NULL), 0)::float8 AS increase
          FROM r WHERE r.reading_at >= ${from} AND r.reading_at < ${to} GROUP BY 1, 2 ORDER BY 1`),
      q<{ tractor_id: string; brand_key: string; brand: string; model_key: string; model_label: string; hours: number; reading_at: Date; prev_hours: number; prev_at: Date }>(Prisma.sql`
        SELECT r.tractor_id, r.brand_key, r.brand, r.model_key, r.model_label, r.hours, r.reading_at, r.prev_hours, r.prev_at
          FROM r WHERE r.prev_hours IS NOT NULL AND r.reading_at >= ${from} AND r.reading_at < ${to} ORDER BY r.tractor_id, r.reading_at`),
      qd.compareFrom && qd.compareTo ? summary(dayStart(qd.compareFrom, c.offsetMinutes), new Date(dayStart(qd.compareTo, c.offsetMinutes).getTime() + DAY_MS)) : Promise.resolve(null),
      summary(from, to),
    ]);

    // Average hours a day between two dated readings at least a day apart: an ESTIMATE of use over that gap, nothing more.
    const rated = intervals
      .map((i) => ({ ...i, rate: ratePerDay(i.prev_hours, i.prev_at, i.hours, i.reading_at, MIN_INTERVAL_DAYS), days: (i.reading_at.getTime() - i.prev_at.getTime()) / DAY_MS }))
      .filter((i) => i.rate !== null) as (typeof intervals[number] & { rate: number; days: number })[];
    const group = (key: (i: (typeof rated)[number]) => string, label: (i: (typeof rated)[number]) => string) => {
      const m = new Map<string, { key: string; label: string; rates: number[]; tractors: Set<string> }>();
      for (const i of rated) {
        const e = m.get(key(i)) ?? { key: key(i), label: label(i), rates: [], tractors: new Set<string>() };
        e.rates.push(i.rate);
        e.tractors.add(i.tractor_id);
        m.set(key(i), e);
      }
      return [...m.values()].map((e) => ({ key: e.key, label: e.label, intervals: e.rates.length, tractors: e.tractors.size, medianHoursPerDay: r1(median(e.rates)) })).sort((a, b) => b.intervals - a.intervals);
    };
    // A tractor whose latest gap ran at a higher daily rate than the gap before it (needs three dated readings).
    const perTractor = new Map<string, (typeof rated)[number][]>();
    for (const i of rated) perTractor.set(i.tractor_id, [...(perTractor.get(i.tractor_id) ?? []), i]);
    const increasing = [...perTractor.values()]
      .filter((l) => l.length >= 2)
      .map((l) => ({ last: l[l.length - 1]!, before: l[l.length - 2]! }))
      .filter((x) => x.last.rate > x.before.rate)
      .map((x) => ({ tractorId: x.last.tractor_id, brand: x.last.brand, model: x.last.model_label, hours: r1(x.last.hours), previousHoursPerDay: r1(x.before.rate), latestHoursPerDay: r1(x.last.rate), latestAt: x.last.reading_at.toISOString() }))
      .sort((a, b) => (b.latestHoursPerDay ?? 0) - (b.previousHoursPerDay ?? 0) - ((a.latestHoursPerDay ?? 0) - (a.previousHoursPerDay ?? 0)))
      .slice(0, 50);

    const staleBefore = new Date(c.now.getTime() - c.staleAfterDays * DAY_MS);
    const notUpdated = await this.prisma.$queryRaw<{ id: string; brand: string; model: string; hours: number | null; hours_at: Date | null; created_at: Date; n: number }[]>(Prisma.sql`
      ${cte} SELECT id, brand, model, hours::float8 AS hours, hours_at, created_at, count(*) OVER ()::int AS n FROM f
       WHERE hours IS NULL OR hours_at IS NULL OR hours_at < ${staleBefore}
       ORDER BY hours_at NULLS FIRST, created_at LIMIT 50`);

    const sum = (s: Awaited<ReturnType<typeof summary>> | null) => (s ? { ...s[0]!, increase: r1(s[0]!.increase) ?? 0 } : null);
    return {
      generatedAt: c.now.toISOString(),
      latestReadingAt: await this.latestReadingAt(),
      from: qd.from,
      to: qd.to,
      granularity: gran,
      settings: this.settingsView(c.usage),
      periods: periods.map((p) => ({ period: p.period, readings: p.readings, tractors: p.tractors, customer: p.customer, mechanic: p.mechanic, admin: p.admin, recordedIncrease: r1(p.increase) ?? 0 })),
      byBrand: byBrand.map((b) => ({ period: b.period, brandKey: b.brand_key, readings: b.readings, recordedIncrease: r1(b.increase) ?? 0 })),
      current: sum(current),
      comparison: sum(comparison),
      compareFrom: qd.compareFrom ?? null,
      compareTo: qd.compareTo ?? null,
      estimates: {
        minIntervalDays: MIN_INTERVAL_DAYS,
        intervals: rated.length,
        byBrand: group((i) => i.brand_key, (i) => i.brand),
        byModel: group((i) => i.model_key, (i) => i.model_label).slice(0, 20),
      },
      increasing,
      notUpdated: {
        total: notUpdated[0]?.n ?? 0,
        staleAfterDays: c.staleAfterDays,
        items: notUpdated.map((t) => ({ tractorId: t.id, brand: t.brand, model: t.model, hours: r1(t.hours), hoursAt: iso(t.hours_at), registeredAt: t.created_at.toISOString() })),
      },
    };
  }

  // -------------------------------------------------------------------------------------------------- tractor table

  /** Free-text search: owner, phone, registration, brand, model, or the start of the tractor's id. */
  private search(q: string | undefined): Prisma.Sql[] {
    if (!q) return [];
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const prefix = `${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    return [Prisma.sql`(customer_name ILIKE ${like} OR phone ILIKE ${like} OR registration_number ILIKE ${like} OR brand ILIKE ${like} OR model ILIKE ${like} OR id::text ILIKE ${prefix})`];
  }

  private tableSql(qd: UsageTractorsQueryDto, c: Awaited<ReturnType<UsageAnalyticsService['ctx']>>, paged: boolean) {
    const extra = this.search(qd.q);
    const cte = filteredCte(qd, c, extra);
    const dir = qd.dir === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const order = {
      hours: Prisma.sql`hours ${dir} NULLS LAST`,
      updated: Prisma.sql`hours_at ${dir} NULLS LAST`,
      registered: Prisma.sql`created_at ${dir}`,
      brand: Prisma.sql`brand ${dir}, model ${dir}`,
      customer: Prisma.sql`customer_name ${dir}`,
      readings: Prisma.sql`readings ${dir}`,
    }[qd.sort ?? 'updated'];
    const pageSize = qd.pageSize ?? 25;
    const page = qd.page ?? 1;
    const limit = paged ? Prisma.sql`LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}` : Prisma.sql`LIMIT 10000`;
    return { sql: Prisma.sql`${cte} SELECT f.*, count(*) OVER ()::int AS total_count FROM f ORDER BY ${order}, id ${limit}`, page, pageSize };
  }

  private tableRow(r: TableRow, staleBefore: Date) {
    return {
      id: r.id,
      brandKey: r.brand_key,
      brand: r.brand,
      model: r.model,
      variant: r.variant,
      hp: r1(r.hp),
      hours: r1(r.hours),
      hoursAt: iso(r.hours_at),
      stale: r.hours !== null && (r.hours_at === null || r.hours_at < staleBefore),
      flagged: r.flagged,
      verified: r.latest_verification === 'VERIFIED',
      readings: r.readings,
      manufacturingYear: r.manufacturing_year,
      purchaseYear: r.purchase_year,
      registrationNumber: r.registration_number,
      registeredAt: r.created_at.toISOString(),
      customer: { id: r.customer_id, name: r.customer_name, phone: r.phone, status: r.customer_status },
      district: r.district,
      state: r.state,
      completedJobs: r.completed_jobs,
      serviceRecords: r.service_records,
      lastServiceAt: iso(r.last_service_at),
    };
  }

  /**
   * Every tractor matching the filters and search (for "select all matching"), lightest possible: ids and what a person
   * needs to recognise each one. At most SELECT_ALL_CAP; `tooMany` says when the filters match more.
   */
  async tractorIds(qd: UsageTractorsQueryDto) {
    const c = await this.ctx();
    const cte = filteredCte(qd, c, this.search(qd.q));
    const rows = await this.prisma.$queryRaw<{ id: string; brand: string; model: string; registration_number: string | null; customer_id: string; customer_name: string; total: number; customers: number }[]>(Prisma.sql`
      ${cte}, n AS (SELECT count(*)::int AS total, count(DISTINCT customer_id)::int AS customers FROM f)
      SELECT f.id, f.brand, f.model, f.registration_number, f.customer_id, f.customer_name, n.total, n.customers
        FROM f CROSS JOIN n ORDER BY f.created_at, f.id LIMIT ${SELECT_ALL_CAP}`);
    const total = rows[0]?.total ?? 0;
    return {
      total,
      customers: rows[0]?.customers ?? 0,
      max: SELECT_ALL_CAP,
      tooMany: total > SELECT_ALL_CAP,
      items: rows.map((r) => ({ id: r.id, name: `${r.brand} ${r.model}`, registration: r.registration_number, customerId: r.customer_id, customer: r.customer_name })),
    };
  }

  /**
   * How many tractors a reporting period covers, counted four different ways (see `Period` in usage-sql.ts), with the
   * other filters applied as usual. Every count comes from timestamped records; nothing is carried into a period from outside it.
   */
  async periodSummary(f: UsageFiltersDto) {
    const c = await this.ctx();
    if (!f.periodFrom || !f.periodTo) throw new BadRequestException({ code: 'PERIOD_INCOMPLETE', message: 'Choose both the first and the last day of the period.' });
    const plain = { ...f, periodBasis: undefined };
    periodOf(plain, c.offsetMinutes); // checks the order of the dates
    const from = dayStart(f.periodFrom, c.offsetMinutes);
    const to = dayAfter(f.periodTo, c.offsetMinutes);
    const cte = filteredCte(plain, c);
    const inPeriod = (updatesOnly: boolean) => Prisma.sql`EXISTS (SELECT 1 FROM tractor_hour_readings r WHERE r.tractor_id = f.id AND r.status = 'ACTIVE'
      ${updatesOnly ? Prisma.sql`AND r.origin <> 'REGISTRATION'` : Prisma.empty} AND r.reading_at >= ${from} AND r.reading_at < ${to})`;
    const [row] = await this.prisma.$queryRaw<{ existing: number; registered: number; with_reading: number; updated: number; not_updated: number; readings: number }[]>(Prisma.sql`
      ${cte}
      SELECT count(*) FILTER (WHERE created_at < ${to})::int AS existing,
             count(*) FILTER (WHERE created_at >= ${from} AND created_at < ${to})::int AS registered,
             count(*) FILTER (WHERE ${inPeriod(false)})::int AS with_reading,
             count(*) FILTER (WHERE ${inPeriod(true)})::int AS updated,
             count(*) FILTER (WHERE created_at < ${to} AND NOT ${inPeriod(true)})::int AS not_updated,
             (SELECT count(*) FROM tractor_hour_readings r JOIN f ON f.id = r.tractor_id
               WHERE r.status = 'ACTIVE' AND r.reading_at >= ${from} AND r.reading_at < ${to})::int AS readings
        FROM f`);
    return {
      from: f.periodFrom,
      to: f.periodTo,
      utcOffsetMinutes: c.offsetMinutes,
      generatedAt: c.now.toISOString(),
      existing: row!.existing,
      registered: row!.registered,
      withReading: row!.with_reading,
      updated: row!.updated,
      notUpdated: row!.not_updated,
      readings: row!.readings,
    };
  }

  async tractors(qd: UsageTractorsQueryDto) {
    const c = await this.ctx();
    const { sql, page, pageSize } = this.tableSql(qd, c, true);
    const rows = await this.prisma.$queryRaw<TableRow[]>(sql);
    const staleBefore = new Date(c.now.getTime() - c.staleAfterDays * DAY_MS);
    return { items: rows.map((r) => this.tableRow(r, staleBefore)), page, pageSize, total: rows[0]?.total_count ?? 0, generatedAt: c.now.toISOString() };
  }

  /** The filtered table as CSV (at most 10,000 rows). Cells that would start a spreadsheet formula are quoted. */
  async tractorsCsv(qd: UsageTractorsQueryDto, auth: AuthContext, meta: RequestMeta): Promise<string> {
    const c = await this.ctx();
    const rows = await this.prisma.$queryRaw<TableRow[]>(this.tableSql(qd, c, false).sql);
    const staleBefore = new Date(c.now.getTime() - c.staleAfterDays * DAY_MS);
    const cell = (v: string | number | boolean | null | undefined) => {
      let s = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const head = ['Tractor ID', 'Brand', 'Model', 'Variant', 'HP', 'Engine hours', 'Hours updated', 'Out of date', 'Awaiting review', 'Readings', 'Year made', 'Year bought', 'Registration', 'Added on', 'Customer', 'Phone', 'District', 'State', 'Completed jobs', 'Service records'];
    const lines = rows.map((r) => {
      const t = this.tableRow(r, staleBefore);
      return [t.id, t.brand, t.model, t.variant, t.hp, t.hours, t.hoursAt, t.stale ? 'yes' : 'no', t.flagged ? 'yes' : 'no', t.readings, t.manufacturingYear, t.purchaseYear, t.registrationNumber, t.registeredAt, t.customer.name, t.customer.phone, t.district, t.state, t.completedJobs, t.serviceRecords].map(cell).join(',');
    });
    await this.audit.record(this.prisma, { actor: auth, meta, action: 'usage.export', entityType: 'usage_analytics', entityId: 'tractors.csv', after: { rows: rows.length, filters: JSON.parse(JSON.stringify(qd)) as Prisma.InputJsonObject } });
    return [head.join(','), ...lines].join('\r\n') + '\r\n';
  }

  // ------------------------------------------------------------------------------------------------ tractor profile

  async tractor(id: string) {
    const c = await this.ctx();
    const rows = await this.prisma.$queryRaw<TableRow[]>(Prisma.sql`WITH ${BASE_CTE} SELECT base.* FROM base WHERE id = ${id}::uuid`);
    const row = rows[0];
    if (!row) throw new NotFoundException({ code: 'TRACTOR_NOT_FOUND', message: 'That tractor was not found.' });
    const staleBefore = new Date(c.now.getTime() - c.staleAfterDays * DAY_MS);
    const person = { select: { role: true, email: true, customer: { select: { fullName: true } }, mechanic: { select: { fullName: true } } } } as const;
    const [readings, profile, bookings, partsUsed, tractor] = await Promise.all([
      this.prisma.tractorHourReading.findMany({ where: { tractorId: id }, orderBy: [{ readingAt: 'asc' }, { createdAt: 'asc' }], include: { recordedBy: person, reviewedBy: { select: { email: true } }, booking: { select: { bookingNo: true } } } }),
      this.intelligence.profileForTractor(this.prisma, id),
      this.prisma.booking.findMany({ where: { tractorId: id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, bookingNo: true, status: true, requestKind: true, createdAt: true, scheduledStart: true, jobRecord: { select: { completedAt: true, engineHoursAtService: true } } } }),
      this.prisma.partsUsage.findMany({
        where: { jobRecord: { booking: { tractorId: id } }, status: { not: 'REJECTED' } },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: { id: true, nameSnapshot: true, quantity: true, status: true, createdAt: true, installedAt: true, sparePart: { select: { partNumber: true } }, jobRecord: { select: { engineHoursAtService: true, booking: { select: { id: true, bookingNo: true } } } } },
      }),
      this.prisma.tractor.findUniqueOrThrow({ where: { id }, select: { lat: true, lng: true, locationLabel: true } }),
    ]);
    const name = (u: { role: string; email: string | null; customer: { fullName: string } | null; mechanic: { fullName: string } | null } | null) =>
      u ? (u.customer?.fullName ?? u.mechanic?.fullName ?? u.email ?? u.role) : null;
    const active = readings.filter((r) => r.status === 'ACTIVE');
    const intervals = active.slice(1).map((r, i) => {
      const p = active[i]!;
      const days = (r.readingAt.getTime() - p.readingAt.getTime()) / DAY_MS;
      return { from: p.readingAt.toISOString(), to: r.readingAt.toISOString(), days: r1(days), fromHours: Number(p.hours), toHours: Number(r.hours), difference: r1(Number(r.hours) - Number(p.hours)), hoursPerDay: r1(ratePerDay(Number(p.hours), p.readingAt, Number(r.hours), r.readingAt, MIN_INTERVAL_DAYS)) };
    });
    const first = active[0];
    return {
      generatedAt: c.now.toISOString(),
      settings: this.settingsView(c.usage),
      tractor: {
        ...this.tableRow(row, staleBefore),
        village: row.village,
        locationLabel: tractor.locationLabel,
        lat: tractor.lat,
        lng: tractor.lng,
        initialHours: first ? Number(first.hours) : null,
        initialHoursAt: iso(first?.readingAt),
        driveType: profile.tractor.driveType,
      },
      readings: readings.map((r) => ({ ...readingView(r), recordedBy: name(r.recordedBy), recordedByRole: r.recordedBy?.role ?? null, reviewedBy: r.reviewedBy?.email ?? null, bookingNo: r.booking?.bookingNo ?? null })),
      intervals,
      maintenance: profile.maintenance,
      services: profile.history.services,
      notices: profile.notices,
      matched: profile.matched,
      bookings: bookings.map((b) => ({ id: b.id, bookingNo: b.bookingNo, status: b.status, requestKind: b.requestKind, createdAt: b.createdAt.toISOString(), scheduledStart: iso(b.scheduledStart), completedAt: iso(b.jobRecord?.completedAt), hoursAtService: b.jobRecord?.engineHoursAtService ? Number(b.jobRecord.engineHoursAtService) : null })),
      parts: partsUsed.map((p) => ({ id: p.id, name: p.nameSnapshot, partNumber: p.sparePart?.partNumber ?? null, quantity: Number(p.quantity), status: p.status, addedAt: p.createdAt.toISOString(), installedAt: iso(p.installedAt), hoursAtService: p.jobRecord.engineHoursAtService === null ? null : Number(p.jobRecord.engineHoursAtService), bookingId: p.jobRecord.booking.id, bookingNo: p.jobRecord.booking.bookingNo })),
    };
  }

  // ----------------------------------------------------------------------------------------------- reading reviews

  async correct(auth: AuthContext, readingId: string, dto: { hours: number; reason: string }, meta: RequestMeta) {
    const r = await this.prisma.$transaction(async (tx) => {
      const out = await correctReading(tx, { readingId, hours: dto.hours, reason: dto.reason, userId: auth.userId, by: 'ADMIN' });
      await this.audit.record(tx, { actor: auth, meta, action: 'tractor.hours_corrected', entityType: 'tractor', entityId: out.wrong.tractorId, before: { readingId, hours: Number(out.wrong.hours) }, after: { readingId: out.correction.id, hours: dto.hours, reason: dto.reason } });
      return out;
    });
    return { correction: readingView(r.correction) };
  }

  async void(auth: AuthContext, readingId: string, reason: string, meta: RequestMeta) {
    const r = await this.prisma.$transaction(async (tx) => {
      const row = await voidReading(tx, { readingId, reason, userId: auth.userId });
      await this.audit.record(tx, { actor: auth, meta, action: 'tractor.hours_voided', entityType: 'tractor', entityId: row.tractorId, after: { readingId, hours: Number(row.hours), reason } });
      return row;
    });
    return { reading: readingView(r) };
  }

  async verify(auth: AuthContext, readingId: string, note: string | undefined, meta: RequestMeta) {
    const r = await this.prisma.$transaction(async (tx) => {
      const row = await verifyReading(tx, { readingId, note: note ?? null, userId: auth.userId });
      await this.audit.record(tx, { actor: auth, meta, action: 'tractor.hours_verified', entityType: 'tractor', entityId: row.tractorId, after: { readingId, note: note ?? null } });
      return row;
    });
    return { reading: readingView(r) };
  }
}
