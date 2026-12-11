'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/hooks';
import { Icon } from '@/components/icons';
import { Pager, Toolbar, useDebounced, usePage } from '@/components/intelligence';
import { Badge, Button, DataTable, ErrorBox, Field, Input, Modal, Notice, Select, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateOnly } from '@/lib/format';
import { FLUID_LABELS, range, TASK_LABELS, type Tier, type Verification } from '@/lib/intelligence';
import type { CatalogueTree, TractorRow } from '@/lib/messaging';

/** The full profile of one registered tractor, as the intelligence service builds it for the owner and the mechanic. */
interface Profile {
  matched: boolean;
  tractor: { brand: string; model: string; variant: string | null; driveType: string | null; manufacturingYear: number | null; purchaseYear: number | null; engineHours: number | null; engineHoursUpdatedAt: string | null };
  overview: { horsepower: number | null; manufacturer: string | null; series: { name: string } | null; verification: Verification } | null;
  specs: { isVerified: boolean; sourceUrl?: string | null; groups: { title: string; rows: { label: string; value: string }[] }[] } | null;
  fluids: { groupId: string; tier: Tier; modelsText: string; verification: { status: Verification }; lines: { kind: string; gradeText: string | null; litresMin: number | null; litresMax: number | null; intervalHoursMin: number | null; intervalHoursMax: number | null; rawText: string; notApplicable: boolean }[] }[];
  filters: { entryId: string; categoryLabel: string; typeText: string | null; tier: Tier | null; approxPrice: number | null; oem: { partNumber: string | null }[]; verification: { status: Verification } }[];
  maintenance: { reminders: { task: string; label: string; status: string; dueAtHours: number | null; dueOn: string | null; hoursRemaining: number | null; lastServiceOn: string | null; lastServiceHours: number | null; source: string; verified?: boolean }[] };
  history: { services: { id: string; task: string | null; description: string; performedOn: string; engineHours: number | null }[] };
}

const REMINDER_TONE: Record<string, 'brand' | 'warning' | 'success' | 'neutral'> = { OVERDUE: 'brand', DUE: 'warning', OK: 'success', NO_HISTORY: 'neutral', NO_HOURS: 'neutral' };
const REMINDER_LABEL: Record<string, string> = { OVERDUE: 'Overdue', DUE: 'Due', OK: 'Not yet due', NO_HISTORY: 'No history', NO_HOURS: 'No hours' };

