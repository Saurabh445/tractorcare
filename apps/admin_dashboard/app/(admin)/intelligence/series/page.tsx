'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { Pager, Toolbar, VerificationBadge, VerifyControls, SourceNote, useDebounced, usePage } from '@/components/intelligence';
import { Badge, Button, DataTable, ErrorBox, Field, Input, Modal, Notice, Select, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { range, type SeriesRow } from '@/lib/intelligence';

function EditSeries({ s, onClose }: { s: SeriesRow; onClose: () => void }) {
  const [hpMin, setHpMin] = useState(s.hpMin?.toString() ?? '');
  const [hpMax, setHpMax] = useState(s.hpMax?.toString() ?? '');
  const [two, setTwo] = useState(s.offers2wd);
  const [four, setFour] = useState(s.offers4wd);
  const [segment, setSegment] = useState(s.segment ?? '');
  const [active, setActive] = useState(s.isActive);
  const run = useAction(() => api.patch(`admin/intelligence/series/${s.id}`, { ...(hpMin ? { hpMin: Number(hpMin) } : {}), ...(hpMax ? { hpMax: Number(hpMax) } : {}), offers2wd: two, offers4wd: four, segment: segment.trim() || undefined, isActive: active }), ['intel-series', 'intel-summary']);
  return (
    <Modal title={`Edit ${s.name}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate(undefined, { onSuccess: onClose }); }}>
        {s.verificationStatus === 'VERIFIED' && <Notice tone="warning">This series is verified. Editing it puts it back to “needs review”.</Notice>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Lowest horsepower">{(id) => <Input id={id} inputMode="decimal" value={hpMin} onChange={(e) => setHpMin(e.target.value)} />}</Field>
          <Field label="Highest horsepower">{(id) => <Input id={id} inputMode="decimal" value={hpMax} onChange={(e) => setHpMax(e.target.value)} />}</Field>
        </div>
        <fieldset className="flex gap-6 text-sm"><legend className="mb-1 font-medium">Comes in</legend><label className="flex items-center gap-2"><input type="checkbox" checked={two} onChange={(e) => setTwo(e.target.checked)} /> 2WD</label><label className="flex items-center gap-2"><input type="checkbox" checked={four} onChange={(e) => setFour(e.target.checked)} /> 4WD</label></fieldset>
        <Field label="Segment">{(id) => <Input id={id} value={segment} onChange={(e) => setSegment(e.target.value)} />}</Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Show customers this series</label>
        {run.isError && <Notice tone="danger">{run.error.message}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Back</Button><Button type="submit" disabled={run.isPending}>{run.isPending ? 'Saving…' : 'Save'}</Button></div>
      </form>
    </Modal>
  );
}

function SeriesInner() {
  const canWrite = useCan('catalogue.write');
  const params = useSearchParams();
  const [text, setText] = useState('');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [editing, setEditing] = useState<SeriesRow | null>(null);
  const q = useDebounced(text);
  const list = usePage<SeriesRow>('intel-series', 'admin/intelligence/series', { q: q || undefined, status: status || undefined });
  return (
    <>
      <Toolbar>
        <div className="w-64"><Field label="Search">{(id) => <Input id={id} placeholder="Series, brand or segment" value={text} onChange={(e) => setText(e.target.value)} />}</Field></div>
        <div className="w-44"><Field label="Verification">{(id) => <Select id={id} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any</option><option value="UNVERIFIED">Not verified</option><option value="NEEDS_REVIEW">Needs review</option><option value="VERIFIED">Verified</option></Select>}</Field></div>
      </Toolbar>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable
            rows={list.data.items}
            rowKey={(s) => s.id}
            empty="No series matches."
            columns={[
              { header: 'Series', cell: (s) => <div><p className="font-semibold">{s.name} {!s.isActive && <Badge tone="danger">Hidden</Badge>}</p><p className="text-xs text-text-muted">{s.brand.name}{s.segment ? ` · ${s.segment}` : ''}</p></div> },
              { header: 'Power', cell: (s) => range(s.hpMin, s.hpMax, 'hp') ?? <span className="text-text-muted">not listed</span> },
              { header: 'Drive', cell: (s) => [s.offers2wd ? '2WD' : null, s.offers4wd ? '4WD' : null].filter(Boolean).join(' / ') || '—' },
              { header: 'Models', cell: (s) => s.models, align: 'right' },
              { header: 'Verification', cell: (s) => <div className="space-y-1"><VerificationBadge status={s.verificationStatus} /><div><SourceNote source={s.source} /></div></div> },
              { header: '', cell: (s) => canWrite && <div className="flex flex-col items-start gap-1"><Button small variant="ghost" onClick={() => setEditing(s)}>Edit</Button><VerifyControls kind="series" id={s.id} status={s.verificationStatus} title={s.name} invalidate={['intel-series', 'intel-summary']} canWrite={canWrite} /></div> },
            ]}
          />
          <Pager page={list.page} pageSize={list.pageSize} total={list.data.total} onPage={list.setPage} />
        </>
      )}
      {editing && <EditSeries s={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export default function SeriesPage() {
  return <Suspense fallback={<Spinner />}><SeriesInner /></Suspense>;
}
