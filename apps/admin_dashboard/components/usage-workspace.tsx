'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import { Pager, useDebounced } from '@/components/intelligence';
import { Badge, Button, ErrorBox, Input, Modal, Notice, Select, Skeleton, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateOnly, dateTime, words } from '@/lib/format';
import {
  BASIS_TEXT, hoursText, istDay, num, ORIGIN_LABEL, PERIOD_PRESETS, presetRange, serverParams, SOURCE_LABEL, withoutPeriod,
  type PeriodBasis, type PeriodSummary, type TractorIds, type UsageFilters, type UsageTractorProfile, type UsageTractorRow,
} from '@/lib/usage';

// ================================================================================================ reporting period

const BASES: PeriodBasis[] = ['registered', 'reading', 'updated', 'not_updated'];
const BASIS_COUNT: Record<PeriodBasis, keyof PeriodSummary> = { registered: 'registered', reading: 'withReading', updated: 'updated', not_updated: 'notUpdated' };

/**
 * The time-range bar above the charts: presets or a custom range, then WHICH tractors the period means. The four counts
 * are different sets (see BASIS_TEXT) and are shown side by side so they are never confused with each other.
 */
export function PeriodBar({ value, onChange }: { value: UsageFilters; onChange: (f: UsageFilters) => void }) {
  const today = istDay(new Date());
  const [from, setFrom] = useState(value.periodFrom ?? '');
  const [to, setTo] = useState(value.periodTo ?? '');
  useEffect(() => { setFrom(value.periodFrom ?? ''); setTo(value.periodTo ?? ''); }, [value.periodFrom, value.periodTo]);
  const custom = value.periodPreset === 'custom';
  const active = Boolean(value.periodFrom && value.periodTo);
  const summaryParams = active ? `${serverParams(withoutPeriod(value))}&periodFrom=${value.periodFrom}&periodTo=${value.periodTo}` : '';
  const summary = useQuery({
    queryKey: ['usage-period', summaryParams],
    queryFn: () => api.get<PeriodSummary>(`admin/usage-analytics/period-summary?${summaryParams}`),
    enabled: active,
    placeholderData: keepPreviousData,
  });

  const pick = (key: string) => {
    if (key === 'all') return onChange({ ...withoutPeriod(value) });
    if (key === 'custom') return onChange({ ...value, periodPreset: 'custom', periodFrom: value.periodFrom ?? presetRange('30d', today).from, periodTo: value.periodTo ?? today, periodBasis: value.periodBasis ?? 'reading' });
    const r = presetRange(key, today);
    onChange({ ...value, periodPreset: key, periodFrom: r.from, periodTo: r.to, periodBasis: value.periodBasis ?? 'reading' });
  };
  const applyCustom = () => from && to && from <= to && onChange({ ...value, periodPreset: 'custom', periodFrom: from, periodTo: to, periodBasis: value.periodBasis ?? 'reading' });
  const presetOn = (k: string) => (k === 'all' ? !active : value.periodPreset === k);

  return (
    <section aria-label="Reporting period" className="shadow-card mb-5 rounded-lg border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Icon name="calendar" size={17} />Time range</h2>
        <div role="radiogroup" aria-label="Time range" className="flex flex-wrap gap-1.5">
          {[{ key: 'all', label: 'All time' }, ...PERIOD_PRESETS, { key: 'custom', label: 'Custom range' }].map((p) => (
            <button key={p.key} type="button" role="radio" aria-checked={presetOn(p.key)} onClick={() => pick(p.key)}
              className={`rounded-full border px-3 py-1.5 text-[13px] font-semibold transition-colors ${presetOn(p.key) ? 'border-secondary bg-secondary text-on-secondary' : 'border-border-strong bg-surface text-text hover:bg-background'}`}>
              {p.label}
            </button>
          ))}
        </div>
        {active && <span className="ml-auto text-xs text-text-muted">{value.periodFrom === value.periodTo ? dateOnly(`${value.periodFrom}T12:00:00+05:30`) : `${dateOnly(`${value.periodFrom}T12:00:00+05:30`)} – ${dateOnly(`${value.periodTo}T12:00:00+05:30`)}`} · India time</span>}
      </div>
      {custom && (
        <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
          <label className="block"><span className="mb-1 block text-xs font-semibold text-text-muted">From date</span><Input type="date" value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} aria-label="From date" /></label>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-text-muted">To date</span><Input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} aria-label="To date" /></label>
          <Button variant="secondary" disabled={!from || !to || from > to || (from === value.periodFrom && to === value.periodTo)} onClick={applyCustom}>Apply</Button>
          {from && to && from > to && <span className="pb-2 text-sm text-danger">The end date is before the start date.</span>}
        </div>
      )}
      {active ? (
        <div className="p-4">
          {summary.isError ? <ErrorBox error={summary.error} /> : (
            <>
              <div role="radiogroup" aria-label="Which tractors" className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {BASES.map((b) => {
                  const on = value.periodBasis === b;
                  const n = summary.data?.[BASIS_COUNT[b]] as number | undefined;
                  return (
                    <button key={b} type="button" role="radio" aria-checked={on} onClick={() => onChange({ ...value, periodBasis: b })}
                      className={`rounded-lg border p-3 text-left transition-[border-color,box-shadow,background-color] ${on ? 'border-primary bg-primary-subtle/60 shadow-[0_0_0_1px_var(--color-primary)]' : 'border-border hover:border-border-strong hover:bg-background'}`}>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="text-[13px] font-semibold text-text">{BASIS_TEXT[b].label}</span>
                        <span className="text-xl font-semibold tabular-nums text-text">{n === undefined ? '…' : num(n)}</span>
                      </span>
                      <span className="mt-1 block text-xs text-text-muted">{BASIS_TEXT[b].hint}</span>
                    </button>
                  );
                })}
              </div>
              {summary.data && (
                <p className="mt-3 text-xs text-text-muted">
                  {num(summary.data.existing)} tractors existed by the end of the period; {num(summary.data.readings)} counted reading{summary.data.readings === 1 ? ' was' : 's were'} taken during it.
                  {value.periodBasis && ` Charts and table below: ${BASIS_TEXT[value.periodBasis].label.toLowerCase()}. ${BASIS_TEXT[value.periodBasis].hours}.`}
                  {' '}A tractor without a reading in the period is never given one: its later reading is not used.
                </p>
              )}
            </>
          )}
        </div>
      ) : (
        <p className="px-4 py-3 text-xs text-text-muted">All registered tractors, each with its current reading. Choose a time range to see which tractors were registered, read or updated in it.</p>
      )}
    </section>
  );
}

