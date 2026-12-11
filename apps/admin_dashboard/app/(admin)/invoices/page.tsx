'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { usePaged } from '@/components/hooks';
import { Badge, DataTable, ErrorBox, Input, LoadMore, PageHeader, Spinner } from '@/components/ui';
import { dateTime, rupees, statusTone, words } from '@/lib/format';

interface Row { id: string; invoiceNo: string; status: string; bookingNo: string; customerName: string; grandTotal: string; issuedAt: string; paymentStatus: string | null; paymentMethod: string | null; paymentSimulated: boolean }

export default function InvoicesPage() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const list = usePaged<Row>('invoices', 'admin/invoices', { search: search.trim() || undefined });
  return (
    <>
      <PageHeader title="Invoices" subtitle="Created automatically when a job is completed. They cannot be edited, only voided." />
      <div className="mb-4 w-72"><Input aria-label="Search" placeholder="Invoice or booking number" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable rows={list.rows} rowKey={(i) => i.id} onRowClick={(i) => router.push(`/invoices/${i.id}`)} empty="No invoices yet." columns={[
            { header: 'Invoice', cell: (i) => <span className="font-semibold text-primary">{i.invoiceNo}</span> },
            { header: 'Status', cell: (i) => <Badge tone={statusTone(i.status)}>{words(i.status)}</Badge> },
            { header: 'Booking', cell: (i) => i.bookingNo },
            { header: 'Customer', cell: (i) => i.customerName },
            { header: 'Payment', cell: (i) => (i.paymentStatus ? <><Badge tone={statusTone(i.paymentStatus)}>{words(i.paymentStatus)}</Badge> <span className="text-xs text-text-muted">{words(i.paymentMethod)}{i.paymentSimulated ? ' · simulated' : ''}</span></> : <span className="text-text-muted">Unpaid</span>) },
            { header: 'Issued', cell: (i) => dateTime(i.issuedAt) },
            { header: 'Total', align: 'right', cell: (i) => rupees(i.grandTotal) },
          ]} />
          <LoadMore hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
    </>
  );
}
