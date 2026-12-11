'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { Badge, Button, Card, DataTable, ErrorBox, Field, Input, Notice, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';

interface FieldDef { key: string; label: string; group: string; type: 'text' | 'int' | 'decimal'; unit: string | null; min: number | null; max: number | null }
interface Fitment { id: string; scope: 'variant' | 'model'; sparePartId: string; name: string; partNumber: string | null; position: string | null; notes: string | null }
interface SpecRaw { extra: { group: string; label: string; value: string }[]; source: string | null; sourceUrl: string | null; notes: string | null; isVerified: boolean; verifiedAt: string | null; [k: string]: unknown }
interface VariantDetail { id: string; name: string; driveType: string | null; yearFrom: number | null; yearTo: number | null; isActive: boolean; model: { id: string; name: string; brand: string; horsepower: number | null }; spec: SpecRaw | null; fitments: Fitment[] }
interface Part { id: string; name: string; partNumber: string | null; brand: string | null }

const rangeHint = (f: FieldDef) => [f.unit, f.min !== null && f.max !== null ? `${f.min} to ${f.max}` : null].filter(Boolean).join(', ') || undefined;

function SpecForm({ v, defs }: { v: VariantDetail; defs: { groups: string[]; fields: FieldDef[] } }) {
  const canWrite = useCan('catalogue.write');
  const [values, setValues] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<{ group: string; label: string; value: string }[]>([]);
  const [source, setSource] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [verified, setVerified] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const spec = v.spec;
    setValues(Object.fromEntries(defs.fields.map((f) => [f.key, spec && spec[f.key] !== null && spec[f.key] !== undefined ? String(spec[f.key]) : ''])));
    setExtra(spec?.extra ?? []);
    setSource(spec?.source ?? '');
    setSourceUrl(spec?.sourceUrl ?? '');
    setNotes(spec?.notes ?? '');
    setVerified(spec?.isVerified ?? false);
  }, [v.id, v.spec, defs.fields]);

  const save = useAction(() => {
    const body: Record<string, unknown> = { source: source.trim() || null, sourceUrl: sourceUrl.trim() || null, notes: notes.trim() || null, extra: extra.filter((r) => r.group.trim() || r.label.trim() || r.value.trim()), isVerified: verified };
    for (const f of defs.fields) {
      const raw = (values[f.key] ?? '').trim();
      body[f.key] = raw === '' ? null : f.type === 'text' ? raw : Number(raw);
    }
    return api.put(`admin/tractors/variants/${v.id}/spec`, body);
  }, ['tractor-variant', 'tractor-tree']);

  return (
    <Card title={<>Specification {v.spec ? <Badge tone={v.spec.isVerified ? 'success' : 'warning'}>{v.spec.isVerified ? 'Verified' : 'Not verified'}</Badge> : <Badge>None yet</Badge>}{v.spec?.isVerified && v.spec.sourceUrl && <a className="ml-3 text-sm font-medium text-primary underline" href={v.spec.sourceUrl} target="_blank" rel="noopener noreferrer">Source page</a>}</>}>
      <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); setSaved(false); save.mutate(undefined, { onSuccess: () => setSaved(true) }); }}>
        {defs.groups.map((g) => (
          <fieldset key={g} className="min-w-0" disabled={!canWrite}>
            <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">{g}</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {defs.fields.filter((f) => f.group === g).map((f) => (
                <Field key={f.key} label={f.label} hint={rangeHint(f)}>{(id) => <Input id={id} inputMode={f.type === 'text' ? 'text' : 'decimal'} value={values[f.key] ?? ''} onChange={(e) => { setSaved(false); setValues({ ...values, [f.key]: e.target.value }); }} />}</Field>
              ))}
            </div>
          </fieldset>
        ))}

        <fieldset disabled={!canWrite}>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Anything else worth knowing</legend>
          {extra.map((r, i) => (
            <div key={i} className="mb-2 grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto]">
              <Input aria-label="Group" placeholder="Group, e.g. Cab" value={r.group} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, group: e.target.value } : x)))} />
              <Input aria-label="Label" placeholder="Label" value={r.label} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <Input aria-label="Value" placeholder="Value" value={r.value} onChange={(e) => setExtra(extra.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              <Button type="button" variant="secondary" small onClick={() => setExtra(extra.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          <Button type="button" variant="secondary" small onClick={() => setExtra([...extra, { group: '', label: '', value: '' }])}>Add a row</Button>
        </fieldset>

        <fieldset className="space-y-3" disabled={!canWrite}>
          <Field label="Where these figures come from" hint="A short label, for example “Manufacturer’s official product page”">{(id) => <Input id={id} value={source} maxLength={200} onChange={(e) => setSource(e.target.value)} />}</Field>
          <Field label="Link to the page they were checked against" hint="A full https:// address. Required before the figures can be marked verified.">{(id) => <Input id={id} type="url" inputMode="url" value={sourceUrl} maxLength={500} placeholder="https://" onChange={(e) => setSourceUrl(e.target.value)} />}</Field>
          {v.spec?.isVerified && !v.spec.sourceUrl && <Notice tone="warning">These figures were marked verified before links were recorded, so nobody can see what they were checked against. Add the link, or untick “verified” below.</Notice>}
          <Field label="Notes for the team">{(id) => <Textarea id={id} rows={2} value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />}</Field>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={verified} onChange={(e) => setVerified(e.target.checked)} /><span><strong>These figures are verified</strong> against the maker&apos;s documents. Mechanics will no longer see the “not verified” label.{v.spec?.verifiedAt && <span className="text-text-muted"> Marked verified {dateTime(v.spec.verifiedAt)}.</span>}</span></label>
        </fieldset>

        {verified && !sourceUrl.trim() && <Notice tone="warning">Add the link to the page these figures were checked against, or untick “verified”.</Notice>}
        {save.isError && <Notice tone="danger">{save.error.message}</Notice>}
        {saved && <Notice tone="success">Saved.</Notice>}
        {canWrite && <div className="flex justify-end"><Button type="submit" disabled={save.isPending || (verified && !sourceUrl.trim())}>{save.isPending ? 'Saving…' : 'Save specification'}</Button></div>}
      </form>
    </Card>
  );
}

function Fitments({ v }: { v: VariantDetail }) {
  const canWrite = useCan('catalogue.write');
  const [search, setSearch] = useState('');
  const parts = useQuery({ queryKey: ['parts', search], queryFn: () => api.get<Part[]>(`admin/tractors/parts?search=${encodeURIComponent(search)}`), enabled: canWrite });
  const [partId, setPartId] = useState('');
  const [scope, setScope] = useState<'variant' | 'model'>('variant');
  const [position, setPosition] = useState('');
  const add = useAction(() => api.post('admin/tractors/fitments', { sparePartId: partId, ...(scope === 'variant' ? { tractorVariantId: v.id } : { tractorModelId: v.model.id }), position: position.trim() || undefined }), ['tractor-variant']);
  const remove = useAction((id: string) => api.del(`admin/tractors/fitments/${id}`), ['tractor-variant']);

  return (
    <Card title="Spare parts that fit">
      <DataTable rows={v.fitments} rowKey={(f) => f.id} empty="No parts are linked to this tractor yet." columns={[
        { header: 'Part', cell: (f) => <>{f.name}<span className="block text-xs text-text-muted">{[f.partNumber, f.position, f.notes].filter(Boolean).join(' · ')}</span></> },
        { header: 'Applies to', cell: (f) => <Badge tone={f.scope === 'model' ? 'info' : 'neutral'}>{f.scope === 'model' ? `Every ${v.model.name}` : `${v.name} only`}</Badge> },
        ...(canWrite ? [{ header: '', align: 'right' as const, cell: (f: Fitment) => <Button small variant="secondary" disabled={remove.isPending} onClick={() => remove.mutate(f.id)}>Remove</Button> }] : []),
      ]} />
      {remove.isError && <p className="mt-2 text-sm text-danger">{remove.error.message}</p>}
      {canWrite && (
        <form className="mt-5 grid gap-3 border-t border-border pt-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined, { onSuccess: () => { setPartId(''); setPosition(''); } }); }}>
          <Field label="Find a part">{(id) => <Input id={id} placeholder="Name or part number" value={search} onChange={(e) => setSearch(e.target.value)} />}</Field>
          <Field label="Part">{(id) => <Select id={id} value={partId} onChange={(e) => setPartId(e.target.value)}><option value="">Choose a part…</option>{(parts.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}{p.partNumber ? ` (${p.partNumber})` : ''}</option>)}</Select>}</Field>
          <Field label="Fits">{(id) => <Select id={id} value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}><option value="variant">This variant only ({v.name})</option><option value="model">Every variant of {v.model.name}</option></Select>}</Field>
          <Field label="Where on the tractor" hint="Optional, e.g. front brake">{(id) => <Input id={id} value={position} maxLength={80} onChange={(e) => setPosition(e.target.value)} />}</Field>
          <div className="sm:col-span-2 flex items-center justify-between gap-3">
            <span className="text-xs text-text-muted">A part that is not listed yet can be added under <Link className="text-primary hover:underline" href="/tractors/parts">Spare parts</Link>.</span>
            <Button type="submit" disabled={!partId || add.isPending}>{add.isPending ? 'Linking…' : 'Link part'}</Button>
          </div>
          {add.isError && <div className="sm:col-span-2"><Notice tone="danger">{add.error.message}</Notice></div>}
        </form>
      )}
    </Card>
  );
}

export default function VariantPage() {
  const { id } = useParams<{ id: string }>();
  const defs = useQuery({ queryKey: ['spec-fields'], queryFn: () => api.get<{ groups: string[]; fields: FieldDef[] }>('admin/tractors/spec-fields'), staleTime: Infinity });
  const q = useQuery({ queryKey: ['tractor-variant', id], queryFn: () => api.get<VariantDetail>(`admin/tractors/variants/${id}`) });

  if (q.isPending || defs.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  if (defs.isError) return <ErrorBox error={defs.error} retry={() => defs.refetch()} />;
  const v = q.data;

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/tractors" className="text-primary hover:underline">← Tractor catalogue</Link></p>
      <PageHeader title={`${v.model.brand} ${v.model.name} · ${v.name}`} subtitle={[v.model.horsepower ? `${v.model.horsepower} hp` : null, v.driveType, v.yearFrom ? `from ${v.yearFrom}${v.yearTo ? ` to ${v.yearTo}` : ''}` : null].filter(Boolean).join(' · ') || undefined} />
      <div className="space-y-6">
        <SpecForm v={v} defs={defs.data} />
        <Fitments v={v} />
      </div>
    </>
  );
}
