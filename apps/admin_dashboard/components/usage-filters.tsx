'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { Button, Input, Select } from '@/components/ui';
import { activeFilterCount, EMPTY_FILTERS, type UsageFilters, type UsageOptions } from '@/lib/usage';

/** A dropdown of checkboxes (brands, models, variants). */
function MultiSelect({ label, options, value, onChange }: { label: string; options: { key: string; label: string; count?: number }[]; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const text = value.length === 0 ? `All ${label.toLowerCase()}` : value.length === 1 ? (options.find((o) => o.key === value[0])?.label ?? '1 chosen') : `${value.length} chosen`;
  return (
    <div ref={box} className="relative min-w-[11rem]">
      <span className="mb-1 block text-xs font-semibold text-text-muted">{label}</span>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="listbox" className="flex h-10 w-full items-center justify-between gap-2 rounded-md border border-border-strong bg-surface px-3 text-left text-sm">
        <span className="truncate">{text}</span>
        <Icon name="chevronDown" size={16} />
      </button>
      {open && (
        <div role="listbox" aria-multiselectable className="absolute z-20 mt-1 max-h-72 w-72 overflow-y-auto rounded-md border border-border bg-surface p-1 shadow-[0_8px_24px_rgb(29_35_32/0.16)]">
          {options.length === 0 && <p className="px-3 py-2 text-sm text-text-muted">Nothing to choose.</p>}
          {value.length > 0 && <button type="button" className="w-full rounded px-3 py-1.5 text-left text-xs font-semibold text-primary hover:bg-primary-subtle" onClick={() => onChange([])}>Clear</button>}
          {options.map((o) => {
            const on = value.includes(o.key);
            return (
              <label key={o.key} className="flex cursor-pointer items-center gap-2 rounded px-3 py-1.5 text-sm hover:bg-background">
                <input type="checkbox" checked={on} onChange={() => onChange(on ? value.filter((v) => v !== o.key) : [...value, o.key])} />
                <span className="flex-1 truncate">{o.label}</span>
                {o.count !== undefined && <span className="text-xs text-text-muted tabular-nums">{o.count}</span>}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

const Labelled = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block min-w-[8rem]">
    <span className="mb-1 block text-xs font-semibold text-text-muted">{label}</span>
    {children}
  </label>
);

/** Every filter, in one panel above the charts. The common ones are always shown; the rest open with "More filters". */
export function UsageFilterBar({ value, onChange, options }: { value: UsageFilters; onChange: (f: UsageFilters) => void; options: UsageOptions | undefined }) {
  const [more, setMore] = useState(false);
  const set = <K extends keyof UsageFilters>(k: K, v: UsageFilters[K]) => onChange({ ...value, [k]: v });
  const brands = options?.brands ?? [];
  const models = (options?.models ?? []).filter((m) => value.brand.length === 0 || value.brand.includes(m.brandKey));
  const variants = (options?.variants ?? []).filter((v) => value.model.length === 0 || value.model.includes(v.modelKey));
  const districts = (options?.districts ?? []).filter((d) => !value.state || d.state === value.state);
  const n = activeFilterCount(value);
  const ranges = options?.settings.hourRangeLabels ?? [];
  const bounds = options?.settings.hourRanges ?? [];
  const rangeValue = (() => {
    const i = ranges.findIndex((_, idx) => String(idx === 0 ? 0 : bounds[idx - 1]) === (value.hoursMin ?? '') && String(bounds[idx] ?? '') === (value.hoursMax ?? ''));
    return i < 0 ? '' : String(i);
  })();
  const num = (s: string) => s.replace(/[^0-9.]/g, '');

  return (
    <section aria-label="Filters" className="shadow-card mb-5 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-end gap-3">
        <MultiSelect label="Brands" value={value.brand} onChange={(v) => onChange({ ...value, brand: v, model: [], variant: [] })} options={brands.map((b) => ({ key: b.key, label: b.label, count: b.tractors }))} />
        <MultiSelect label="Models" value={value.model} onChange={(v) => onChange({ ...value, model: v, variant: [] })} options={models.map((m) => ({ key: m.key, label: m.label, count: m.tractors }))} />
        <Labelled label="Engine-hour range">
          <Select value={rangeValue} onChange={(e) => {
            const i = e.target.value === '' ? -1 : Number(e.target.value);
            onChange({ ...value, hoursMin: i < 0 ? undefined : String(i === 0 ? 0 : bounds[i - 1]), hoursMax: i < 0 || bounds[i] === undefined ? undefined : String(bounds[i]) });
          }}>
            <option value="">Any hours</option>
            {ranges.map((r, i) => <option key={r} value={i}>{r} h</option>)}
          </Select>
        </Labelled>
        <Labelled label="Reading">
          <Select value={value.reading ?? ''} onChange={(e) => set('reading', e.target.value as UsageFilters['reading'])}>
            <option value="">All tractors</option>
            <option value="with">Hours known</option>
            <option value="none">No hours given</option>
            <option value="current">Up to date</option>
            <option value="stale">Out of date</option>
            <option value="flagged">Awaiting review</option>
            <option value="verified">Latest reading verified</option>
          </Select>
        </Labelled>
        <Labelled label="State">
          <Select value={value.state ?? ''} onChange={(e) => onChange({ ...value, state: e.target.value || undefined, district: undefined })}>
            <option value="">All states</option>
            {(options?.states ?? []).map((s) => <option key={s} value={s}>{s === '(unknown)' ? 'Not known' : s}</option>)}
          </Select>
        </Labelled>
        <Labelled label="District / city">
          <Select value={value.district ?? ''} onChange={(e) => set('district', e.target.value || undefined)}>
            <option value="">All districts</option>
            {[...new Set(districts.map((d) => d.district))].map((d) => <option key={d} value={d}>{d === '(unknown)' ? 'Not known' : d}</option>)}
          </Select>
        </Labelled>
        <div className="flex gap-2 pb-0.5">
          <Button variant="secondary" onClick={() => setMore(!more)} aria-expanded={more}><Icon name="filter" size={16} />{more ? 'Fewer filters' : 'More filters'}</Button>
          <Button variant="ghost" disabled={n === 0} onClick={() => onChange(EMPTY_FILTERS)}>Reset filters{n > 0 ? ` (${n})` : ''}</Button>
        </div>
      </div>
      {more && (
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 sm:grid-cols-3 lg:grid-cols-6">
          <div className="col-span-2 sm:col-span-1"><MultiSelect label="Variants" value={value.variant} onChange={(v) => set('variant', v)} options={variants.map((v) => ({ key: v.key, label: v.label, count: v.tractors }))} /></div>
          <Labelled label="HP from"><Input inputMode="numeric" value={value.hpMin ?? ''} onChange={(e) => set('hpMin', num(e.target.value) || undefined)} placeholder={options?.years?.hp_min?.toString() ?? ''} /></Labelled>
          <Labelled label="HP to"><Input inputMode="numeric" value={value.hpMax ?? ''} onChange={(e) => set('hpMax', num(e.target.value) || undefined)} placeholder={options?.years?.hp_max?.toString() ?? ''} /></Labelled>
          <Labelled label="Hours from"><Input inputMode="numeric" value={value.hoursMin ?? ''} onChange={(e) => set('hoursMin', num(e.target.value) || undefined)} /></Labelled>
          <Labelled label="Hours below"><Input inputMode="numeric" value={value.hoursMax ?? ''} onChange={(e) => set('hoursMax', num(e.target.value) || undefined)} /></Labelled>
          <Labelled label="Year made from"><Input inputMode="numeric" maxLength={4} value={value.madeFrom ?? ''} onChange={(e) => set('madeFrom', num(e.target.value) || undefined)} placeholder={options?.years?.made_min?.toString() ?? ''} /></Labelled>
          <Labelled label="Year made to"><Input inputMode="numeric" maxLength={4} value={value.madeTo ?? ''} onChange={(e) => set('madeTo', num(e.target.value) || undefined)} placeholder={options?.years?.made_max?.toString() ?? ''} /></Labelled>
          <Labelled label="Year bought from"><Input inputMode="numeric" maxLength={4} value={value.boughtFrom ?? ''} onChange={(e) => set('boughtFrom', num(e.target.value) || undefined)} placeholder={options?.years?.bought_min?.toString() ?? ''} /></Labelled>
          <Labelled label="Year bought to"><Input inputMode="numeric" maxLength={4} value={value.boughtTo ?? ''} onChange={(e) => set('boughtTo', num(e.target.value) || undefined)} placeholder={options?.years?.bought_max?.toString() ?? ''} /></Labelled>
          <Labelled label="Added from"><Input type="date" value={value.registeredFrom ?? ''} onChange={(e) => set('registeredFrom', e.target.value || undefined)} /></Labelled>
          <Labelled label="Added to"><Input type="date" value={value.registeredTo ?? ''} onChange={(e) => set('registeredTo', e.target.value || undefined)} /></Labelled>
          <Labelled label="Last reading from"><Input type="date" value={value.readingFrom ?? ''} onChange={(e) => set('readingFrom', e.target.value || undefined)} /></Labelled>
          <Labelled label="Last reading to"><Input type="date" value={value.readingTo ?? ''} onChange={(e) => set('readingTo', e.target.value || undefined)} /></Labelled>
          <Labelled label="Service history">
            <Select value={value.service ?? ''} onChange={(e) => set('service', e.target.value as UsageFilters['service'])}>
              <option value="">Any</option>
              <option value="serviced">Serviced at least once</option>
              <option value="never">Never serviced</option>
            </Select>
          </Labelled>
          <Labelled label="Customer">
            <Select value={value.customer ?? ''} onChange={(e) => set('customer', e.target.value as UsageFilters['customer'])}>
              <option value="">Any</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </Select>
          </Labelled>
        </div>
      )}
    </section>
  );
}
