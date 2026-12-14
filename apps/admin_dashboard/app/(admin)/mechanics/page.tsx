'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { usePaged } from '@/components/hooks';
import { Badge, DataTable, ErrorBox, Input, LoadMore, PageHeader, Select, Spinner } from '@/components/ui';
import { dateTime, statusTone, words } from '@/lib/format';

export interface MechanicRow {
  id: string; fullName: string; phone: string | null; userStatus: string; approvalStatus: string; isAvailable: boolean; availabilityUpdatedAt: string | null;
  district: string | null; state: string | null; experienceYears: number | null; jobsCompleted: number; ratingAvg: string;
}

function Mechanics() {
  const router = useRouter();
  const params = useSearchParams();
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [duty, setDuty] = useState(params.get('duty') ?? '');
  const [search, setSearch] = useState('');
  const list = usePaged<MechanicRow>('mechanics', 'admin/mechanics', { status: status || undefined, onDuty: duty || undefined, search: search.trim() || undefined });
  return (
    <>
      <PageHeader title="Mechanics" subtitle="Approve new mechanics, and suspend anyone who should stop receiving jobs." />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="w-full sm:w-48"><Select aria-label="Approval status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'].map((s) => <option key={s} value={s}>{words(s)}</option>)}</Select></div>
        <div className="w-full sm:w-44"><Select aria-label="Duty" value={duty} onChange={(e) => setDuty(e.target.value)}><option value="">On or off duty</option><option value="true">On duty</option><option value="false">Off duty</option></Select></div>
        <div className="w-full sm:w-64"><Input aria-label="Search" placeholder="Name or phone" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      </div>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable rows={list.rows} rowKey={(m) => m.id} onRowClick={(m) => router.push(`/mechanics/${m.id}`)} empty="No mechanics match." columns={[
            { header: 'Name', cell: (m) => <><span className="font-semibold text-primary">{m.fullName}</span><span className="block text-xs text-text-muted">{m.phone}</span></> },
            { header: 'Approval', cell: (m) => <Badge tone={statusTone(m.approvalStatus)}>{words(m.approvalStatus)}</Badge> },
            { header: 'Duty', cell: (m) => <>{m.isAvailable ? <Badge tone="success">On duty</Badge> : <Badge tone="neutral">Off duty</Badge>}{m.availabilityUpdatedAt && <span className="block text-xs text-text-muted">since {dateTime(m.availabilityUpdatedAt)}</span>}</> },
            { header: 'Where', cell: (m) => [m.district, m.state].filter(Boolean).join(', ') || '—' },
            { header: 'Experience', align: 'right', cell: (m) => (m.experienceYears === null ? '—' : `${m.experienceYears} yrs`) },
            { header: 'Jobs done', align: 'right', cell: (m) => m.jobsCompleted },
            { header: 'Rating', align: 'right', cell: (m) => (m.jobsCompleted === 0 ? '—' : m.ratingAvg) },
          ]} />
          <LoadMore hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
    </>
  );
}

export default function MechanicsPage() {
  return <Suspense fallback={<Spinner />}><Mechanics /></Suspense>;
}
