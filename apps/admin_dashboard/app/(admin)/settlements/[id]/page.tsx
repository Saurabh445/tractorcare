'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/dialogs';
import { useAction, useCan } from '@/components/hooks';
import { Badge, Button, Card, DataTable, ErrorBox, Field, Input, KeyValues, Modal, Notice, PageHeader, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, rupees, statusTone, words } from '@/lib/format';

interface Entry { id: string; entryType: string; amount: string; bookingNo: string | null; memo: string | null; occurredAt: string; isSimulated: boolean }
interface Detail {
  id: string; mechanicId: string; mechanicName: string; periodStart: string; periodEnd: string; payableTotal: string; receivableTotal: string; netAmount: string; direction: string;
  status: string; approvedAt: string | null; paidAt: string | null; payoutReference: string | null; createdAt: string; entries: Entry[];
}

export default function SettlementDetailPage() {
  const { id } = useParams<{ id: string }>();
  const canRun = useCan('settlements.run');
  const q = useQuery({ queryKey: ['settlement', id], queryFn: () => api.get<Detail>(`admin/settlements/${id}`) });
  const [dialog, setDialog] = useState<null | 'approve' | 'pay'>(null);
  const [reference, setReference] = useState('');
  const close = () => setDialog(null);
  const inv = ['settlement', 'settlements', 'ledger', 'overview'];
  const approve = useAction(() => api.post(`admin/settlements/${id}/approve`), inv);
  const pay = useAction((payoutReference: string) => api.post(`admin/settlements/${id}/pay`, { payoutReference }), inv);

  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const s = q.data;
  const net = Number(s.netAmount);
  const sentence = s.direction === 'PAY_MECHANIC' ? `The platform pays ${s.mechanicName} ${rupees(Math.abs(net).toFixed(2))}.` : s.direction === 'MECHANIC_PAYS' ? `${s.mechanicName} pays the platform ${rupees(Math.abs(net).toFixed(2))}.` : 'Nothing is owed either way.';

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/settlements" className="text-primary hover:underline">← Settlements</Link></p>
      <PageHeader title={`Settlement for ${s.mechanicName}`} subtitle={<Badge tone={statusTone(s.status)}>{words(s.status)}</Badge>}
        actions={canRun && (
          <>
            {s.status === 'DRAFT' && <Button onClick={() => setDialog('approve')}>Approve</Button>}
            {s.status === 'APPROVED' && <Button onClick={() => setDialog('pay')}>Mark as paid</Button>}
          </>
        )} />
      <div className="mb-4"><Notice tone={s.status === 'PAID' ? 'success' : 'info'}><strong>{sentence}</strong> {s.status === 'DRAFT' && 'This is a draft: approving it locks the entries listed below.'}{s.status === 'APPROVED' && 'Approved. Pay it outside the platform, then record the payment reference here.'}</Notice></div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Summary" className="lg:col-span-1">
          <KeyValues items={[['Owed to mechanic', rupees(s.payableTotal)], ['Owed to platform', rupees(s.receivableTotal)], ['Net', rupees(s.netAmount)], ['Period', `${dateTime(s.periodStart)} to ${dateTime(s.periodEnd)}`], ['Approved', dateTime(s.approvedAt)], ['Paid', dateTime(s.paidAt)], ['Payment reference', s.payoutReference]]} />
        </Card>
        <div className="lg:col-span-2">
          <Card title={`Entries in this settlement (${s.entries.length})`}>
            <DataTable rows={s.entries} rowKey={(e) => e.id} empty="No entries." columns={[
              { header: 'When', cell: (e) => dateTime(e.occurredAt) },
              { header: 'Kind', cell: (e) => <>{words(e.entryType)}{e.isSimulated && <span className="ml-2"><Badge tone="warning">Simulated</Badge></span>}</> },
              { header: 'Booking', cell: (e) => e.bookingNo ?? '—' },
              { header: 'Amount', align: 'right', cell: (e) => rupees(e.amount) },
            ]} />
          </Card>
        </div>
      </div>
      {dialog === 'approve' && <ConfirmDialog title="Approve this settlement" confirmLabel="Approve" onClose={close} pending={approve.isPending} error={approve.error?.message} onConfirm={() => approve.mutate(undefined, { onSuccess: close })}>{sentence} Approving locks these {s.entries.length} entries to this settlement. If new entries arrived since the draft was made you will be asked to make a new draft.</ConfirmDialog>}
      {dialog === 'pay' && (
        <Modal title="Record the payment" onClose={close}>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (reference.trim().length >= 3) pay.mutate(reference.trim(), { onSuccess: close }); }}>
            <p className="text-sm text-text-muted">After you have actually paid, enter the bank or UPI reference so there is a record.</p>
            <Field label="Payment reference">{(fid) => <Input id={fid} value={reference} onChange={(e) => setReference(e.target.value)} autoFocus />}</Field>
            {pay.isError && <Notice tone="danger">{pay.error.message}</Notice>}
            <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={close}>Back</Button><Button type="submit" disabled={reference.trim().length < 3 || pay.isPending}>{pay.isPending ? 'Saving…' : 'Mark as paid'}</Button></div>
          </form>
        </Modal>
      )}
    </>
  );
}
