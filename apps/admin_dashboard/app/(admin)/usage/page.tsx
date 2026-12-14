'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useCan } from '@/components/hooks';
import { Icon, type IconName } from '@/components/icons';
import { useDebounced } from '@/components/intelligence';
import { Badge, Button, Card, Empty, ErrorBox, Input, Notice, PageHeader, PageSkeleton, Select, Skeleton } from '@/components/ui';
import { ChartOrTable, ColumnBars, CountScatter, HBars, Legend, RangeBars, SimpleTable, type DistributionMode } from '@/components/usage-charts';
import { HoursDistribution } from '@/components/usage-distribution';
import { UsageFilterBar } from '@/components/usage-filters';
import { PeriodBar, SelectionBar, TractorDrawer, TractorRecords, type Selection, type SelItem } from '@/components/usage-workspace';
import { api } from '@/lib/api';
import { dateOnly, dateTime, words } from '@/lib/format';
import {
  BASIS_TEXT, brandColours, EMPTY_FILTERS, filterParams, FRESHNESS_LABEL, hoursText, istDay, num, OTHER_GREY, parseFilters, serverParams, withoutPeriod,
  type UsageFilters, type UsageOptions, type UsageOverview, type UsageService, type UsageTrends,
} from '@/lib/usage';

const DAY = 86_400_000;

function Kpi({ label, value, hint, icon, tone }: { label: string; value: ReactNode; hint?: ReactNode; icon: IconName; tone?: 'brand' }) {
  return (
    <div className="shadow-card h-full rounded-lg border border-border bg-surface px-4 py-4">
      <p className="flex items-center gap-2 text-[13px] font-medium text-text-muted"><span className={tone === 'brand' ? 'text-brand' : 'text-primary'}><Icon name={icon} size={15} /></span>{label}</p>
      <p className="mt-2 text-[22px] font-semibold tabular-nums tracking-tight text-text">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-text-muted">{hint}</p>}
    </div>
  );
}

