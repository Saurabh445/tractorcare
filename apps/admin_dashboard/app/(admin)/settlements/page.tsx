'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ConfirmDialog } from '@/components/dialogs';
import { useAction, useCan, usePaged } from '@/components/hooks';
import { Badge, Button, Card, DataTable, ErrorBox, LoadMore, Notice, PageHeader, Select, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateOnly, rupees, statusTone, words } from '@/lib/format';

interface Balance { mechanicId: string; mechanicName: string; balance: string; unsettledBalance: string; unsettledEntries: number; entries: number }
interface Row { id: string; mechanicName: string; periodStart: string; periodEnd: string; payableTotal: string; receivableTotal: string; netAmount: string; direction: string; status: string; paidAt: string | null; createdAt: string }

const DIRECTION: Record<string, string> = { PAY_MECHANIC: 'Pay the mechanic', MECHANIC_PAYS: 'Mechanic pays the platform', NIL: 'Nothing to pay' };

function Settlements() {
  const router = useRouter();
  const params = useSearchParams();
  const [status, setStatus] = useState(params.get('status') ?? '');
  const canRun = useCan('settlements.run');
  const balances = useQuery({ queryKey: ['ledger', 'balances'], queryFn: () => api.get<Balance[]>('admin/ledger/balances') });
  const list = usePaged<Row>('settlements', 'admin/settlements', { status: status || undefined });
  const [draftFor, setDraftFor] = useState<Balance | null>(null);
  const create = useAction((mechanicId: string) => api.post<{ id: string }>('admin/settlements', { mechanicId }), ['settlements', 'ledger', 'overview']);

  return (
    <>
      <PageHeader title="Settlements" subtitle="What the platform and each mechanic owe each other. Online payments are owed to the mechanic; cash the mechanic already holds is owed to the platform as commission." />
      <div className="mb-6">
        <Card title="Balances by mechanic">
          {balances.isPending ? <Spinner /> : balances.isError ? <ErrorBox error={balances.error} retry={() => balances.refetch()} /> : (
            <DataTable rows={balances.data} rowKey={(b) => b.mechanicId} empty="No money has moved yet." columns={[
              { header: 'Mechanic', cell: (b) => <span className="font-semibold">{b.mechanicName}</span> },
              { header: 'Balance', align: 'right', cell: (b) => <>{rupees(b.balance)}<span className="block text-xs text-text-muted">{Number(b.balance) > 0 ? 'we owe them' : Number(b.balance) < 0 ? 'they owe us' : 'even'}</span></> },
              { header: 'Not yet settled', align: 'right', cell: (b) => <>{rupees(b.unsettledBalance)}<span className="block text-xs text-text-muted">{b.unsettledEntries} entries</span></> },
              { header: '', cell: (b) => (canRun && b.unsettledEntries > 0 ? <Button small variant="secondary" onClick={() => setDraftFor(b)}>Draft settlement</Button> : null) },
            ]} />
          )}
        </Card>
      </div>
      <div className="mb-4 w-56"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All settlements</option>{['DRAFT', 'APPROVED', 'PAID'].map((s) => <option key={s} value={s}>{words(s)}</option>)}</Select></div>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable rows={list.rows} rowKey={(s) => s.id} onRowClick={(s) => router.push(`/settlements/${s.id}`)} empty="No settlements yet." columns={[
            { header: 'Mechanic', cell: (s) => <span className="font-semibold text-primary">{s.mechanicName}</span> },
            { header: 'Status', cell: (s) => <Badge tone={statusTone(s.status)}>{words(s.status)}</Badge> },
            { header: 'Period', cell: (s) => `${dateOnly(s.periodStart)} – ${dateOnly(s.periodEnd)}` },
            { header: 'Owed to mechanic', align: 'right', cell: (s) => rupees(s.payableTotal) },
            { header: 'Owed to platform', align: 'right', cell: (s) => rupees(s.receivableTotal) },
            { header: 'Net', align: 'right', cell: (s) => <><strong>{rupees(Math.abs(Number(s.netAmount)).toFixed(2))}</strong><span className="block text-xs text-text-muted">{DIRECTION[s.direction] ?? s.direction}</span></> },
          ]} />
          <LoadMore hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
      {draftFor && (
        <ConfirmDialog title="Draft a settlement" confirmLabel="Create draft" onClose={() => setDraftFor(null)} pending={create.isPending} error={create.error?.message} onConfirm={() => create.mutate(draftFor.mechanicId, { onSuccess: (s) => router.push(`/settlements/${s.id}`) })}>
          <p>Collect all of {draftFor.mechanicName}&apos;s unsettled entries ({draftFor.unsettledEntries}) into one settlement. Nothing is paid or locked until you approve it.</p>
          <div className="mt-3"><Notice>Current unsettled balance: <strong>{rupees(draftFor.unsettledBalance)}</strong></Notice></div>
        </ConfirmDialog>
      )}
    </>
  );
}

export default function SettlementsPage() {
  return <Suspense fallback={<Spinner />}><Settlements /></Suspense>;
}
