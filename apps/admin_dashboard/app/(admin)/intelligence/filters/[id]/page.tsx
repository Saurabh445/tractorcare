'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { ModelPicker, SourceNote, TierBadge, VerificationBadge, VerifyControls } from '@/components/intelligence';
import { Badge, Button, Card, ErrorBox, Field, Input, KeyValues, Modal, Notice, Select, Spinner, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { CATEGORY_LABELS, modelsLabel, range, type FilterDetail, type Reference } from '@/lib/intelligence';

const KEYS = ['intel-filter', 'intel-filters', 'intel-summary'];

function EditPart({ d, onClose }: { d: FilterDetail; onClose: () => void }) {
  const [price, setPrice] = useState(d.approxPrice?.toString() ?? '');
  const [min, setMin] = useState(d.intervalHoursMin?.toString() ?? '');
  const [max, setMax] = useState(d.intervalHoursMax?.toString() ?? '');
  const [notes, setNotes] = useState(d.original.notes ?? '');
  const [active, setActive] = useState(d.isActive);
  const run = useAction(() => api.patch(`admin/intelligence/filters/${d.id}`, { ...(price ? { approxPrice: Number(price) } : {}), ...(min ? { intervalHoursMin: Number(min) } : {}), ...(max ? { intervalHoursMax: Number(max) } : {}), notesText: notes, isActive: active }), KEYS);
  return (
    <Modal title="Edit this part" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate(undefined, { onSuccess: onClose }); }}>
        {d.verification.status === 'VERIFIED' && <Notice tone="warning">This row is verified. Editing it puts it back to “needs review”.</Notice>}
        <Field label="Approximate price (₹)" hint="Shown to mechanics as approximate, never as a quotation.">{(id) => <Input id={id} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Replace every (hours, from)">{(id) => <Input id={id} inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value.replace(/\D/g, ''))} />}</Field>
          <Field label="to">{(id) => <Input id={id} inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} />}</Field>
        </div>
        <Field label="Fitment notes">{(id) => <Textarea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Offer this part to mechanics</label>
        {run.isError && <Notice tone="danger">{run.error.message}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Back</Button><Button type="submit" disabled={run.isPending}>{run.isPending ? 'Saving…' : 'Save'}</Button></div>
      </form>
    </Modal>
  );
}

function ReferenceForm({ entryId, reference, onClose }: { entryId: string; reference?: Reference; onClose: () => void }) {
  const [kind, setKind] = useState<Reference['kind']>(reference?.kind ?? 'AFTERMARKET');
  const [brand, setBrand] = useState(reference?.brand ?? '');
  const [part, setPart] = useState(reference?.partNumber ?? '');
  const [price, setPrice] = useState(reference?.priceHint?.toString() ?? '');
  const [note, setNote] = useState(reference?.note ?? '');
  const body = { brand: brand.trim() || undefined, partNumber: part.trim() || undefined, ...(price ? { priceHint: Number(price) } : {}), note: note.trim() || undefined };
  const run = useAction(() => (reference ? api.patch(`admin/intelligence/references/${reference.id}`, body) : api.post(`admin/intelligence/filters/${entryId}/references`, { kind, ...body })), KEYS);
  return (
    <Modal title={reference ? 'Correct this part number' : 'Add a part number'} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate(undefined, { onSuccess: onClose }); }}>
        {!reference && <Field label="Kind">{(id) => <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as Reference['kind'])}><option value="OEM">Original (OEM)</option><option value="AFTERMARKET">Other maker (aftermarket)</option><option value="INTERCHANGE">Interchange</option></Select>}</Field>}
        <Field label="Brand">{(id) => <Input id={id} value={brand} onChange={(e) => setBrand(e.target.value)} />}</Field>
        <Field label="Part number">{(id) => <Input id={id} value={part} onChange={(e) => setPart(e.target.value)} />}</Field>
        <Field label="Approximate price (₹, optional)">{(id) => <Input id={id} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>
        <Field label="Note (optional)">{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        {run.isError && <Notice tone="danger">{run.error.message}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Back</Button><Button type="submit" disabled={run.isPending || (!part.trim() && !reference)}>{run.isPending ? 'Saving…' : 'Save'}</Button></div>
      </form>
    </Modal>
  );
}

export default function FilterDetailPage() {
  const { id } = useParams<{ id: string }>();
  const canWrite = useCan('catalogue.write');
  const [editing, setEditing] = useState(false);
  const [refForm, setRefForm] = useState<{ reference?: Reference } | null>(null);
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['intel-filter', id], queryFn: () => api.get<FilterDetail>(`admin/intelligence/filters/${id}`) });
  const delRef = useAction((rid: string) => api.del(`admin/intelligence/references/${rid}`), KEYS);
  const delFit = useAction((fid: string) => api.del(`admin/intelligence/fitments/filter/${fid}`), KEYS);
  const addFit = useAction((modelId: string) => api.post(`admin/intelligence/fitments/filter/${id}`, { modelId }), KEYS);
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  const groups: [string, Reference[]][] = [['Original (OEM)', d.references.filter((r) => r.kind === 'OEM')], ['Other makers (aftermarket)', d.references.filter((r) => r.kind === 'AFTERMARKET')], ['Interchange', d.references.filter((r) => r.kind === 'INTERCHANGE')]];
  return (
    <div className="space-y-5">
      <p><Link href="/intelligence/filters" className="text-sm font-semibold text-primary hover:underline">← All filters and parts</Link></p>
      <Card
        title={`${CATEGORY_LABELS[d.category]}${d.typeText ? ` · ${d.typeText}` : ''}`}
        action={<div className="flex items-center gap-2"><VerificationBadge status={d.verification.status} />{canWrite && <Button small variant="secondary" onClick={() => setEditing(true)}>Edit</Button>}<VerifyControls kind="filter" id={d.id} status={d.verification.status} title="this filter row" invalidate={KEYS} canWrite={canWrite} /></div>}
      >
        <KeyValues items={[
          ['Brand', d.brandText],
          ['Models (as written)', modelsLabel(d.modelsText, d.modelsQualifier)],
          ['Approximate price', d.approxPrice === null ? '—' : `₹${d.approxPrice}`],
          ['Replace every', range(d.intervalHoursMin, d.intervalHoursMax, 'hours') ?? '—'],
          ['Spare-parts catalogue entry', d.sparePart ? `${d.sparePart.name}${d.sparePart.isActive ? '' : ' (off)'}` : 'none'],
          ['Imported from', <SourceNote key="s" source={d.source} full />],
          ['Verification', d.verification.status === 'VERIFIED' ? `${d.verification.note} (${dateTime(d.verification.verifiedAt)})` : d.verification.note ?? 'Not verified'],
        ]} />
        <div className="mt-4 rounded-md border border-border bg-background p-3 text-xs">
          <p className="mb-1 font-semibold uppercase tracking-wide text-text-muted">Original cells, kept exactly as supplied</p>
          <p><strong>OEM:</strong> {d.original.oem ?? '—'}</p>
          <p><strong>Aftermarket:</strong> {d.original.aftermarket ?? '—'}</p>
          <p><strong>Interchange:</strong> {d.original.interchange ?? '—'}</p>
          <p><strong>Notes:</strong> {d.original.notes ?? '—'}</p>
        </div>
      </Card>

      <Card title="Part numbers" action={canWrite && <Button small onClick={() => setRefForm({})}>Add a part number</Button>}>
        {groups.map(([title, rows]) => (
          <div key={title} className="mb-4 last:mb-0">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">{title}</h3>
            {rows.length === 0 ? <p className="text-sm text-text-muted">None.</p> : (
              <ul className="divide-y divide-border">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span><strong>{[r.brand, r.partNumber ?? r.description].filter(Boolean).join(' ') || r.rawText}</strong>{r.priceHint !== null && <span className="text-text-muted"> · ≈ ₹{r.priceHint}</span>}{r.note && <span className="text-text-muted"> · {r.note}</span>}{r.inSet && <> <Badge>in a set</Badge></>}</span>
                    {canWrite && <span className="flex gap-1"><Button small variant="ghost" onClick={() => setRefForm({ reference: r })}>Correct</Button><Button small variant="ghost" disabled={delRef.isPending} onClick={() => confirm(`Remove ${r.partNumber ?? r.brand}?`) && delRef.mutate(r.id)}>Remove</Button></span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {delRef.isError && <Notice tone="danger">{delRef.error.message}</Notice>}
      </Card>

      <Card title="Tractor models this applies to" action={canWrite && <Button small onClick={() => setAdding(true)}>Add a model</Button>}>
        <p className="mb-3 text-sm text-text-muted">“Exact” means the list names the model as the catalogue does. “Similar name” and “Group” are shown to mechanics with a warning to confirm the fit. Links you add by hand are never changed by an import.</p>
        <ul className="divide-y divide-border">
          {d.fitments.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span><TierBadge tier={f.tier} /> <strong>{f.model ? `${f.model.brand} ${f.model.name}` : f.brand ? `${f.brand.name}: ${f.token}` : f.token}</strong>{f.model && f.model.name !== f.token && <span className="text-text-muted"> (listed as “{f.token}”)</span>}{f.isManual && <> <Badge tone="info">Added by an admin</Badge></>}{f.note && <span className="block text-xs text-text-muted">{f.note}</span>}</span>
              {canWrite && <Button small variant="ghost" disabled={delFit.isPending} onClick={() => confirm('Remove this model from the part?') && delFit.mutate(f.id)}>Remove</Button>}
            </li>
          ))}
          {d.fitments.length === 0 && <li className="py-2 text-sm text-text-muted">No models tied.</li>}
        </ul>
        {(delFit.isError || addFit.isError) && <div className="mt-2"><Notice tone="danger">{(delFit.error ?? addFit.error)?.message}</Notice></div>}
      </Card>

      {editing && <EditPart d={d} onClose={() => setEditing(false)} />}
      {refForm && <ReferenceForm entryId={d.id} reference={refForm.reference} onClose={() => setRefForm(null)} />}
      {adding && (
        <Modal title="Add a model to this part" onClose={() => setAdding(false)}>
          <ModelPicker onPick={(m) => addFit.mutate(m.id, { onSuccess: () => setAdding(false) })} />
        </Modal>
      )}
    </div>
  );
}
