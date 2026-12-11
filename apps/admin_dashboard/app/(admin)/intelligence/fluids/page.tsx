'use client';

import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { ModelPicker, Pager, SourceNote, TierBadge, Toolbar, VerificationBadge, VerifyControls, useDebounced, usePage } from '@/components/intelligence';
import { Badge, Button, Card, ErrorBox, Field, Input, Modal, Notice, Select, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { FLUID_LABELS, modelsLabel, range, type CapacityRow, type FitmentRow, type FluidRow } from '@/lib/intelligence';

const KEYS = ['intel-fluids', 'intel-fluid', 'intel-summary'];

function EditLine({ c, onClose }: { c: CapacityRow; onClose: () => void }) {
  const [grade, setGrade] = useState(c.gradeText ?? '');
  const [lmin, setLmin] = useState(c.litresMin?.toString() ?? '');
  const [lmax, setLmax] = useState(c.litresMax?.toString() ?? '');
  const [imin, setImin] = useState(c.intervalHoursMin?.toString() ?? '');
  const [imax, setImax] = useState(c.intervalHoursMax?.toString() ?? '');
  const run = useAction(() => api.patch(`admin/intelligence/fluid-lines/${c.id}`, { gradeText: grade.trim() || undefined, ...(lmin ? { litresMin: Number(lmin) } : {}), ...(lmax ? { litresMax: Number(lmax) } : {}), ...(imin ? { intervalHoursMin: Number(imin) } : {}), ...(imax ? { intervalHoursMax: Number(imax) } : {}) }), KEYS);
  return (
    <Modal title={`Correct ${FLUID_LABELS[c.kind] ?? c.kind}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate(undefined, { onSuccess: onClose }); }}>
        <p className="rounded bg-background p-2 text-xs text-text-muted">As supplied: {c.rawText}</p>
        <Field label="Grade">{(id) => <Input id={id} value={grade} onChange={(e) => setGrade(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Litres, from">{(id) => <Input id={id} inputMode="decimal" value={lmin} onChange={(e) => setLmin(e.target.value)} />}</Field>
          <Field label="to">{(id) => <Input id={id} inputMode="decimal" value={lmax} onChange={(e) => setLmax(e.target.value)} />}</Field>
          <Field label="Change every (hours), from">{(id) => <Input id={id} inputMode="numeric" value={imin} onChange={(e) => setImin(e.target.value.replace(/\D/g, ''))} />}</Field>
          <Field label="to">{(id) => <Input id={id} inputMode="numeric" value={imax} onChange={(e) => setImax(e.target.value.replace(/\D/g, ''))} />}</Field>
        </div>
        {run.isError && <Notice tone="danger">{run.error.message}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Back</Button><Button type="submit" disabled={run.isPending}>{run.isPending ? 'Saving…' : 'Save'}</Button></div>
      </form>
    </Modal>
  );
}

function Models({ groupId, canWrite }: { groupId: string; canWrite: boolean }) {
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['intel-fluid', groupId], queryFn: () => api.get<{ id: string; fitments: FitmentRow[] }>(`admin/intelligence/fluids/${groupId}`) });
  const del = useAction((fid: string) => api.del(`admin/intelligence/fitments/fluid/${fid}`), KEYS);
  const add = useAction((modelId: string) => api.post(`admin/intelligence/fitments/fluid/${groupId}`, { modelId }), KEYS);
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} />;
  return (
    <div className="mt-3 border-t border-border pt-3">
      <div className="mb-1 flex items-center justify-between"><h4 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Models this applies to</h4>{canWrite && <Button small variant="ghost" onClick={() => setAdding(true)}>Add a model</Button>}</div>
      <ul className="divide-y divide-border text-sm">
        {q.data.fitments.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5"><span><TierBadge tier={f.tier} /> {f.model ? `${f.model.brand} ${f.model.name}` : f.token}{f.isManual && <> <Badge tone="info">Added by an admin</Badge></>}</span>{canWrite && <Button small variant="ghost" disabled={del.isPending} onClick={() => confirm('Remove this model?') && del.mutate(f.id)}>Remove</Button>}</li>
        ))}
      </ul>
      {(del.isError || add.isError) && <Notice tone="danger">{(del.error ?? add.error)?.message}</Notice>}
      {adding && <Modal title="Add a model" onClose={() => setAdding(false)}><ModelPicker onPick={(m) => add.mutate(m.id, { onSuccess: () => setAdding(false) })} /></Modal>}
    </div>
  );
}

function FluidsInner() {
  const canWrite = useCan('catalogue.write');
  const params = useSearchParams();
  const [text, setText] = useState('');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [line, setLine] = useState<CapacityRow | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const q = useDebounced(text);
  const list = usePage<FluidRow>('intel-fluids', 'admin/intelligence/fluids', { q: q || undefined, status: status || undefined });
  return (
    <>
      <Notice tone="warning">Quantities and intervals come from the supplied chart and are indicative. Check each against the manufacturer&apos;s manual for the exact model, then mark it verified.</Notice>
      <div className="mt-4" />
      <Toolbar>
        <div className="w-72"><Field label="Search">{(id) => <Input id={id} placeholder="Brand or model" value={text} onChange={(e) => setText(e.target.value)} />}</Field></div>
        <div className="w-44"><Field label="Verification">{(id) => <Select id={id} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any</option><option value="UNVERIFIED">Not verified</option><option value="NEEDS_REVIEW">Needs review</option><option value="VERIFIED">Verified</option></Select>}</Field></div>
      </Toolbar>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <div className="space-y-3">
            {list.data.items.map((g) => (
              <Card key={g.id} title={<span>{g.brandText}: {modelsLabel(g.modelsText, g.modelsQualifier)}</span>} action={<div className="flex items-center gap-2"><VerificationBadge status={g.verificationStatus} /><VerifyControls kind="fluid" id={g.id} status={g.verificationStatus} title="this oil and coolant row" invalidate={KEYS} canWrite={canWrite} /></div>}>
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-text-muted"><tr><th className="py-1 pr-3">Fluid</th><th className="py-1 pr-3">Grade</th><th className="py-1 pr-3">Quantity</th><th className="py-1 pr-3">Change every</th><th /></tr></thead>
                  <tbody className="divide-y divide-border">
                    {g.capacities.map((c) => (
                      <tr key={c.id}><td className="py-1.5 pr-3 font-medium">{FLUID_LABELS[c.kind] ?? c.kind}</td><td className="py-1.5 pr-3">{c.gradeText ?? '—'}</td><td className="py-1.5 pr-3">{c.notApplicable ? 'Not applicable' : range(c.litresMin, c.litresMax, 'L') ?? <span title={c.rawText}>{c.rawText}</span>}</td><td className="py-1.5 pr-3">{range(c.intervalHoursMin, c.intervalHoursMax, 'hours') ?? '—'}</td><td className="py-1.5 text-right">{canWrite && <Button small variant="ghost" onClick={() => setLine(c)}>Correct</Button>}</td></tr>
                    ))}
                  </tbody>
                </table>
                {g.notesText && <p className="mt-2 text-xs text-text-muted">{g.notesText}</p>}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted"><span><SourceNote source={g.source} full /> · {g.tiers.exact} exact · {g.tiers.family} similar · {g.tiers.group} group{g.tiers.unmatched > 0 && <strong className="text-danger"> · {g.tiers.unmatched} not in catalogue</strong>}</span><Button small variant="ghost" onClick={() => setOpen(open === g.id ? null : g.id)}>{open === g.id ? 'Hide models' : 'Show models'}</Button></div>
                {open === g.id && <Models groupId={g.id} canWrite={canWrite} />}
              </Card>
            ))}
            {list.data.items.length === 0 && <p className="text-sm text-text-muted">Nothing matches.</p>}
          </div>
          <Pager page={list.page} pageSize={list.pageSize} total={list.data.total} onPage={list.setPage} />
        </>
      )}
      {line && <EditLine c={line} onClose={() => setLine(null)} />}
    </>
  );
}

export default function FluidsPage() {
  return <Suspense fallback={<Spinner />}><FluidsInner /></Suspense>;
}
