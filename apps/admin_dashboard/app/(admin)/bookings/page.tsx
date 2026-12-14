'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { usePaged } from '@/components/hooks';
import { Badge, Button, DataTable, ErrorBox, Input, LoadMore, PageHeader, Select, Spinner } from '@/components/ui';
import { bookingStatusLabel, bookingTone, dateTime, rupees } from '@/lib/format';

export interface BookingRow {
  id: string; bookingNo: string; status: string; requestKind: string; requestLabel: string; scheduledStart: string; slotLabel: string; serviceAddress: string; tractorName: string;
  services: string[]; customerName: string; mechanicName: string | null; quotedTotal: string | null; invoiceNo: string | null; invoiceTotal: string | null;
}

export const BOOKING_STATUSES = ['REQUESTED', 'SEARCHING', 'UNASSIGNED', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'INSPECTING', 'IN_PROGRESS', 'AWAITING_APPROVAL', 'COMPLETION_PENDING', 'COMPLETED', 'CANCELLED'];
const REQUEST_KINDS: [string, string][] = [['SERVICING', 'Tractor servicing'], ['REPAIR', 'Tractor repair'], ['SPARE_PARTS', 'Spare parts purchase'], ['LUBRICANTS', 'Engine oil / lubricants'], ['OTHER', 'Other request']];

type View = 'queue' | 'all';

function Bookings() {
  const router = useRouter();
  const params = useSearchParams();
  // The queue is the default: it is what an admin opens this page to work through.
  const [view, setView] = useState<View>(params.get('status') ? 'all' : params.get('view') === 'all' ? 'all' : 'queue');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const list = usePaged<BookingRow>('bookings', 'admin/bookings', {
    needsMechanic: view === 'queue' ? 'true' : undefined,
    status: view === 'all' ? status || undefined : undefined,
    requestKind: kind || undefined,
    search: search.trim() || undefined,
  });

  return (
    <>
      <PageHeader title="Bookings" subtitle="Every request from customers. New requests wait here until you choose a mechanic for them." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="group" aria-label="View" className="flex gap-2">
          <Button variant={view === 'queue' ? 'primary' : 'secondary'} aria-pressed={view === 'queue'} onClick={() => setView('queue')}>Needs a mechanic</Button>
          <Button variant={view === 'all' ? 'primary' : 'secondary'} aria-pressed={view === 'all'} onClick={() => setView('all')}>All bookings</Button>
        </div>
        {view === 'all' && <div className="w-full sm:w-48"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{BOOKING_STATUSES.map((s) => <option key={s} value={s}>{bookingStatusLabel(s)}</option>)}</Select></div>}
        <div className="w-full sm:w-56"><Select aria-label="Type of request" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All types of request</option>{REQUEST_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>
        <div className="w-full sm:w-64"><Input aria-label="Search by booking number" placeholder="Booking number, e.g. BK-2026-0000" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      </div>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable
            rows={list.rows}
            rowKey={(b) => b.id}
            onRowClick={(b) => router.push(`/bookings/${b.id}`)}
            empty={view === 'queue' ? 'Nothing is waiting for a mechanic. New requests appear here.' : 'No bookings match.'}
            columns={[
              { header: 'Booking', cell: (b) => <span className="whitespace-nowrap font-semibold text-primary">{b.bookingNo}</span> },
              { header: 'Status', cell: (b) => <Badge tone={bookingTone(b.status)}>{bookingStatusLabel(b.status)}</Badge> },
              { header: 'Customer', cell: (b) => b.customerName },
              { header: 'Request', cell: (b) => <>{b.services.length > 0 ? b.services.join(', ') : b.requestLabel}<span className="block text-xs text-text-muted">{b.tractorName}</span></> },
              { header: 'Mechanic', cell: (b) => b.mechanicName ?? <span className="text-text-muted">Not assigned</span> },
              { header: 'Scheduled', cell: (b) => <>{dateTime(b.scheduledStart)}<span className="block text-xs text-text-muted">{b.slotLabel}</span></> },
              { header: 'Amount', align: 'right', cell: (b) => <>{rupees(b.invoiceTotal ?? b.quotedTotal)}{b.invoiceNo && <span className="block text-xs text-text-muted">{b.invoiceNo}</span>}</> },
            ]}
          />
          <LoadMore hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
    </>
  );
}

export default function BookingsPage() {
  return <Suspense fallback={<Spinner />}><Bookings /></Suspense>;
}