function Segmented<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { value: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-border-strong bg-background p-0.5">
      {items.map((i) => (
        <button key={i.value} role="radio" aria-checked={value === i.value} onClick={() => onChange(i.value)}
          className={`rounded-[5px] px-3 py-1.5 text-[13px] font-semibold transition-colors ${value === i.value ? 'bg-surface text-primary shadow-xs' : 'text-text-muted hover:text-text'}`}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

export default function UsageAnalyticsPage() {
  const canPeople = useCan('customers.read');
  const canNotify = useCan('notifications.send');
  const [filters, setFilters] = useState<UsageFilters>(EMPTY_FILTERS);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(new Map());
  const [ready, setReady] = useState(false);
  // Filters live in the address, so a view can be bookmarked or shared with a colleague.
  useEffect(() => {
    setFilters(parseFilters(window.location.search));
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const q = filterParams(filters).toString();
    window.history.replaceState(null, '', q ? `?${q}` : window.location.pathname);
  }, [filters, ready]);
  const debounced = useDebounced(filters, 350);
  const query = serverParams(debounced);
  // The readings-over-time view has its own dates, so it gets the filters without the period.
  const queryNoPeriod = serverParams(withoutPeriod(debounced));

  const options = useQuery({ queryKey: ['usage-options'], queryFn: () => api.get<UsageOptions>('admin/usage-analytics/options'), staleTime: 60_000 });
  const overview = useQuery({ queryKey: ['usage-overview', query], queryFn: () => api.get<UsageOverview>(`admin/usage-analytics/overview?${query}`), enabled: ready, placeholderData: keepPreviousData });
  const service = useQuery({ queryKey: ['usage-service', query], queryFn: () => api.get<UsageService>(`admin/usage-analytics/service?${query}`), enabled: ready, placeholderData: keepPreviousData });

  const colourOf = useMemo(() => brandColours(options.data?.brands ?? []), [options.data]);
  const brandName = useMemo(() => {
    const m = new Map((options.data?.brands ?? []).map((b) => [b.key, b.label]));
    return (k: string) => m.get(k) ?? k.replace(/^other:/, '');
  }, [options.data]);
  // A dot or a row opens the side panel (it shows the owner, so it needs customers.read).
  const open = canPeople ? (id: string) => setDrawer(id) : undefined;
  const dueIds = useMemo(() => new Set(service.data?.maintenance.dueTractorIds ?? []), [service.data]);
  const selectedIds = useMemo(() => new Set(selection.keys()), [selection]);
  const toggleOne = (item: SelItem) => {
    const next = new Map(selection);
    if (next.has(item.id)) next.delete(item.id);
    else next.set(item.id, item);
    setSelection(next);
  };

  if (overview.isError) return <><Header /><UsageFilterBar value={filters} onChange={setFilters} options={options.data} /><PeriodBar value={filters} onChange={setFilters} /><ErrorBox error={overview.error} retry={() => overview.refetch()} /></>;
  if (!overview.data || !options.data) return <><Header /><PageSkeleton label="Loading tractor usage…" cards={5} /></>;
  const o = overview.data;
  const s = o.settings;
  const flaggedIds = new Set(o.points.filter((p) => p.flagged).map((p) => p.id));
  const attention = new Set([...flaggedIds, ...(service.data?.maintenance.dueTractorIds ?? [])]).size;
  const legend = o.brands.filter((b) => b.withHours > 0).map((b) => ({ key: b.key, label: brandName(b.key), colour: colourOf(b.key) }));

  return (
    <>
      <Header latest={o.latestReadingAt} generated={o.generatedAt} fetching={overview.isFetching} />
      <UsageFilterBar value={filters} onChange={(f) => setFilters({ ...f, periodFrom: filters.periodFrom, periodTo: filters.periodTo, periodBasis: filters.periodBasis, periodPreset: filters.periodPreset })} options={options.data} />
      <PeriodBar value={filters} onChange={setFilters} />

      {(s.isDefault.hourRanges || s.isDefault.staleAfterDays || s.isDefault.warnHoursPerDay) && (
        <div className="mb-4">
          <Notice tone="info">
            Using the standard settings: ranges {s.hourRangeLabels.join(', ')} h; a reading is out of date after {s.staleAfterDays} days; a rise above {s.warnHoursPerDay} h a day is flagged for review. Change them under <Link className="font-semibold underline" href="/settings">Settings → Usage analytics</Link>.
          </Notice>
        </div>
      )}

      {/* ------------------------------------------------------------------------------------------- headline figures */}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi icon="tractor" label={o.period ? 'Matching tractors' : 'Registered tractors'} value={num(o.kpis.tractors)} hint={o.period ? `${BASIS_TEXT[o.period.basis].label.toLowerCase()} · ${o.kpis.withHours} with hours` : `${o.kpis.withHours} with hours · ${o.kpis.noHours} without`} />
        <Kpi icon="tag" label="Brands" value={num(o.kpis.brands)} hint="among these tractors" />
        <Kpi icon="gauge" label="Recorded engine hours" value={hoursText(o.kpis.totalHours)} hint={`latest reading of ${o.kpis.withHours} tractor${o.kpis.withHours === 1 ? '' : 's'}`} />
        <Kpi icon="clock" label="Updated recently" value={num(o.kpis.current)} hint={`within ${s.staleAfterDays} days · ${o.kpis.updated7d} this week · ${o.kpis.stale} out of date`} />
        <Kpi icon="alert" tone="brand" label="Requiring attention" value={service.data ? num(attention) : '…'} hint={service.data ? `${flaggedIds.size} reading${flaggedIds.size === 1 ? '' : 's'} to review · ${service.data.maintenance.tractorsWithDue} with maintenance due` : 'checking maintenance…'} />
      </div>

      {o.kpis.tractors === 0 ? (
        <Card><Empty icon="tractor">{o.period ? `No tractors match: none were ${BASIS_TEXT[o.period.basis].label.toLowerCase().replace('in the period', 'in this time range')} with these filters.` : 'No registered tractors match these filters.'}</Empty></Card>
      ) : (
        <>
          <MainChart o={o} colourOf={colourOf} brandName={brandName} legend={legend} onOpen={open} selected={selectedIds} onRange={(min, max) => setFilters({ ...filters, hoursMin: String(min), hoursMax: max === null ? undefined : String(max) })} />

          <div className="mt-5 grid gap-5 xl:grid-cols-2">
            <BrandComparison o={o} colourOf={colourOf} brandName={brandName} onBrand={(k) => setFilters({ ...filters, brand: [k], model: [], variant: [] })} />
            <Freshness o={o} onStale={() => setFilters({ ...filters, reading: 'stale' })} />
          </div>

          <FurtherAnalytics o={o} service={service.data} serviceError={service.error} query={queryNoPeriod} period={filters.periodFrom && filters.periodTo ? { from: filters.periodFrom, to: filters.periodTo } : null} colourOf={colourOf} brandName={brandName} onOpen={open} />
        </>
      )}

      {canPeople ? (
        <>
          <TractorRecords query={query} basis={o.period?.basis} dueIds={dueIds} selection={selection} setSelection={setSelection} onOpen={(id) => setDrawer(id)} />
          <SelectionBar selection={selection} onClear={() => setSelection(new Map())} canSend={canNotify} source="Tractor usage analytics" />
        </>
      ) : (
        <div className="mt-5"><Notice tone="info">The tractor list with owners' names needs the "View customers and their tractors" permission.</Notice></div>
      )}
      {drawer && <TractorDrawer id={drawer} onClose={() => setDrawer(null)} selected={selection.has(drawer)} onToggleSelect={toggleOne} />}
    </>
  );
}

function Header({ latest, generated, fetching }: { latest?: string | null; generated?: string; fetching?: boolean }) {
  return (
    <PageHeader
      title="Tractor Intelligence & Usage Analytics"
      subtitle={
        <>
          Engine-hour readings from customers and mechanics, across brands, models, horsepower, service and place. Only real readings are counted; nothing is filled in.
          {generated && (
            <span className="mt-1 block text-xs">
              Newest reading: {latest ? dateTime(latest) : 'none yet'} · figures worked out {dateTime(generated)}{fetching ? ' · updating…' : ''}
            </span>
          )}
        </>
      }
    />
  );
}

// ------------------------------------------------------------------------------------------------- main chart

function MainChart({ o, colourOf, brandName, legend, onOpen, onRange, selected }: { o: UsageOverview; colourOf: (k: string) => string; brandName: (k: string) => string; legend: { key: string; label: string; colour: string }[]; onOpen?: (id: string) => void; onRange: (min: number, max: number | null) => void; selected: ReadonlySet<string> }) {
  const [mode, setMode] = useState<DistributionMode>('tractors');
  const [hotBrand, setHotBrand] = useState<string | null>(null);
  const none = o.kpis.withHours === 0;
  return (
    <Card
      title={<span className="flex flex-wrap items-baseline gap-x-3">Engine hours across {o.period ? 'the selected tractors' : 'registered tractors'}<span className="text-sm font-normal text-text-muted"><strong className="text-text tabular-nums">{num(o.kpis.tractors)}</strong> matching · {num(o.kpis.withHours)} with hours</span></span>}
      action={<Segmented label="Chart view" value={mode} onChange={setMode} items={[{ value: 'tractors', label: 'Each tractor' }, { value: 'brands', label: 'Spread by brand' }, { value: 'ranges', label: 'Count by range' }]} />}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Legend active={mode === 'tractors' ? hotBrand : null} items={mode === 'tractors' ? [...legend, { key: '_stale', label: 'Hollow: reading out of date', colour: OTHER_GREY, hollow: true }, ...(selected.size ? [{ key: '_sel', label: 'Dark ring: selected', colour: 'var(--color-text)', hollow: true }] : [])] : legend} />
        <p className="text-xs text-text-muted">
          {mode === 'tractors' && `${o.points.length} tractor${o.points.length === 1 ? '' : 's'} with hours${onOpen ? ' · point at a dot for details, click to open it' : ''}`}
          {mode === 'brands' && 'Line: lowest to highest · box: middle half · bar: median'}
          {mode === 'ranges' && 'Click a bar to filter to that range'}
        </p>
      </div>
      {o.period && <p className="mb-3 text-xs text-text-muted">{BASIS_TEXT[o.period.basis].hours}.</p>}
      {o.pointsTruncated && <div className="mb-3"><Notice tone="warning">Showing the first 5,000 tractors by hours. Narrow the filters to see every one.</Notice></div>}
      <ChartOrTable
        label="engine hours"
        isEmpty={none}
        empty={o.period ? `None of these ${o.kpis.tractors} tractors has an hour-meter reading for this time range. No reading is carried in from outside it.` : `None of these ${o.kpis.tractors} tractors has an hour-meter reading yet. Readings appear here as customers add them.`}
        chart={mode === 'ranges'
          ? <RangeBars data={o} colourOf={colourOf} brandLabel={brandName} onPick={onRange} />
          : <HoursDistribution data={o} mode={mode} colourOf={colourOf} brandLabel={brandName} onOpen={onOpen} onHoverBrand={setHotBrand} selected={selected} />}
        table={mode === 'ranges' ? (
          <SimpleTable head={['Range (hours)', 'Tractors', ...o.brandOrder.map(brandName)]} align={['l', 'r', ...o.brandOrder.map(() => 'r' as const)]}
            rows={o.ranges.map((r) => [r.label, r.total, ...o.brandOrder.map((k) => r.byBrand[k] ?? 0)])} />
        ) : mode === 'brands' ? (
          <StatsTable rows={o.brands} name={brandName} />
        ) : (
          <SimpleTable head={['Brand', 'Model', 'HP', 'Engine hours', 'Reading date', '']} align={['l', 'l', 'r', 'r', 'l', 'l']}
            rows={o.points.map((p) => [p.brand, p.model, p.hp ?? '—', hoursText(p.hours), p.hoursAt ? dateOnly(p.hoursAt) : 'not known', [p.owner, p.stale && 'out of date', p.flagged && 'awaiting review', p.verified && 'verified'].filter(Boolean).join(', ')])} />
        )}
      />
    </Card>
  );
}

function StatsTable({ rows, name }: { rows: { key: string; label: string; tractors: number; withHours: number; min: number | null; median: number | null; mean: number | null; max: number | null; total: number }[]; name?: (k: string) => string }) {
  return (
    <SimpleTable head={['', 'Tractors', 'With hours', 'Lowest', 'Median', 'Average', 'Highest', 'Total']} align={['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r']}
      rows={rows.map((r) => [name ? name(r.key) : r.label, r.tractors, r.withHours, num(r.min), num(r.median), num(r.mean), num(r.max), num(r.total)])} />
  );
}

// ------------------------------------------------------------------------------------------------- side cards

function CountOrMedian({ value, onChange }: { value: 'count' | 'median'; onChange: (v: 'count' | 'median') => void }) {
  return <Segmented label="Measure" value={value} onChange={onChange} items={[{ value: 'count', label: 'Tractors' }, { value: 'median', label: 'Median hours' }]} />;
}

function BrandComparison({ o, colourOf, brandName, onBrand }: { o: UsageOverview; colourOf: (k: string) => string; brandName: (k: string) => string; onBrand: (k: string) => void }) {
  const [measure, setMeasure] = useState<'count' | 'median'>('count');
  const rows = measure === 'count' ? o.brands : o.brands.filter((b) => b.median !== null);
  return (
    <Card title={measure === 'count' ? 'Tractors by brand' : 'Brand vs engine hours (median)'} action={<CountOrMedian value={measure} onChange={setMeasure} />}>
      <ChartOrTable label="brands" isEmpty={rows.length === 0} empty="No brand has hour readings here."
        chart={<>
          {measure === 'count'
            ? <HBars valueLabel="tractors" onClick={onBrand} rows={rows.map((b) => ({ key: b.key, label: brandName(b.key), value: b.tractors, colour: colourOf(b.key), hint: `${b.withHours} with hours` }))} />
            : <HBars valueLabel="median engine hours" format={(n) => hoursText(n)} onClick={onBrand} rows={rows.map((b) => ({ key: b.key, label: brandName(b.key), value: b.median!, colour: colourOf(b.key), hint: `n ${b.withHours}` }))} />}
          <p className="mt-3 text-xs text-text-muted">{measure === 'count' ? 'Tractors matching the filters and time range.' : "Median of each tractor's reading. A brand with few tractors (small n) says little."} Click a brand to filter to it.</p>
        </>}
        table={<StatsTable rows={o.brands} name={brandName} />} />
    </Card>
  );
}

function Freshness({ o, onStale }: { o: UsageOverview; onStale: () => void }) {
  return (
    <Card title="How old the latest readings are" action={<Button variant="ghost" small onClick={onStale}>Show out-of-date tractors</Button>}>
      <ChartOrTable label="reading age" isEmpty={o.kpis.tractors === 0} empty="No tractors."
        chart={<>
          <HBars valueLabel="tractors" rows={o.freshness.map((f) => ({ key: f.bucket, label: FRESHNESS_LABEL[f.bucket] ?? f.bucket, value: f.tractors, colour: f.bucket === 'none' || f.bucket === 'undated' ? OTHER_GREY : 'var(--color-primary)' }))} />
          <p className="mt-3 text-xs text-text-muted">"Date not known": a figure saved before reading dates were kept. Readings older than {o.settings.staleAfterDays} days are shown but not treated as current.</p>
        </>}
        table={<SimpleTable head={['Age of latest reading', 'Tractors']} align={['l', 'r']} rows={o.freshness.map((f) => [FRESHNESS_LABEL[f.bucket] ?? f.bucket, f.tractors])} />} />
    </Card>
  );
}

// ------------------------------------------------------------------------------------------- further analytics

type Tab = 'models' | 'hp' | 'service' | 'maintenance' | 'parts' | 'geo' | 'time';
const TABS: { value: Tab; label: string }[] = [
  { value: 'models', label: 'Models' },
  { value: 'hp', label: 'Horsepower' },
  { value: 'service', label: 'Service history' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'parts', label: 'Spare parts' },
  { value: 'geo', label: 'Geography' },
  { value: 'time', label: 'Readings over time' },
];

function FurtherAnalytics(props: { o: UsageOverview; service?: UsageService; serviceError: unknown; query: string; period: { from: string; to: string } | null; colourOf: (k: string) => string; brandName: (k: string) => string; onOpen?: (id: string) => void }) {
  const [tab, setTab] = useState<Tab>('models');
  return (
    <section className="mt-5" aria-label="Further analytics">
      <div role="tablist" aria-label="Further analytics" className="mb-3 flex flex-wrap gap-1 border-b border-border">
        {TABS.map((t) => (
          <button key={t.value} role="tab" aria-selected={tab === t.value} onClick={() => setTab(t.value)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold transition-colors ${tab === t.value ? 'border-brand text-text' : 'border-transparent text-text-muted hover:text-text'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'models' && <Models {...props} />}
      {tab === 'hp' && <Horsepower o={props.o} />}
      {(tab === 'service' || tab === 'maintenance' || tab === 'parts') && (
        props.serviceError ? <ErrorBox error={props.serviceError} /> : !props.service ? <Skeleton className="h-64" /> :
          tab === 'service' ? <ServiceHistory s={props.service} colourOf={props.colourOf} onOpen={props.onOpen} /> :
          tab === 'maintenance' ? <Maintenance s={props.service} /> : <Parts s={props.service} />
      )}
      {tab === 'geo' && <Geography o={props.o} />}
      {tab === 'time' && <Trends key={props.period ? `${props.period.from}:${props.period.to}` : 'all'} query={props.query} initial={props.period} colourOf={props.colourOf} brandName={props.brandName} />}
    </section>
  );
}

function Models({ o, colourOf }: { o: UsageOverview; colourOf: (k: string) => string }) {
  const [measure, setMeasure] = useState<'count' | 'median'>('count');
  const rows = measure === 'count' ? o.models : o.models.filter((m) => m.median !== null);
  return (
    <Card title={measure === 'count' ? 'Tractors by model (most first)' : 'Model vs engine hours (median, most registered first)'} action={<CountOrMedian value={measure} onChange={setMeasure} />}>
      <ChartOrTable label="models" isEmpty={rows.length === 0} empty="No model has hour readings here."
        chart={measure === 'count'
          ? <HBars valueLabel="tractors" rows={rows.map((m) => ({ key: m.key, label: m.label, value: m.tractors, colour: colourOf(m.brandKey), hint: `${m.withHours} with hours` }))} />
          : <HBars valueLabel="median engine hours" format={(n) => hoursText(n)} rows={rows.map((m) => ({ key: m.key, label: m.label, value: m.median!, colour: colourOf(m.brandKey), hint: `n ${m.withHours}` }))} />}
        table={<StatsTable rows={o.models} />} />
      <p className="mt-3 text-xs text-text-muted">The 25 models with the most registered tractors. Highest usage: compare the median and the highest reading in the table view.</p>
    </Card>
  );
}

function Horsepower({ o }: { o: UsageOverview }) {
  const rows = o.hp.filter((h) => h.median !== null);
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card title="Tractors by horsepower group">
        <ChartOrTable label="tractors by horsepower" isEmpty={o.hp.length === 0} empty="No tractors."
          chart={<HBars valueLabel="tractors" rows={o.hp.map((h) => ({ key: h.key, label: h.label, value: h.tractors, colour: h.key === '-1' ? OTHER_GREY : undefined }))} />}
          table={<StatsTable rows={o.hp} />} />
      </Card>
      <Card title="Horsepower vs engine hours (median)">
        <ChartOrTable label="horsepower vs engine hours" isEmpty={rows.length === 0} empty="No horsepower group has hour readings yet."
          chart={<HBars valueLabel="median engine hours" format={(n) => hoursText(n)} rows={rows.map((h) => ({ key: h.key, label: h.label, value: h.median!, hint: `n ${h.withHours}`, colour: h.key === '-1' ? OTHER_GREY : undefined }))} />}
          table={<StatsTable rows={o.hp} />} />
        <p className="mt-3 text-xs text-text-muted">HP is the model's listed figure (or the variant's specification). Groups come from Settings → Usage analytics.</p>
      </Card>
    </div>
  );
}

function ServiceHistory({ s, colourOf, onOpen }: { s: UsageService; colourOf: (k: string) => string; onOpen?: (id: string) => void }) {
  const tasks = s.tasks;
  const totalRecords = s.serviceByRange.reduce((n, r) => n + Object.values(r.records).reduce((a, b) => a + b, 0), 0);
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card title="Completed jobs against engine hours">
        <ChartOrTable label="completed jobs against hours" isEmpty={s.jobsVsHours.length === 0} empty="No tractor with hours yet."
          chart={<CountScatter yLabel="Completed jobs" colourOf={colourOf} onOpen={onOpen} points={s.jobsVsHours.map((p) => ({ ...p, y: p.completedJobs }))} />}
          table={<SimpleTable head={['Tractor', 'Engine hours', 'Completed jobs', 'Service records']} align={['l', 'r', 'r', 'r']} rows={s.jobsVsHours.map((p) => [`${p.brand} ${p.model}`, num(p.hours), p.completedJobs, p.serviceRecords])} />} />
        <p className="mt-3 text-xs text-text-muted">One dot per tractor. This shows what is recorded; it does not by itself show that hours cause service visits.</p>
      </Card>
      <Card title="Service by engine-hour range">
        <SimpleTable head={['Range (hours)', 'Tractors', 'Ever serviced', 'Completed jobs', ...tasks.map(words)]} align={['l', 'r', 'r', 'r', ...tasks.map(() => 'r' as const)]}
          rows={s.serviceByRange.map((r) => [r.label, r.tractors, r.serviced, r.completedJobs, ...tasks.map((t) => r.records[t] ?? 0)])} />
        <p className="mt-3 text-xs text-text-muted">
          Task columns count service records by the hours on the meter when the work was done ({totalRecords} with hours{s.serviceRecordsWithoutHours ? `, ${s.serviceRecordsWithoutHours} without` : ''}).
        </p>
      </Card>
    </div>
  );
}

const statusTone = (s: string) => (s === 'OVERDUE' ? 'danger' : s === 'DUE' ? 'warning' : 'neutral') as 'danger' | 'warning' | 'neutral';

function Maintenance({ s }: { s: UsageService }) {
  const m = s.maintenance;
  return (
    <div className="space-y-5">
      {m.tractorsEligible > m.tractorsChecked && <Notice tone="warning">Maintenance was worked out for the {m.tractorsChecked} tractors with the most hours, of {m.tractorsEligible}. Narrow the filters to check the rest.</Notice>}
      <Card title={`Maintenance status by job (${m.tractorsChecked} tractor${m.tractorsChecked === 1 ? '' : 's'} with hours and a known model)`}>
        {m.byTask.length === 0 ? <Empty>No maintenance intervals apply to these tractors yet.</Empty> : (
          <SimpleTable head={['Job', 'Overdue', 'Due', 'Not yet due', 'No service on record', 'No hours', 'Interval source']} align={['l', 'r', 'r', 'r', 'r', 'r', 'l']}
            rows={m.byTask.map((t) => [t.label, t.overdue, t.due, t.ok, t.noHistory, t.noHours, t.unverifiedRules > 0 ? <Badge key="u" tone="warning">Unverified for {t.unverifiedRules}</Badge> : <Badge key="v" tone="success">Verified</Badge>])} />
        )}
        <p className="mt-3 text-xs text-text-muted">The same rules the apps use: the interval from the imported oil, coolant and filter lists, counted from the last recorded service. "No service on record" means nothing can be worked out yet: no date is guessed.</p>
      </Card>
      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="Due and overdue now">
          <MaintenanceList items={m.due} empty="Nothing is due on these tractors." />
        </Card>
        <Card title="Next due (fewest hours left)">
          <MaintenanceList items={m.upcoming} empty="No upcoming job can be worked out yet." />
        </Card>
      </div>
    </div>
  );
}

function MaintenanceList({ items, empty }: { items: UsageService['maintenance']['due']; empty: string }) {
  if (items.length === 0) return <p className="py-6 text-center text-sm text-text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-border">
      {items.map((d) => (
        <li key={`${d.tractorId}-${d.task}`} className="flex items-start justify-between gap-3 py-2.5 text-sm">
          <div className="min-w-0">
            <Link href={`/usage/tractors/${d.tractorId}`} className="font-semibold text-text hover:underline">{d.brand} {d.model}</Link>
            <p className="text-text-muted">{d.label} · now {hoursText(d.hours)}{d.dueAtHours !== null ? ` · due at ${hoursText(d.dueAtHours)}` : ''}{d.dueOn ? ` · by ${d.dueOn}` : ''}</p>
          </div>
          <div className="shrink-0 text-right">
            <Badge tone={statusTone(d.status)}>{words(d.status)}</Badge>
            {d.hoursRemaining !== null && <p className="mt-1 text-xs tabular-nums text-text-muted">{d.hoursRemaining >= 0 ? `${num(d.hoursRemaining)} h left` : `${num(-d.hoursRemaining)} h past`}</p>}
            {!d.verified && <p className="text-xs text-warning">unverified interval</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Parts({ s }: { s: UsageService }) {
  return (
    <Card title="Spare parts against engine hours">
      {s.parts.length === 0 ? (
        <Empty icon="wrench">No parts have been fitted or proposed on jobs for these tractors yet. Parts appear here from real jobs and service records.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <SimpleTable head={['Part', 'Part no.', 'Fitted', 'Proposed', ...s.partsRangeLabels.map((l) => (l === 'unknown' ? 'Hours not known' : `${l} h`))]} align={['l', 'l', 'r', 'r', ...s.partsRangeLabels.map(() => 'r' as const)]}
            rows={s.parts.map((p) => [p.part, p.partNumber ?? '—', p.replaced, p.requested, ...s.partsRangeLabels.map((l) => {
              const c = p.byRange[l];
              return c ? `${c.replaced}${c.requested ? ` + ${c.requested}` : ''}` : '';
            })])} />
        </div>
      )}
      <p className="mt-3 text-xs text-text-muted">Fitted: installed at a completed job or entered in a tractor's service history. Proposed: put on a job but not (yet) fitted. Range cells read "fitted + proposed". Hours: the meter at the job, else the last reading before the part was added.</p>
    </Card>
  );
}

function Geography({ o }: { o: UsageOverview }) {
  const unknown = o.geography.find((g) => g.state === '(unknown)');
  return (
    <Card title="Engine hours by place (customer's district)">
      {o.geography.length === 0 ? <Empty>No tractors.</Empty> : (
        <SimpleTable head={['State', 'District / city', 'Tractors', 'With hours', 'Median hours', 'Average hours', 'Highest']} align={['l', 'l', 'r', 'r', 'r', 'r', 'r']}
          rows={o.geography.flatMap((g) => g.districts.map((d, i) => [i === 0 ? (g.state === '(unknown)' ? 'Not known' : g.state) : '', d.label === '(unknown)' ? 'Not known' : d.label, d.tractors, d.withHours, num(d.median), num(d.mean), num(d.max)]))} />
      )}
      <p className="mt-3 text-xs text-text-muted">From the district on the customer's profile, or their chosen saved place.{unknown ? ` ${unknown.tractors} tractor${unknown.tractors === 1 ? ' has' : 's have'} no known state.` : ''}</p>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------- time-based layer

function Trends({ query, initial, colourOf, brandName }: { query: string; initial: { from: string; to: string } | null; colourOf: (k: string) => string; brandName: (k: string) => string }) {
  const today = istDay(new Date());
  const [from, setFrom] = useState(initial?.from ?? istDay(new Date(Date.now() - 89 * DAY)));
  const [to, setTo] = useState(initial?.to ?? today);
  const spanDays = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
  const [gran, setGran] = useState<'day' | 'week' | 'month'>(spanDays <= 31 ? 'day' : spanDays <= 200 ? 'week' : 'month');
  const [compare, setCompare] = useState(true);
  const span = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1);
  const cTo = istDay(new Date(Date.parse(from) - DAY));
  const cFrom = istDay(new Date(Date.parse(from) - span * DAY));
  const params = `${query ? `${query}&` : ''}from=${from}&to=${to}&granularity=${gran}${compare ? `&compareFrom=${cFrom}&compareTo=${cTo}` : ''}`;
  const t = useQuery({ queryKey: ['usage-trends', params], queryFn: () => api.get<UsageTrends>(`admin/usage-analytics/trends?${params}`), enabled: from <= to, placeholderData: keepPreviousData });

  const change = (a: number, b: number | undefined) => (b === undefined ? null : b === 0 ? (a === 0 ? '±0' : 'new') : `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%`);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block"><span className="mb-1 block text-xs font-semibold text-text-muted">From</span><Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-text-muted">To</span><Input type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-text-muted">Group by</span>
          <Select value={gran} onChange={(e) => setGran(e.target.value as typeof gran)}><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option></Select>
        </label>
        <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />Compare with the {span} days before ({cFrom} to {cTo})</label>
      </div>

      {t.isError ? <ErrorBox error={t.error} /> : !t.data ? <Skeleton className="h-64" /> : (() => {
        const d = t.data;
        const c = d.current!;
        const p = d.comparison ?? undefined;
        return (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi icon="list" label="Readings saved" value={num(c.readings)} hint={`${c.customer} by customers · ${c.mechanic} by mechanics · ${c.admin} by admins${p ? ` · ${change(c.readings, p.readings)} vs before` : ''}`} />
              <Kpi icon="tractor" label="Tractors updated" value={num(c.tractors)} hint={p ? `${change(c.tractors, p.tractors)} vs before (${p.tractors})` : undefined} />
              <Kpi icon="gauge" label="Recorded difference" value={hoursText(c.increase)} hint={`sum of ${c.intervals} differences between successive readings${p ? ` · before: ${hoursText(p.increase)}` : ''}`} />
              <Kpi icon="clock" label="Not updated" value={num(d.notUpdated.total)} hint={`no hours, no date, or older than ${d.notUpdated.staleAfterDays} days`} />
            </div>

            <div className="grid gap-5 xl:grid-cols-2">
              <Card title={`Hour-meter readings saved per ${gran}`}>
                <ChartOrTable label="readings per period" isEmpty={d.periods.length === 0} empty="No readings were saved in this period. Readings are collected from now on; nothing earlier is filled in."
                  chart={<ColumnBars valueLabel="readings" rows={d.periods.map((x) => ({ key: x.period, label: periodLabel(x.period, gran), value: x.readings, tip: <><p>{x.readings} readings · {x.tractors} tractors</p><p className="text-text-muted">{x.customer} customer · {x.mechanic} mechanic · {x.admin} admin</p></> }))} />}
                  table={<SimpleTable head={['Period from', 'Readings', 'Tractors', 'Customer', 'Mechanic', 'Admin']} align={['l', 'r', 'r', 'r', 'r', 'r']} rows={d.periods.map((x) => [x.period, x.readings, x.tractors, x.customer, x.mechanic, x.admin])} />} />
              </Card>
              <Card title={`Recorded difference between readings, per ${gran}`}>
                <ChartOrTable label="recorded difference per period" isEmpty={d.periods.every((x) => x.recordedIncrease === 0)} empty="No pair of successive readings ends in this period yet."
                  chart={<ColumnBars valueLabel="hours recorded" format={(n) => hoursText(n)} rows={d.periods.map((x) => ({ key: x.period, label: periodLabel(x.period, gran), value: x.recordedIncrease }))} />}
                  table={<SimpleTable head={['Period from', 'Recorded difference']} align={['l', 'r']} rows={d.periods.map((x) => [x.period, hoursText(x.recordedIncrease)])} />} />
                <p className="mt-3 text-xs text-text-muted">Actual differences between two dated readings of the same tractor, placed in the period of the later reading. Not the hours worked in the period itself.</p>
              </Card>
            </div>

            <Card title={<span className="flex items-center gap-2">Estimated hours a day <Badge tone="warning">Estimate</Badge></span>}>
              {d.estimates.intervals === 0 ? (
                <Empty>Not enough history yet. An estimate needs two dated readings of the same tractor at least {d.estimates.minIntervalDays} day apart, ending in this period.</Empty>
              ) : (
                <div className="grid gap-5 lg:grid-cols-2">
                  <SimpleTable head={['Brand', 'Median h/day', 'Gaps', 'Tractors']} align={['l', 'r', 'r', 'r']}
                    rows={d.estimates.byBrand.map((b) => [<span key="b" className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: colourOf(b.key) }} />{brandName(b.key)}</span>, num(b.medianHoursPerDay), b.intervals, b.tractors])} />
                  <SimpleTable head={['Model', 'Median h/day', 'Gaps', 'Tractors']} align={['l', 'r', 'r', 'r']} rows={d.estimates.byModel.map((m) => [m.label, num(m.medianHoursPerDay), m.intervals, m.tractors])} />
                </div>
              )}
              <p className="mt-3 text-xs text-text-muted">For each gap between two readings: the difference divided by the days between them. It assumes even use over the gap, which is rarely true; treat few gaps as a weak signal.</p>
            </Card>

            <div className="grid gap-5 xl:grid-cols-2">
              <Card title="Tractors with increasing use">
                {d.increasing.length === 0 ? <p className="py-6 text-center text-sm text-text-muted">None yet: this needs three dated readings of a tractor.</p> : (
                  <SimpleTable head={['Tractor', 'Hours', 'Earlier gap', 'Latest gap']} align={['l', 'r', 'r', 'r']}
                    rows={d.increasing.map((x) => [<Link key="l" href={`/usage/tractors/${x.tractorId}`} className="font-semibold hover:underline">{x.brand} {x.model}</Link>, num(x.hours), `${num(x.previousHoursPerDay)} h/day`, `${num(x.latestHoursPerDay)} h/day`])} />
                )}
              </Card>
              <Card title="Not updated recently (oldest first)">
                {d.notUpdated.items.length === 0 ? <p className="py-6 text-center text-sm text-text-muted">Every tractor here has a current reading.</p> : (
                  <SimpleTable head={['Tractor', 'Hours', 'Last reading', 'Added']} align={['l', 'r', 'l', 'l']}
                    rows={d.notUpdated.items.map((x) => [<Link key="l" href={`/usage/tractors/${x.tractorId}`} className="font-semibold hover:underline">{x.brand} {x.model}</Link>, num(x.hours), x.hours === null ? 'never given' : x.hoursAt ? dateOnly(x.hoursAt) : 'date not known', dateOnly(x.registeredAt)])} />
                )}
                {d.notUpdated.total > d.notUpdated.items.length && <p className="mt-2 text-xs text-text-muted">Showing {d.notUpdated.items.length} of {d.notUpdated.total}.</p>}
              </Card>
            </div>
          </>
        );
      })()}
    </div>
  );
}

const periodLabel = (p: string, g: 'day' | 'week' | 'month') => {
  const d = new Date(`${p}T00:00:00Z`);
  return g === 'month' ? d.toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'short', year: '2-digit' }) : d.toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' });
};