function ProfileModal({ t, onClose }: { t: TractorRow; onClose: () => void }) {
  const canSend = useCan('notifications.send');
  const q = useQuery({ queryKey: ['msg-tractor-profile', t.id], queryFn: () => api.get<Profile>(`admin/intelligence/tractors/${t.id}/profile`) });
  const seed = `tractor=${t.id}&tractorName=${encodeURIComponent(t.name)}&owner=${encodeURIComponent(t.customer.name)}`;
  return (
    <Modal title={`${t.name}${t.registration ? ` · ${t.registration}` : ''}`} onClose={onClose} wide>
      {q.isPending ? <Spinner label="Building the technical profile…" /> : q.isError ? <ErrorBox error={q.error} /> : (
        <div className="space-y-5 text-sm">
          <div className="grid grid-cols-2 gap-3 rounded-md bg-background p-3 sm:grid-cols-4">
            <Fact label="Owner" value={t.customer.name} sub={t.customer.phone} />
            <Fact label="Horsepower" value={q.data.overview?.horsepower ? `${q.data.overview.horsepower} hp` : '—'} sub={q.data.tractor.variant ?? undefined} />
            <Fact label="Year" value={String(q.data.tractor.manufacturingYear ?? q.data.tractor.purchaseYear ?? '—')} sub={q.data.tractor.driveType ?? undefined} />
            <Fact label="Engine hours" value={q.data.tractor.engineHours !== null ? q.data.tractor.engineHours.toLocaleString('en-IN') : '—'} sub={q.data.tractor.engineHoursUpdatedAt ? `read ${dateOnly(q.data.tractor.engineHoursUpdatedAt)}` : undefined} />
          </div>
          {!q.data.matched && <Notice tone="warning">This tractor was typed in by hand (not in the catalogue), so no specification, intervals or compatible parts are known. Only custom messages can reach it.</Notice>}

          <section>
            <h3 className="mb-2 font-semibold">Maintenance</h3>
            {q.data.maintenance.reminders.length === 0 ? <p className="text-text-muted">No intervals on file for this model.</p> : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {q.data.maintenance.reminders.map((r) => (
                  <li key={r.task} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span><strong>{r.label}</strong> <span className="text-text-muted">{r.dueAtHours !== null ? `due at ${r.dueAtHours.toLocaleString('en-IN')} h` : ''}{r.dueOn ? ` / ${dateOnly(r.dueOn)}` : ''}{r.lastServiceOn ? ` · last ${dateOnly(r.lastServiceOn)}` : ''}</span><span className="block text-xs text-text-muted">{r.source}{r.verified ? ' · verified' : ' · not verified'}</span></span>
                    <Badge tone={REMINDER_TONE[r.status] ?? 'neutral'}>{REMINDER_LABEL[r.status] ?? r.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h3 className="mb-2 font-semibold">Specification {q.data.specs && <Badge tone={q.data.specs.isVerified ? 'success' : 'neutral'}>{q.data.specs.isVerified ? 'Verified' : 'Not verified'}</Badge>}</h3>
            {!q.data.specs ? <p className="text-text-muted">Specifications not yet verified.</p> : (
              <div className="grid gap-3 sm:grid-cols-2">
                {q.data.specs.groups.map((g) => (
                  <div key={g.title} className="rounded-md border border-border p-3">
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">{g.title}</p>
                    <dl className="space-y-0.5">{g.rows.map((r) => <div key={r.label} className="flex justify-between gap-3"><dt className="text-text-muted">{r.label}</dt><dd className="text-right">{r.value}</dd></div>)}</dl>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <h3 className="mb-2 font-semibold">Oil and coolant</h3>
            {q.data.fluids.length === 0 ? <p className="text-text-muted">None on file.</p> : q.data.fluids.slice(0, 1).map((f) => (
              <ul key={f.groupId} className="list-disc pl-5">
                {f.lines.map((l, i) => <li key={i}>{FLUID_LABELS[l.kind] ?? l.kind}: {l.notApplicable ? 'not applicable' : [l.gradeText, range(l.litresMin, l.litresMax, 'L'), range(l.intervalHoursMin, l.intervalHoursMax, 'h interval')].filter(Boolean).join(' · ') || l.rawText}</li>)}
                <li className="list-none text-xs text-text-muted">Listed as “{f.modelsText}”{f.tier !== 'EXACT' ? ' (similar name: confirm)' : ''} · {f.verification.status === 'VERIFIED' ? 'verified' : 'not verified'}</li>
              </ul>
            ))}
          </section>

          <section>
            <h3 className="mb-2 font-semibold">Compatible filters ({q.data.filters.length})</h3>
            {q.data.filters.length === 0 ? <p className="text-text-muted">None on file.</p> : (
              <ul className="space-y-1">{q.data.filters.map((f) => <li key={f.entryId}>{f.categoryLabel}{f.typeText ? ` · ${f.typeText}` : ''} <span className="text-text-muted">{f.oem.map((r) => r.partNumber).filter(Boolean).join(', ')}{f.approxPrice !== null ? ` · ≈ ₹${f.approxPrice}` : ''}</span> {f.tier && f.tier !== 'EXACT' && <Badge tone="warning">confirm fit</Badge>}</li>)}</ul>
            )}
          </section>

          <section>
            <h3 className="mb-2 font-semibold">Service history</h3>
            {q.data.history.services.length === 0 ? <p className="text-text-muted">Nothing recorded yet.</p> : (
              <ul className="space-y-1">{q.data.history.services.slice(0, 8).map((s) => <li key={s.id}>{dateOnly(s.performedOn)} · {s.task ? TASK_LABELS[s.task] ?? s.task : 'Other'}: {s.description}{s.engineHours !== null ? ` at ${s.engineHours.toLocaleString('en-IN')} h` : ''}</li>)}</ul>
            )}
          </section>

          {canSend && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              <Link href={`/messaging/campaigns/new?kind=CUSTOM&customer=${t.customer.id}&customerName=${encodeURIComponent(t.customer.name)}`}><Button variant="secondary"><Icon name="megaphone" size={15} />Message the owner</Button></Link>
              <Link href={`/messaging/campaigns/new?kind=RECOMMENDATION&${seed}`}><Button variant="brand"><Icon name="sparkles" size={15} />Recommend for this tractor</Button></Link>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

const Fact = ({ label, value, sub }: { label: string; value: string; sub?: string | null }) => (
  <div><p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p><p className="font-semibold">{value}</p>{sub && <p className="text-xs text-text-muted">{sub}</p>}</div>
);

export default function TractorsPage() {
  const [text, setText] = useState('');
  const [brandId, setBrandId] = useState('');
  const [modelId, setModelId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [hpMin, setHpMin] = useState('');
  const [hpMax, setHpMax] = useState('');
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');
  const [open, setOpen] = useState<TractorRow | null>(null);
  const q = useDebounced(text);
  const nums = useDebounced({ hpMin, hpMax, yearFrom, yearTo });
  const tree = useQuery({ queryKey: ['msg-catalogue'], queryFn: () => api.get<CatalogueTree>('admin/messaging/catalogue'), staleTime: 300_000 });
  const brand = tree.data?.brands.find((b) => b.id === brandId);
  const model = brand?.models.find((m) => m.id === modelId);
  const list = usePage<TractorRow>('msg-tractors', 'admin/messaging/tractors', {
    q: q || undefined,
    brandId: brandId || undefined,
    modelId: modelId || undefined,
    variantId: variantId || undefined,
    hpMin: nums.hpMin || undefined,
    hpMax: nums.hpMax || undefined,
    yearFrom: nums.yearFrom.length === 4 ? nums.yearFrom : undefined,
    yearTo: nums.yearTo.length === 4 ? nums.yearTo : undefined,
  });
  const digits = (set: (v: string) => void, max = 4) => (e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value.replace(/\D/g, '').slice(0, max));
  return (
    <>
      <Toolbar>
        <div className="w-60"><Field label="Search">{(id) => <Input id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="Owner, phone or registration" />}</Field></div>
        <div className="w-44"><Field label="Brand">{(id) => <Select id={id} value={brandId} onChange={(e) => { setBrandId(e.target.value); setModelId(''); setVariantId(''); }}><option value="">Any</option>{tree.data?.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field></div>
        <div className="w-52"><Field label="Model">{(id) => <Select id={id} value={modelId} disabled={!brand} onChange={(e) => { setModelId(e.target.value); setVariantId(''); }}><option value="">Any</option>{brand?.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>}</Field></div>
        <div className="w-40"><Field label="Variant">{(id) => <Select id={id} value={variantId} disabled={!model} onChange={(e) => setVariantId(e.target.value)}><option value="">Any</option>{model?.variants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select>}</Field></div>
        <div className="w-20"><Field label="HP from">{(id) => <Input id={id} inputMode="numeric" value={hpMin} onChange={digits(setHpMin, 3)} />}</Field></div>
        <div className="w-20"><Field label="HP to">{(id) => <Input id={id} inputMode="numeric" value={hpMax} onChange={digits(setHpMax, 3)} />}</Field></div>
        <div className="w-24"><Field label="Year from">{(id) => <Input id={id} inputMode="numeric" value={yearFrom} onChange={digits(setYearFrom)} />}</Field></div>
        <div className="w-24"><Field label="Year to">{(id) => <Input id={id} inputMode="numeric" value={yearTo} onChange={digits(setYearTo)} />}</Field></div>
      </Toolbar>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable
            rows={list.data.items}
            rowKey={(t) => t.id}
            onRowClick={setOpen}
            empty="No tractor matches."
            columns={[
              { header: 'Tractor', cell: (t) => <div><p className="font-semibold">{t.name}</p><p className="text-xs text-text-muted">{[t.variant, t.registration].filter(Boolean).join(' · ') || '—'}{!t.inCatalogue && ' · typed in by hand'}</p></div> },
              { header: 'HP', align: 'right', cell: (t) => t.horsepower ?? '—' },
              { header: 'Year', align: 'right', cell: (t) => t.year ?? '—' },
              { header: 'Engine hours', align: 'right', cell: (t) => t.engineHours.toLocaleString('en-IN') },
              { header: 'Services', align: 'right', cell: (t) => t.serviceRecords },
              { header: 'Owner', cell: (t) => <div><p>{t.customer.name}</p><p className="text-xs text-text-muted">{t.customer.phone}</p></div> },
              { header: 'Receives', cell: (t) => <div className="flex flex-wrap gap-1">{!t.preferences.maintenance && <Badge tone="neutral">No reminders</Badge>}{!t.preferences.promotional && <Badge tone="neutral">No offers</Badge>}{t.preferences.maintenance && t.preferences.promotional && <span className="text-xs text-text-muted">Everything</span>}</div> },
            ]}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} onPage={list.setPage} />
        </>
      )}
      {open && <ProfileModal t={open} onClose={() => setOpen(null)} />}
    </>
  );
}