// ================================================================================================ tractor side panel

/** The details of one tractor in a panel over the chart, with the way to its full profile page. */
export function TractorDrawer({ id, onClose, selected, onToggleSelect }: { id: string; onClose: () => void; selected: boolean; onToggleSelect: (item: SelItem) => void }) {
  const q = useQuery({ queryKey: ['usage-tractor', id], queryFn: () => api.get<UsageTractorProfile>(`admin/usage-analytics/tractors/${id}`) });
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    panel.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  const d = q.data;
  const t = d?.tractor;
  const counted = d?.readings.filter((r) => r.status === 'ACTIVE') ?? [];
  const reminders = (d?.maintenance.reminders ?? []).filter((r) => r.status === 'DUE' || r.status === 'OVERDUE' || r.hoursRemaining !== null || r.dueOn);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#1d2320]/35" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Tractor details" className="tm-drawer flex h-full w-full max-w-[520px] flex-col bg-surface shadow-[-12px_0_32px_rgb(29_35_32/0.18)] outline-none">
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">Tractor details</p>
            <h2 className="mt-0.5 truncate text-lg font-semibold">{t ? `${t.brand} ${t.model}` : 'Loading…'}</h2>
            {t?.variant && <p className="text-sm text-text-muted">{t.variant}</p>}
          </div>
          <button aria-label="Close" onClick={onClose} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-background hover:text-text"><Icon name="x" size={18} /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {q.isError ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !d || !t ? <Spinner label="Loading the tractor…" /> : (
            <div className="space-y-5 text-sm">
              <div className="grid grid-cols-3 gap-3 rounded-lg bg-background p-3">
                <Fig label="Current reading" value={hoursText(t.hours)} hint={t.hoursAt ? dateOnly(t.hoursAt) : t.hours === null ? 'never given' : 'date not known'} />
                <Fig label="First recorded" value={hoursText(t.initialHours)} hint={t.initialHoursAt ? dateOnly(t.initialHoursAt) : undefined} />
                <Fig label="Readings" value={num(counted.length)} hint={t.stale ? 'out of date' : t.hours !== null ? 'current' : undefined} />
              </div>
              <Block title="Tractor">
                <Pairs items={[
                  ['Tractor ID', <span key="i" className="break-all font-mono text-xs">{t.id}</span>],
                  ['Registration', t.registrationNumber ?? '—'],
                  ['Horsepower', t.hp !== null ? `${t.hp} HP` : '—'],
                  ['Year made', t.manufacturingYear ?? '—'],
                  ['Year bought', t.purchaseYear ?? '—'],
                  ['Last hour update', t.hoursAt ? dateTime(t.hoursAt) : '—'],
                ]} />
              </Block>
              <Block title="Customer">
                <Pairs items={[
                  ['Name', <Link key="c" href={`/customers/${t.customer.id}`} className="font-semibold text-primary hover:underline">{t.customer.name}</Link>],
                  ['Phone', t.customer.phone ?? '—'],
                  ['Account', t.customer.status === 'ACTIVE' ? 'Active' : 'Suspended'],
                  ['Location', [t.village, t.district, t.state].filter(Boolean).join(', ') || t.locationLabel || '—'],
                ]} />
              </Block>
              <Block title={`Engine-hour history (${d.readings.length})`}>
                {d.readings.length === 0 ? <p className="text-text-muted">No dated readings.</p> : (
                  <ul className="divide-y divide-border">
                    {[...d.readings].reverse().map((r) => (
                      <li key={r.id} className="flex items-start justify-between gap-3 py-2">
                        <div>
                          <p className={r.status === 'ACTIVE' ? 'font-semibold' : 'text-text-muted line-through'}>{hoursText(r.hours)}{r.deltaHours !== null && <span className="ml-1.5 text-xs font-normal text-text-muted">{r.deltaHours >= 0 ? '+' : ''}{num(r.deltaHours)} h</span>}</p>
                          <p className="text-xs text-text-muted">{dateTime(r.at)} · {SOURCE_LABEL[r.source]} · {ORIGIN_LABEL[r.origin]}</p>
                        </div>
                        <span className="flex flex-wrap justify-end gap-1">
                          {r.status !== 'ACTIVE' && <Badge>{r.status === 'CORRECTED' ? 'Corrected' : 'Withdrawn'}</Badge>}
                          {r.verification === 'VERIFIED' && <Badge tone="success">Verified</Badge>}
                          {r.flagReason && !r.reviewed && <Badge tone="brand">To review</Badge>}
                          {r.photoUrl && <a href={`/api/bff${r.photoUrl}`} target="_blank" rel="noreferrer" className="text-xs font-semibold text-primary hover:underline">Meter photo</a>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Block>
              <Block title="Upcoming maintenance">
                {reminders.length === 0 ? <p className="text-text-muted">Nothing can be worked out yet (no interval or no service on record).</p> : (
                  <ul className="divide-y divide-border">
                    {reminders.map((r) => (
                      <li key={r.task} className="flex items-center justify-between gap-3 py-2">
                        <span>{r.label}{r.verified === false && <span className="block text-xs text-warning">unverified interval</span>}</span>
                        <span className="text-right">
                          <Badge tone={r.status === 'OVERDUE' ? 'danger' : r.status === 'DUE' ? 'warning' : 'neutral'}>{words(r.status)}</Badge>
                          <span className="block text-xs text-text-muted">{r.dueAtHours !== null ? `at ${hoursText(r.dueAtHours)}` : r.dueOn ? `by ${r.dueOn}` : ''}{r.hoursRemaining !== null ? ` · ${num(r.hoursRemaining)} h left` : ''}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Block>
              <Block title={`Service records (${d.services.length})`}>
                {d.services.length === 0 ? <p className="text-text-muted">No service records.</p> : (
                  <ul className="divide-y divide-border">{d.services.map((s) => <li key={s.id} className="flex justify-between gap-3 py-1.5"><span>{s.task ? words(s.task) : s.description}{s.partNumber && <span className="block text-xs text-text-muted">Part {s.partNumber}</span>}</span><span className="text-right text-xs text-text-muted">{s.performedOn.slice(0, 10)}<span className="block">{s.engineHours !== null ? hoursText(s.engineHours) : ''}</span></span></li>)}</ul>
                )}
              </Block>
              <Block title={`Spare parts (${d.parts.length})`}>
                {d.parts.length === 0 ? <p className="text-text-muted">No parts on this tractor's jobs.</p> : (
                  <ul className="divide-y divide-border">{d.parts.map((p) => <li key={p.id} className="flex justify-between gap-3 py-1.5"><span>{p.name}{p.partNumber && <span className="block text-xs text-text-muted">{p.partNumber}</span>}</span><span className="text-right text-xs text-text-muted">{words(p.status)} · {p.bookingNo}</span></li>)}</ul>
                )}
              </Block>
              <Block title={`Bookings (${d.bookings.length})`}>
                {d.bookings.length === 0 ? <p className="text-text-muted">No bookings.</p> : (
                  <ul className="divide-y divide-border">{d.bookings.map((b) => <li key={b.id} className="flex justify-between gap-3 py-1.5"><Link href={`/bookings/${b.id}`} className="font-semibold hover:underline">{b.bookingNo}</Link><span className="text-xs text-text-muted">{words(b.requestKind)} · {words(b.status)}{b.hoursAtService !== null ? ` · ${hoursText(b.hoursAtService)}` : ''}</span></li>)}</ul>
                )}
              </Block>
              <p className="text-xs text-text-muted">Figures worked out {dateTime(d.generatedAt)}.</p>
            </div>
          )}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
          <Button variant="secondary" disabled={!t} onClick={() => t && onToggleSelect({ id: t.id, name: `${t.brand} ${t.model}`, registration: t.registrationNumber, customerId: t.customer.id, customer: t.customer.name })} aria-pressed={selected}><Icon name={selected ? 'check' : 'list'} size={15} />{selected ? 'Selected' : 'Select for a notification'}</Button>
          <Link href={`/usage/tractors/${id}`} className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-on-primary shadow-xs hover:bg-primary-hover">View Complete Tractor Profile</Link>
        </footer>
      </div>
    </div>
  );
}

const Fig = ({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) => (
  <div><p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{label}</p><p className="mt-0.5 font-semibold tabular-nums">{value}</p>{hint && <p className="text-xs text-text-muted">{hint}</p>}</div>
);
const Block = ({ title, children }: { title: string; children: ReactNode }) => (
  <section><h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-text-muted">{title}</h3>{children}</section>
);
const Pairs = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-1.5">{items.map(([k, v]) => <div key={k} className="contents"><dt className="text-text-muted">{k}</dt><dd className="min-w-0">{v}</dd></div>)}</dl>
);

// ================================================================================================ records + selection

export interface SelItem { id: string; name: string; registration: string | null; customerId: string; customer: string }
export type Selection = Map<string, SelItem>;

const asSel = (r: UsageTractorRow): SelItem => ({ id: r.id, name: `${r.brand} ${r.model}`, registration: r.registrationNumber, customerId: r.customer.id, customer: r.customer.name });

function serviceStatus(r: UsageTractorRow, due: ReadonlySet<string>) {
  if (due.has(r.id)) return <Badge tone="warning">Maintenance due</Badge>;
  if (r.lastServiceAt) return <span className="text-text">Serviced <span className="block text-xs text-text-muted">{dateOnly(r.lastServiceAt)}</span></span>;
  return <span className="text-text-muted">No service yet</span>;
}

/**
 * The filtered tractors, a page at a time from the server, with a checkbox per row. The selection survives paging; it is
 * cleared (and the admin told) when the filters or the search change, because it would no longer match what is listed.
 */
export function TractorRecords({ query, basis, dueIds, selection, setSelection, onOpen }: {
  query: string;
  basis?: PeriodBasis;
  dueIds: ReadonlySet<string>;
  selection: Selection;
  setSelection: (s: Selection) => void;
  onOpen: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('updated');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [askAll, setAskAll] = useState(false);
  const [cleared, setCleared] = useState(false);
  const search = useDebounced(q, 300);
  const setKey = `${query}|${search}`;
  const lastKey = useRef(setKey);
  useEffect(() => {
    setPage(1);
    if (lastKey.current !== setKey) {
      lastKey.current = setKey;
      if (selection.size > 0) { setSelection(new Map()); setCleared(true); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setKey]);
  useEffect(() => setPage(1), [sort, dir]);
  const params = `${query ? `${query}&` : ''}${search ? `q=${encodeURIComponent(search)}&` : ''}sort=${sort}&dir=${dir}`;
  const list = useQuery({ queryKey: ['usage-tractors', params, page], queryFn: () => api.get<{ items: UsageTractorRow[]; total: number; page: number; pageSize: number }>(`admin/usage-analytics/tractors?${params}&page=${page}&pageSize=25`), placeholderData: keepPreviousData });
  const rows = list.data?.items ?? [];
  const pageAll = rows.length > 0 && rows.every((r) => selection.has(r.id));
  const pageSome = rows.some((r) => selection.has(r.id));
  const headerBox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (headerBox.current) headerBox.current.indeterminate = pageSome && !pageAll; }, [pageSome, pageAll]);

  const toggle = (r: UsageTractorRow) => {
    const next = new Map(selection);
    if (next.has(r.id)) next.delete(r.id); else next.set(r.id, asSel(r));
    setSelection(next);
    setCleared(false);
  };
  const togglePage = () => {
    const next = new Map(selection);
    if (pageAll) rows.forEach((r) => next.delete(r.id)); else rows.forEach((r) => next.set(r.id, asSel(r)));
    setSelection(next);
    setCleared(false);
  };

  async function exportCsv() {
    setExporting(true);
    try {
      const res = await fetch(`/api/bff/admin/usage-analytics/tractors.csv?${params}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`Export failed (${res.status}).`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `tractor-usage-${istDay(new Date())}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  }

  const total = list.data?.total ?? 0;
  return (
    <section className="mt-6" aria-label="Tractor records">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold">Tractor records</h2>
          <p className="text-xs text-text-muted">Same filters and time range as the charts{basis ? ` (${BASIS_TEXT[basis].label.toLowerCase()})` : ''}. <strong className="text-text">{num(total)}</strong> matching tractor{total === 1 ? '' : 's'}.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-72"><Input placeholder="Search tractor ID, customer, phone, model" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tractors" /></div>
          <div className="w-48">
            <Select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by">
              <option value="updated">Last reading update</option>
              <option value="hours">Engine hours</option>
              <option value="registered">Date added</option>
              <option value="readings">Number of readings</option>
              <option value="brand">Brand and model</option>
              <option value="customer">Customer</option>
            </Select>
          </div>
          <Button variant="secondary" onClick={() => setDir(dir === 'asc' ? 'desc' : 'asc')} aria-label={`Order: ${dir === 'asc' ? 'ascending' : 'descending'}`}>{dir === 'asc' ? 'Low → high' : 'High → low'}</Button>
          <Button variant="secondary" onClick={exportCsv} loading={exporting}><Icon name="download" size={16} />Export CSV</Button>
        </div>
      </div>

      {cleared && <div className="mb-3"><Notice tone="info">The selection was cleared because the filters or the search changed.</Notice></div>}
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <Button small variant="secondary" disabled={rows.length === 0} onClick={togglePage}>{pageAll ? 'Unselect this page' : 'Select this page'}</Button>
        <Button small variant="secondary" disabled={total === 0} onClick={() => setAskAll(true)}>Select all {num(total)} matching</Button>
        {selection.size > 0 && <Button small variant="ghost" onClick={() => setSelection(new Map())}>Clear selection</Button>}
      </div>

      {list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !list.data ? <Skeleton className="h-48" /> : rows.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface py-10 text-center text-sm text-text-muted">No tractors match{search ? ' this search' : ''}.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-card">
          <table className="w-full min-w-[1100px] text-left text-sm">
            <thead className="border-b border-border bg-background text-xs uppercase tracking-wide text-text-muted">
              <tr>
                <th className="w-10 px-3 py-3"><input ref={headerBox} type="checkbox" checked={pageAll} onChange={togglePage} aria-label="Select every tractor on this page" /></th>
                {['Tractor ID', 'Customer', 'Brand', 'Model', 'HP', 'Engine hours', 'Last reading update', 'Location', 'Service status', ''].map((h, i) => (
                  <th key={h || i} className={`whitespace-nowrap px-3 py-3 font-semibold ${['HP', 'Engine hours'].includes(h) ? 'text-right' : ''}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => {
                const on = selection.has(r.id);
                return (
                  <tr key={r.id} onClick={() => onOpen(r.id)} className={`cursor-pointer transition-colors ${on ? 'bg-primary-subtle/50 hover:bg-primary-subtle/70' : 'hover:bg-background'}`}>
                    <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={on} onChange={() => toggle(r)} aria-label={`Select ${r.brand} ${r.model} of ${r.customer.name}`} /></td>
                    <td className="px-3 py-3"><span className="font-mono text-xs" title={r.id}>{r.id.slice(0, 8)}</span>{r.registrationNumber && <span className="block text-xs text-text-muted">{r.registrationNumber}</span>}</td>
                    <td className="px-3 py-3"><p>{r.customer.name}</p><p className="text-xs text-text-muted">{r.customer.phone}{r.customer.status !== 'ACTIVE' ? ' · suspended' : ''}</p></td>
                    <td className="px-3 py-3">{r.brand}</td>
                    <td className="px-3 py-3">{r.model}{r.variant && <span className="block text-xs text-text-muted">{r.variant}</span>}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.hp ?? '—'}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{r.hours === null ? <span className="text-text-muted">not given</span> : hoursText(r.hours)}</td>
                    <td className="px-3 py-3">{r.hoursAt ? dateOnly(r.hoursAt) : r.hours === null ? '—' : 'date not known'}<span className="mt-1 flex flex-wrap gap-1">{r.stale && <Badge tone="warning">Out of date</Badge>}{r.flagged && <Badge tone="brand">Review</Badge>}{r.verified && <Badge tone="success">Verified</Badge>}</span></td>
                    <td className="px-3 py-3">{[r.district, r.state].filter(Boolean).join(', ') || <span className="text-text-muted">—</span>}</td>
                    <td className="px-3 py-3">{serviceStatus(r, dueIds)}</td>
                    <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}><Button small variant="ghost" onClick={() => onOpen(r.id)}>View</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {list.data && <Pager page={page} pageSize={25} total={total} onPage={setPage} />}

      {askAll && <SelectAllDialog params={`${query ? `${query}&` : ''}${search ? `q=${encodeURIComponent(search)}` : ''}`} total={total} onClose={() => setAskAll(false)} onDone={(items) => { setSelection(new Map(items.map((i) => [i.id, i]))); setCleared(false); setAskAll(false); }} />}
    </section>
  );
}

/** "Select all matching": asks first, then fetches every matching id from the server (never every record's details). */
function SelectAllDialog({ params, total, onClose, onDone }: { params: string; total: number; onClose: () => void; onDone: (items: SelItem[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.get<TractorIds>(`admin/usage-analytics/tractors/ids?${params}`);
      if (r.tooMany) {
        setError(`These filters match ${num(r.total)} tractors; at most ${num(r.max)} can be selected at once (the notification limit). Narrow the filters.`);
        return;
      }
      onDone(r.items.map((i) => ({ id: i.id, name: i.name, registration: i.registration, customerId: i.customerId, customer: i.customer })));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not select them.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Select every matching tractor?" onClose={onClose}>
      <p className="text-sm">This selects all <strong>{num(total)}</strong> tractors that match the current filters, time range and search, on every page, not just the {Math.min(25, total)} on screen.</p>
      <p className="mt-2 text-sm text-text-muted">It replaces the current selection.</p>
      {error && <div className="mt-3"><Notice tone="danger">{error}</Notice></div>}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={go} loading={busy}>Select {num(total)} tractors</Button>
      </div>
    </Modal>
  );
}

// ================================================================================================ hand-over to notifications

/** sessionStorage key carrying the chosen tractors to the existing message editor (ids can be thousands: too long for a URL). */
export const HANDOFF_KEY = 'tm.notify.handoff';
export interface Handoff { tractors: SelItem[]; customers: number; source: string; at: number }

/** Sticky bar while tractors are selected: counts and the way into the existing notification workflow. */
export function SelectionBar({ selection, onClear, canSend, source }: { selection: Selection; onClear: () => void; canSend: boolean; source: string }) {
  const router = useRouter();
  if (selection.size === 0) return null;
  const customers = new Set([...selection.values()].map((s) => s.customerId)).size;
  const send = () => {
    const h: Handoff = { tractors: [...selection.values()], customers, source, at: Date.now() };
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(h));
    router.push('/messaging/campaigns/new?from=usage');
  };
  return (
    <div className="sticky bottom-4 z-30 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-secondary/30 bg-secondary px-5 py-3 text-on-secondary shadow-[0_10px_30px_rgb(23_75_50/0.35)]" role="region" aria-label="Selected tractors">
      <p className="text-sm"><strong className="text-lg tabular-nums">{num(selection.size)}</strong> tractor{selection.size === 1 ? '' : 's'} selected · <strong className="tabular-nums">{num(customers)}</strong> unique customer{customers === 1 ? '' : 's'}</p>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onClear} className="rounded-md px-3 py-2 text-sm font-semibold text-on-secondary/90 hover:bg-white/10">Clear selection</button>
        <span title={canSend ? undefined : 'Needs the "Send notifications" permission'}>
          <Button variant="brand" disabled={!canSend} onClick={send}><Icon name="send" size={15} />Send Notification</Button>
        </span>
      </div>
    </div>
  );
}
