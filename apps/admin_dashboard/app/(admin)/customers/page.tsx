'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { usePaged } from '@/components/hooks';
import { Badge, DataTable, ErrorBox, Input, LoadMore, PageHeader, Spinner } from '@/components/ui';
import { dateOnly, statusTone, words } from '@/lib/format';

interface Row { id: string; fullName: string; phone: string | null; status: string; district: string | null; state: string | null; bookingCount: number; tractorCount: number; createdAt: string }

export default function CustomersPage() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const list = usePaged<Row>('customers', 'admin/customers', { search: search.trim() || undefined });
  return (
    <>
      <PageHeader title="Customers" subtitle="People who book services. Suspending someone signs them out at once." />
      <div className="mb-4 w-64"><Input aria-label="Search" placeholder="Name or phone" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable rows={list.rows} rowKey={(c) => c.id} onRowClick={(c) => router.push(`/customers/${c.id}`)} empty="No customers match." columns={[
            { header: 'Name', cell: (c) => <><span className="font-semibold text-primary">{c.fullName}</span><span className="block text-xs text-text-muted">{c.phone}</span></> },
            { header: 'Status', cell: (c) => <Badge tone={statusTone(c.status)}>{words(c.status)}</Badge> },
            { header: 'Where', cell: (c) => [c.district, c.state].filter(Boolean).join(', ') || '—' },
            { header: 'Tractors', align: 'right', cell: (c) => c.tractorCount },
            { header: 'Bookings', align: 'right', cell: (c) => c.bookingCount },
            { header: 'Joined', cell: (c) => dateOnly(c.createdAt) },
          ]} />
          <LoadMore hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
    </>
  );
}
