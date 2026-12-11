'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { Pager, Toolbar, VerificationBadge, VerifyControls, SourceNote, useDebounced, usePage } from '@/components/intelligence';
import { Badge, Button, DataTable, ErrorBox, Field, Input, Modal, Notice, Select, Spinner } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { FLUID_LABELS, range, type ModelRow, type ProfilePreview, type SeriesRow, type Tier } from '@/lib/intelligence';

interface Brand { id: string; name: string }

function Preview({ model, onClose }: { model: ModelRow; onClose: () => void }) {
  const q = useQuery({ queryKey: ['intel-profile', model.id], queryFn: () => api.get<ProfilePreview>(`admin/intelligence/models/${model.id}/profile`) });
  const tier = (t: Tier | null) => (t === 'EXACT' ? 'exact' : t === null ? '' : 'similar name: confirm');
  return (
    <Modal title={`What apps show for ${model.brand.name} ${model.name}`} onClose={onClose} wide>
      {q.isPending ? <Spinner /> : q.isError ? <ErrorBox error={q.error} /> : (
        <div className="space-y-4 text-sm">
          {q.data.notices.map((n) => <Notice key={n} tone="warning">{n}</Notice>)}
          {q.data.overview && <p><strong>Series:</strong> {q.data.overview.series ? `${q.data.overview.series.name} (${range(q.data.overview.series.hpMin, q.data.overview.series.hpMax, 'hp') ?? 'hp not listed'})` : 'none'} · <strong>Made by:</strong> {q.data.overview.manufacturer ?? '—'}</p>}
          <section>
            <h3 className="font-semibold">Specification</h3>
            {q.data.specs ? <p>{q.data.specs.isVerified ? 'Verified.' : 'Not verified.'} {q.data.specs.groups.length} groups.</p> : <p className="text-text-muted">Specifications not yet verified.</p>}
          </section>
          <section>
            <h3 className="font-semibold">Oil and coolant ({q.data.fluids.length})</h3>
            {q.data.fluids.length === 0 && <p className="text-text-muted">None on file.</p>}
            {q.data.fluids.map((f) => (
              <div key={f.groupId} className="mt-2 rounded border border-border p-3">
                <p className="text-xs text-text-muted">Listed as {f.modelsText} · {tier(f.tier)}</p>
                <ul className="mt-1 list-disc pl-5">{f.lines.map((l, i) => <li key={i}>{FLUID_LABELS[l.kind] ?? l.kind}: {l.notApplicable ? 'not applicable' : [l.gradeText, range(l.litresMin, l.litresMax, 'L'), range(l.intervalHoursMin, l.intervalHoursMax, 'h interval')].filter(Boolean).join(' · ') || l.rawText}</li>)}</ul>
              </div>
            ))}
          </section>
          <section>
            <h3 className="font-semibold">Compatible filters ({q.data.filters.length})</h3>
            {q.data.filters.length === 0 && <p className="text-text-muted">None on file.</p>}
            <ul className="mt-1 space-y-2">
              {q.data.filters.map((f) => (
                <li key={f.entryId} className="rounded border border-border p-3">
                  <p><strong>{f.categoryLabel}{f.typeText ? ` · ${f.typeText}` : ''}</strong> {f.approxPrice !== null && <span className="text-text-muted">≈ ₹{f.approxPrice}</span>} <VerificationBadge status={f.verification.status} /> {f.tier && f.tier !== 'EXACT' && <Badge tone="warning">{tier(f.tier)}</Badge>}</p>
                  <p className="text-xs text-text-muted">OEM {f.oem.map((r) => r.partNumber).filter(Boolean).join(', ') || '—'} · Other makers {f.aftermarket.map((r) => `${r.brand ?? ''} ${r.partNumber ?? ''}`.trim()).join(', ') || '—'}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </Modal>
  );
}

function AddModel({ brands, onClose }: { brands: Brand[]; onClose: () => void }) {
  const [brandId, setBrandId] = useState('');
  const [seriesId, setSeriesId] = useState('');
  const [name, setName] = useState('');
  const [hp, setHp] = useState('');
  const series = useQuery({ queryKey: ['intel-series-of', brandId], enabled: Boolean(brandId), queryFn: () => api.get<Paged<SeriesRow>>(`admin/intelligence/series?brandId=${brandId}&pageSize=100`) });
  const run = useAction(() => api.post('admin/intelligence/models', { brandId, name: name.trim(), ...(seriesId ? { seriesId } : {}), ...(hp ? { horsepower: Number(hp) } : {}) }), ['intel-models', 'intel-summary', 'intel-unmapped', 'tractor-tree']);
  return (
    <Modal title="Add a model" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (brandId && name.trim().length >= 2) run.mutate(undefined, { onSuccess: onClose }); }}>
        <p className="text-sm text-text-muted">Adds the model with a “Standard” variant. Spreadsheet rows that already name it are tied to it straight away. Horsepower is left empty unless you know it.</p>
        <Field label="Brand">{(id) => <Select id={id} value={brandId} onChange={(e) => { setBrandId(e.target.value); setSeriesId(''); }}><option value="">Choose…</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
        <Field label="Series (optional)">{(id) => <Select id={id} value={seriesId} onChange={(e) => setSeriesId(e.target.value)} disabled={!brandId}><option value="">No series</option>{(series.data?.items ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}</Field>
        <Field label="Model name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="575 DI XP Plus" />}</Field>
        <Field label="Horsepower (optional)">{(id) => <Input id={id} inputMode="numeric" value={hp} onChange={(e) => setHp(e.target.value.replace(/\D/g, ''))} />}</Field>
        {run.isError && <Notice tone="danger">{run.error.message}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Back</Button><Button type="submit" disabled={!brandId || name.trim().length < 2 || run.isPending}>{run.isPending ? 'Saving…' : 'Add model'}</Button></div>
      </form>
    </Modal>
  );
}

function PictureButton({ m }: { m: ModelRow }) {
  const file = useRef<HTMLInputElement>(null);
  const up = useAction((f: File) => api.upload(`admin/tractors/models/${m.id}/image`, f), ['intel-models', 'tractor-tree']);
  return (
    <>
      <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label={`Picture for ${m.name}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) up.mutate(f); e.target.value = ''; }} />
      <Button small variant="ghost" disabled={up.isPending} onClick={() => file.current?.click()}>{up.isPending ? 'Uploading…' : m.imageUrl ? 'Change picture' : 'Add picture'}</Button>
      {up.isError && <p className="text-xs text-danger">{up.error.message}</p>}
    </>
  );
}

function ModelsInner() {
  const canWrite = useCan('catalogue.write');
  const params = useSearchParams();
  const [text, setText] = useState('');
  const [brandId, setBrandId] = useState('');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [specUnverified, setSpecUnverified] = useState(params.get('specUnverified') === 'true');
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<ModelRow | null>(null);
  const q = useDebounced(text);
  const brands = useQuery({ queryKey: ['tractor-tree'], queryFn: () => api.get<Brand[]>('admin/tractors/tree') });
  const list = usePage<ModelRow>('intel-models', 'admin/intelligence/models', { q: q || undefined, brandId: brandId || undefined, status: status || undefined, specUnverified: specUnverified || undefined });

  return (
    <>
      <Toolbar>
        <div className="w-64"><Field label="Search">{(id) => <Input id={id} placeholder="Model, brand or series" value={text} onChange={(e) => setText(e.target.value)} />}</Field></div>
        <div className="w-48"><Field label="Brand">{(id) => <Select id={id} value={brandId} onChange={(e) => setBrandId(e.target.value)}><option value="">All brands</option>{(brands.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field></div>
        <div className="w-44"><Field label="Verification">{(id) => <Select id={id} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any</option><option value="UNVERIFIED">Not verified</option><option value="NEEDS_REVIEW">Needs review</option><option value="VERIFIED">Verified</option></Select>}</Field></div>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={specUnverified} onChange={(e) => setSpecUnverified(e.target.checked)} /> Specification not verified</label>
        {canWrite && <div className="ml-auto pb-0.5"><Button onClick={() => setAdding(true)}>Add a model</Button></div>}
      </Toolbar>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable
            rows={list.data.items}
            rowKey={(m) => m.id}
            empty="No model matches."
            columns={[
              { header: 'Model', cell: (m) => <div className="flex items-center gap-3">{m.imageUrl ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/api/bff${m.imageUrl}`} alt="" className="h-10 w-14 rounded border border-border object-cover" /> : <div className="h-10 w-14 rounded border border-dashed border-border" />}<div><p className="font-semibold">{m.name} {!m.isActive && <Badge tone="danger">Hidden</Badge>}</p><p className="text-xs text-text-muted">{m.brand.name}{m.series ? ` · ${m.series.name}` : ''}</p>{m.nameNote && <p className="max-w-72 text-xs text-text-muted">{m.nameNote}</p>}</div></div> },
              { header: 'Power', cell: (m) => (m.horsepower ? `${m.horsepower} hp` : <span className="text-text-muted">not listed</span>) },
              { header: 'Variants', cell: (m) => <div className="flex flex-wrap gap-1">{m.variants.map((v) => <Link key={v.id} href={`/tractors/variant/${v.id}`} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs hover:border-primary">{v.name}<Badge tone={!v.hasSpec ? 'neutral' : v.specVerified ? 'success' : 'warning'}>{!v.hasSpec ? 'no spec' : v.specVerified ? 'verified' : 'unverified'}</Badge></Link>)}</div> },
              { header: 'Verification', cell: (m) => <div className="space-y-1"><VerificationBadge status={m.verificationStatus} /><div><SourceNote source={m.source} /></div></div> },
              { header: '', cell: (m) => <div className="flex flex-col items-start gap-1"><Button small variant="ghost" onClick={() => setPreview(m)}>Preview profile</Button>{canWrite && <><PictureButton m={m} /><VerifyControls kind="model" id={m.id} status={m.verificationStatus} title={m.name} invalidate={['intel-models', 'intel-summary']} canWrite={canWrite} /></>}</div> },
            ]}
          />
          <Pager page={list.page} pageSize={list.pageSize} total={list.data.total} onPage={list.setPage} />
        </>
      )}
      {adding && <AddModel brands={brands.data ?? []} onClose={() => setAdding(false)} />}
      {preview && <Preview model={preview} onClose={() => setPreview(null)} />}
    </>
  );
}

export default function ModelsPage() {
  return <Suspense fallback={<Spinner />}><ModelsInner /></Suspense>;
}
