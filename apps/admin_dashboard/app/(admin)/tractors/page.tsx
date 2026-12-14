'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, ErrorBox, Input, Modal, Notice, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { api } from '@/lib/api';

interface Variant { id: string; name: string; driveType: string | null; isActive: boolean; hasSpec: boolean; isVerified: boolean }
interface Model { id: string; name: string; horsepower: number | null; category: string | null; isActive: boolean; imageUrl: string | null; variants: Variant[] }
interface Brand { id: string; name: string; isActive: boolean; models: Model[] }
interface ImportReport { dryRun: boolean; brandsCreated: number; modelsCreated: number; variantsCreated: number; specsCreated: number; specsVerified: number; specsRefreshed: number; specsKeptVerified: number; specsAlreadyPresent: number }

const REPORT_ROWS: [keyof ImportReport, string][] = [['brandsCreated', 'Brands added'], ['modelsCreated', 'Models added'], ['variantsCreated', 'Variants added'], ['specsCreated', 'Specifications added'], ['specsVerified', 'Specifications written as verified (with their source link)'], ['specsRefreshed', 'Unverified specifications overwritten'], ['specsKeptVerified', 'Verified specifications left alone'], ['specsAlreadyPresent', 'Specifications already there, left alone']];

function variantTone(v: Variant): 'success' | 'warning' | 'neutral' {
  return !v.hasSpec ? 'neutral' : v.isVerified ? 'success' : 'warning';
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'missing' | 'refreshUnverified'>('missing');
  const [checked, setChecked] = useState<ImportReport | null>(null);
  const run = useAction(({ dry }: { dry: boolean }) => api.post<ImportReport>(`admin/tractors/import?mode=${mode}&dryRun=${dry}`, JSON.parse(text)), ['tractor-tree']);
  const parseProblem = (() => { if (!text.trim()) return null; try { JSON.parse(text); return null; } catch { return 'This is not valid JSON.'; } })();
  const result = run.data ?? checked;
  return (
    <Modal title="Import tractors from a file" onClose={onClose} wide>
      <div className="space-y-4">
        <p className="text-sm text-text-muted">Adds brands, models, variants and specifications from a JSON file. It never deletes anything and never changes a specification you have marked verified. Everything it adds starts as <strong>not verified</strong>.</p>
        <input type="file" accept="application/json,.json" aria-label="JSON file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await f.text()); setChecked(null); run.reset(); } }} />
        <Textarea rows={8} aria-label="Dataset JSON" placeholder='{ "version": 1, "source": "…", "brands": [ … ] }' value={text} onChange={(e) => { setText(e.target.value); setChecked(null); run.reset(); }} />
        <Select aria-label="When a specification already exists" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="missing">Only add what is missing</option>
          <option value="refreshUnverified">Also overwrite specifications nobody has verified</option>
        </Select>
        {parseProblem && <Notice tone="danger">{parseProblem}</Notice>}
        {run.isError && <Notice tone="danger">{run.error.message}{run.error.errors && run.error.errors.length > 0 ? ` (${run.error.errors.length} problems; the first: ${run.error.errors[0]?.field ?? ''} ${run.error.errors[0]?.message ?? ''})` : ''}</Notice>}
        {result && (
          <Notice tone={result.dryRun ? 'info' : 'success'}>
            <strong>{result.dryRun ? 'This is what would change (nothing was saved):' : 'Imported.'}</strong>
            <ul className="mt-1 list-disc pl-5">{REPORT_ROWS.map(([k, label]) => <li key={k}>{label}: {result[k]}</li>)}</ul>
          </Notice>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button variant="secondary" disabled={!text.trim() || Boolean(parseProblem) || run.isPending} onClick={() => run.mutate({ dry: true }, { onSuccess: (r) => setChecked(r) })}>Check the file</Button>
          <Button disabled={!checked || Boolean(parseProblem) || run.isPending || (run.data !== undefined && !run.data.dryRun)} onClick={() => run.mutate({ dry: false })}>{run.isPending ? 'Working…' : 'Import'}</Button>
        </div>
      </div>
    </Modal>
  );
}

function ModelRow({ m, canWrite }: { m: Model; canWrite: boolean }) {
  const file = useRef<HTMLInputElement>(null);
  const upload = useAction((f: File) => api.upload(`admin/tractors/models/${m.id}/image`, f), ['tractor-tree']);
  return (
    <li className="flex flex-wrap items-center gap-4 py-3">
      {m.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/bff${m.imageUrl}`} alt={`${m.name}`} className="h-14 w-20 rounded border border-border object-cover" />
      ) : (
        <div title="No picture" aria-label="No picture" role="img" className="flex h-14 w-20 shrink-0 items-center justify-center rounded-md border border-dashed border-border-strong bg-background text-border-strong"><Icon name="tractor" size={24} /></div>
      )}
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{m.name} {!m.isActive && <Badge tone="danger">Hidden from customers</Badge>}</p>
        <p className="text-xs text-text-muted">{[m.horsepower ? `${m.horsepower} hp` : null, m.category].filter(Boolean).join(' · ') || 'No power or category set'}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {m.variants.map((v) => (
            <Link key={v.id} href={`/tractors/variant/${v.id}`} className="inline-flex items-center gap-1 rounded-[6px] border border-border px-2 py-0.5 text-xs hover:border-primary">
              {v.name}
              <Badge tone={variantTone(v)}>{!v.hasSpec ? 'no spec' : v.isVerified ? 'verified' : 'unverified'}</Badge>
            </Link>
          ))}
        </div>
      </div>
      {canWrite && (
        <div>
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label={`Picture for ${m.name}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
          <Button small variant="secondary" loading={upload.isPending} onClick={() => file.current?.click()}>{upload.isPending ? 'Uploading…' : m.imageUrl ? 'Change picture' : 'Add picture'}</Button>
          {upload.isError && <p className="mt-1 max-w-48 text-xs text-danger">{upload.error.message}</p>}
        </div>
      )}
    </li>
  );
}

export default function TractorsPage() {
  const canWrite = useCan('catalogue.write');
  const [filter, setFilter] = useState('');
  const [attention, setAttention] = useState(false);
  const [importing, setImporting] = useState(false);
  const q = useQuery({ queryKey: ['tractor-tree'], queryFn: () => api.get<Brand[]>('admin/tractors/tree') });

  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;

  const all = q.data.flatMap((b) => b.models.flatMap((m) => m.variants));
  const verified = all.filter((v) => v.hasSpec && v.isVerified).length;
  const unverified = all.filter((v) => v.hasSpec && !v.isVerified).length;
  const missing = all.filter((v) => !v.hasSpec).length;
  const needle = filter.trim().toLowerCase();
  const brands = q.data
    .map((b) => ({ ...b, models: b.models.filter((m) => (!needle || `${b.name} ${m.name}`.toLowerCase().includes(needle)) && (!attention || m.variants.some((v) => !v.hasSpec || !v.isVerified))) }))
    .filter((b) => b.models.length > 0);

  return (
    <>
      <PageHeader
        title="Tractor catalogue"
        subtitle="Brands, models and variants customers choose from, with the specification mechanics work from."
        actions={<><Link href="/tractors/parts" className="inline-flex items-center rounded-md border border-border px-3 py-2 text-sm font-semibold hover:bg-background">Spare parts</Link>{canWrite && <Button onClick={() => setImporting(true)}>Import from file</Button>}</>}
      />
      <div className="mb-4"><Notice tone={unverified + missing > 0 ? 'warning' : 'success'}>
        <strong>{verified}</strong> of {all.length} variants have a verified specification, <strong>{unverified}</strong> have specifications nobody has checked yet, and <strong>{missing}</strong> have none. Mechanics see an “not verified” label on anything unchecked, so check the figures against the maker&apos;s documents and tick “verified” on each variant.
      </Notice></div>
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <div className="w-full sm:w-64"><Input aria-label="Find a brand or model" placeholder="Find a brand or model" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={attention} onChange={(e) => setAttention(e.target.checked)} /> Only models that still need checking</label>
      </div>
      {brands.length === 0 ? <Notice>No models match.</Notice> : (
        <div className="space-y-6">
          {brands.map((b) => (
            <Card key={b.id} title={<>{b.name} <span className="text-sm font-normal text-text-muted">{b.models.length} model{b.models.length === 1 ? '' : 's'}</span></>}>
              <ul className="divide-y divide-border">{b.models.map((m) => <ModelRow key={m.id} m={m} canWrite={canWrite} />)}</ul>
            </Card>
          ))}
        </div>
      )}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </>
  );
}
