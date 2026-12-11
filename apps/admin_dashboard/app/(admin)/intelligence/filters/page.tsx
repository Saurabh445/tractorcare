'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Pager, Toolbar, VerificationBadge, SourceNote, useDebounced, usePage } from '@/components/intelligence';
import { Badge, DataTable, ErrorBox, Field, Input, Select, Spinner } from '@/components/ui';
import { CATEGORY_LABELS, type FilterRow } from '@/lib/intelligence';

function FiltersInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [category, setCategory] = useState(params.get('category') ?? '');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [unmatched, setUnmatched] = useState(params.get('hasUnmatched') === 'true');
  const q = useDebounced(text);
  const list = usePage<FilterRow>('intel-filters', 'admin/intelligence/filters', { q: q || undefined, category: category || undefined, status: status || undefined, hasUnmatched: unmatched || undefined });
  return (
    <>
      <Toolbar>
        <div className="w-72"><Field label="Search" hint="A part number, brand or model">{(id) => <Input id={id} placeholder="OF5025SP, Elofic, 575 DI" value={text} onChange={(e) => setText(e.target.value)} />}</Field></div>
        <div className="w-48"><Field label="Kind">{(id) => <Select id={id} value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All kinds</option>{Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field></div>
        <div className="w-44"><Field label="Verification">{(id) => <Select id={id} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any</option><option value="UNVERIFIED">Not verified</option><option value="NEEDS_REVIEW">Needs review</option><option value="VERIFIED">Verified</option></Select>}</Field></div>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={unmatched} onChange={(e) => setUnmatched(e.target.checked)} /> Names a model we do not have</label>
      </Toolbar>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable
            rows={list.data.items}
            rowKey={(f) => f.id}
            onRowClick={(f) => router.push(`/intelligence/filters/${f.id}`)}
            empty="No filter row matches."
            columns={[
              { header: 'Part', cell: (f) => <div><p className="font-semibold">{CATEGORY_LABELS[f.category]}{f.typeText ? ` · ${f.typeText}` : ''} {!f.isActive && <Badge tone="danger">Off</Badge>}</p><p className="max-w-[28rem] text-xs text-text-muted">{f.brandText}: {f.modelsText}</p></div> },
              { header: 'OEM number', cell: (f) => <span className="text-xs">{f.oemText ?? '—'}</span> },
              { header: 'Approx. price', cell: (f) => (f.approxPrice === null ? '—' : `₹${f.approxPrice}`), align: 'right' },
              { header: 'Models tied', cell: (f) => <span className="text-xs">{f.tiers.exact} exact · {f.tiers.family} similar · {f.tiers.group} group{f.tiers.unmatched > 0 && <> · <strong className="text-danger">{f.tiers.unmatched} not in catalogue</strong></>}</span> },
              { header: 'Verification', cell: (f) => <div className="space-y-1"><VerificationBadge status={f.verificationStatus} /><div><SourceNote source={f.source} /></div></div> },
            ]}
          />
          <Pager page={list.page} pageSize={list.pageSize} total={list.data.total} onPage={list.setPage} />
        </>
      )}
    </>
  );
}

export default function FiltersPage() {
  return <Suspense fallback={<Spinner />}><FiltersInner /></Suspense>;
}
