'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ConfirmDialog, ReasonDialog } from '@/components/dialogs';
import { useAction, useCan, usePaged } from '@/components/hooks';
import { Badge, Button, DataTable, ErrorBox, LoadMore, Notice, PageHeader, Select, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, rupees, statusTone, words } from '@/lib/format';

interface Row { id: string; bookingId: string; bookingNo: string; invoiceNo: string; customerName: string; mechanicName: string | null; method: string; status: string; isSimulated: boolean; amount: string; paidAt: string | null; failureReason: string | null; createdAt: string }

function Payments() {
  const params = useSearchParams();
  const [status, setStatus] = useState(params.get('status') ?? '');
  const canManage = useCan('payments.manage');
  const list = usePaged<Row>('payments', 'admin/payments', { status: status || undefined });
  const [action, setAction] = useState<{ kind: 'confirm' | 'reject'; row: Row } | null>(null);
  const done = () => setAction(null);
  const confirm = useAction((id: string) => api.post(`admin/payments/${id}/confirm`), ['payments', 'overview', 'ledger', 'settlements']);
  const reject = useAction((v: { id: string; reason: string }) => api.post(`admin/payments/${v.id}/reject`, { reason: v.reason }), ['payments', 'overview']);

  return (
    <>
      <PageHeader title="Payments" subtitle="Online payments arrive on their own. Cash is recorded by the mechanic, and only counts once you confirm you received it." />
      <div className="mb-4 w-64"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All payments</option><option value="RECORDED">Cash waiting for confirmation</option><option value="SUCCEEDED">Succeeded</option><option value="FAILED">Failed or rejected</option></Select></div>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable rows={list.rows} rowKey={(p) => p.id} empty="No payments match." columns={[
            { header: 'Booking', cell: (p) => <><Link href={`/bookings/${p.bookingId}`} className="whitespace-nowrap font-semibold text-primary hover:underline">{p.bookingNo}</Link><span className="block text-xs text-text-muted">{p.invoiceNo}</span></> },
            { header: 'Customer', cell: (p) => p.customerName },
            { header: 'Mechanic', cell: (p) => p.mechanicName ?? '—' },
            { header: 'Method', cell: (p) => <>{words(p.method)}{p.isSimulated && <span className="ml-2"><Badge tone="warning">Simulated</Badge></span>}</> },
            { header: 'Status', cell: (p) => <><Badge tone={statusTone(p.status)}>{p.status === 'RECORDED' ? 'Awaiting confirmation' : words(p.status)}</Badge>{p.failureReason && <span className="block text-xs text-text-muted">{p.failureReason}</span>}</> },
            { header: 'When', cell: (p) => dateTime(p.paidAt ?? p.createdAt) },
            { header: 'Amount', align: 'right', cell: (p) => rupees(p.amount) },
            { header: '', cell: (p) => (canManage && p.status === 'RECORDED' ? <div className="flex gap-2"><Button small onClick={() => setAction({ kind: 'confirm', row: p })}>Confirm</Button><Button small variant="secondary" onClick={() => setAction({ kind: 'reject', row: p })}>Reject</Button></div> : null) },
          ]} />
          <LoadMore hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
      {action?.kind === 'confirm' && (
        <ConfirmDialog title="Confirm cash received" confirmLabel="Yes, I received it" onClose={done} pending={confirm.isPending} error={confirm.error?.message} onConfirm={() => confirm.mutate(action.row.id, { onSuccess: done })}>
          <p>Confirm that {rupees(action.row.amount)} in cash for {action.row.bookingNo} reached the platform from {action.row.mechanicName ?? 'the mechanic'}.</p>
          <div className="mt-3"><Notice>This adds the platform&apos;s commission to what the mechanic owes, and cannot be undone.</Notice></div>
        </ConfirmDialog>
      )}
      {action?.kind === 'reject' && <ReasonDialog title="Reject this cash record" intro="Use when the mechanic recorded cash that was not actually received. The mechanic can record it again." confirmLabel="Reject" danger onClose={done} pending={reject.isPending} error={reject.error?.message} onSubmit={(reason) => reject.mutate({ id: action.row.id, reason }, { onSuccess: done })} />}
    </>
  );
}

export default function PaymentsPage() {
  return <Suspense fallback={<Spinner />}><Payments /></Suspense>;
}
