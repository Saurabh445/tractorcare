'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAction, useCan } from '@/components/hooks';
import { Badge, Button, DataTable, ErrorBox, Field, Modal, Notice, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { dateTime, type Tone } from '@/lib/format';

/** As `GET admin/complaints` sends it: newest first, at most 200. */
interface Complaint {
  id: string;
  kind: 'COMPLAINT' | 'SUPPORT' | 'BOOKING_HELP';
  subject: string;
  description: string;
  status: Status;
  isOpen: boolean;
  resolution: string | null;
  bookingId: string | null;
  bookingNo: string | null;
  createdAt: string;
  updatedAt: string;
  priority: string;
  adminNotes: string | null;
  resolvedAt: string | null;
  raisedBy: { userId: string; role: 'CUSTOMER' | 'MECHANIC'; phone: string | null; name: string | null };
}

type Status = 'OPEN' | 'IN_REVIEW' | 'AWAITING_CUSTOMER' | 'RESOLVED' | 'REJECTED' | 'CLOSED';

const STATUS_LABEL: Record<Status, string> = {
  OPEN: 'New',
  IN_REVIEW: 'Being looked into',
  AWAITING_CUSTOMER: 'Waiting for their reply',
  RESOLVED: 'Resolved',
  REJECTED: 'Closed without action',
  CLOSED: 'Closed',
};
const statusTone = (s: Status): Tone => ({ OPEN: 'brand', IN_REVIEW: 'info', AWAITING_CUSTOMER: 'warning', RESOLVED: 'success', REJECTED: 'neutral', CLOSED: 'neutral' })[s] as Tone;
const KIND_LABEL: Record<Complaint['kind'], string> = { COMPLAINT: 'Problem with a service', BOOKING_HELP: 'Help with a booking', SUPPORT: 'Something else' };

export default function SupportPage() {
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<Complaint | null>(null);
  const list = useQuery({
    queryKey: ['complaints', status],
    queryFn: () => api.get<Complaint[]>(`admin/complaints${qs({ status: status || undefined })}`),
  });

  return (
    <>
      <PageHeader
        title="Support & complaints"
        subtitle="Raised from Help & Support in the customer and mechanic apps. What you write as the reply is shown to the person in the app; notes stay with the team."
      />
      <div className="mb-4 w-64">
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          {(Object.keys(STATUS_LABEL) as Status[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </Select>
      </div>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <DataTable
          rows={list.data}
          rowKey={(c) => c.id}
          onRowClick={setOpen}
          empty={status ? 'Nothing with this status.' : 'No complaints or support requests yet.'}
          columns={[
            { header: 'Subject', cell: (c) => <><span className="font-semibold">{c.subject}</span><span className="block text-xs text-text-muted">{KIND_LABEL[c.kind]}</span></> },
            { header: 'From', cell: (c) => <>{c.raisedBy.name ?? '—'}<span className="block text-xs text-text-muted">{c.raisedBy.role === 'MECHANIC' ? 'Mechanic' : 'Customer'} · {c.raisedBy.phone ?? 'no phone'}</span></> },
            { header: 'Booking', cell: (c) => (c.bookingId ? <Link href={`/bookings/${c.bookingId}`} onClick={(e) => e.stopPropagation()} className="whitespace-nowrap font-semibold text-primary hover:underline">{c.bookingNo}</Link> : '—') },
            { header: 'Status', cell: (c) => <Badge tone={statusTone(c.status)}>{STATUS_LABEL[c.status]}</Badge> },
            { header: 'Raised', cell: (c) => dateTime(c.createdAt) },
          ]}
        />
      )}
      {open && <ComplaintDialog complaint={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function ComplaintDialog({ complaint: c, onClose }: { complaint: Complaint; onClose: () => void }) {
  const canManage = useCan('support.manage');
  const [status, setStatus] = useState<Status>(c.status);
  const [resolution, setResolution] = useState(c.resolution ?? '');
  const [adminNotes, setAdminNotes] = useState(c.adminNotes ?? '');
  const save = useAction(
    () => api.patch(`admin/complaints/${c.id}`, { status, resolution: resolution.trim(), adminNotes: adminNotes.trim() }),
    ['complaints'],
  );
  const closing = (status === 'RESOLVED' || status === 'REJECTED' || status === 'CLOSED') && c.isOpen;

  return (
    <Modal title={c.subject} onClose={onClose} wide>
      <p className="mb-1 text-xs text-text-muted">
        {KIND_LABEL[c.kind]} · from {c.raisedBy.name ?? 'unknown'} ({c.raisedBy.role === 'MECHANIC' ? 'mechanic' : 'customer'}{c.raisedBy.phone ? `, ${c.raisedBy.phone}` : ''}) · {dateTime(c.createdAt)}
      </p>
      <p className="mb-4 whitespace-pre-wrap rounded-md border border-border bg-background p-3 text-sm">{c.description}</p>
      {c.resolvedAt && <p className="mb-3 text-xs text-text-muted">Closed {dateTime(c.resolvedAt)}</p>}
      {canManage ? (
        <div className="space-y-3">
          <Field label="Status">{(id) => (
            <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as Status)}>
              {(Object.keys(STATUS_LABEL) as Status[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </Select>
          )}</Field>
          <Field label="Reply to the person" hint="Shown in their app under My complaints.">{(id) => <Textarea id={id} rows={4} maxLength={2000} value={resolution} onChange={(e) => setResolution(e.target.value)} />}</Field>
          <Field label="Team notes" hint="Only the team sees these.">{(id) => <Textarea id={id} rows={3} maxLength={2000} value={adminNotes} onChange={(e) => setAdminNotes(e.target.value)} />}</Field>
          {closing && !resolution.trim() && <Notice tone="warning">You are closing this without a reply. The person will only see the new status.</Notice>}
          {save.error && <Notice tone="danger">{save.error.message}</Notice>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>{save.isPending ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      ) : (
        <>
          {c.resolution && <><p className="text-xs font-semibold text-text-muted">Reply</p><p className="mb-3 whitespace-pre-wrap text-sm">{c.resolution}</p></>}
          <Notice>You can read complaints but not answer them. Ask a super admin for the support manage permission.</Notice>
        </>
      )}
    </Modal>
  );
}
