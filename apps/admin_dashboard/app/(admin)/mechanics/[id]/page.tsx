'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog, ReasonDialog } from '@/components/dialogs';
import { useAction, useCan } from '@/components/hooks';
import { Badge, Button, Card, ErrorBox, KeyValues, Notice, PageHeader, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, statusTone, words } from '@/lib/format';

interface Detail {
  id: string; fullName: string; phone: string | null; userStatus: string; approvalStatus: string; isAvailable: boolean; availabilityUpdatedAt: string | null; district: string | null; state: string | null;
  experienceYears: number | null; jobsCompleted: number; ratingAvg: string; ratingCount: number; createdAt: string; addressLine: string | null; villageTown: string | null; pincode: string | null;
  workshopName: string | null; workshopAddress: string | null; rejectionReason: string | null; suspensionReason: string | null; reviewedAt: string | null;
  skills: string[]; serviceAreas: { label: string; centerLat: number; centerLng: number; radiusKm: number }[]; documents: { id: string; type: string; status: string }[];
}

export default function MechanicDetailPage() {
  const { id } = useParams<{ id: string }>();
  const canApprove = useCan('mechanics.approve');
  const q = useQuery({ queryKey: ['mechanic', id], queryFn: () => api.get<Detail>(`admin/mechanics/${id}`) });
  const [dialog, setDialog] = useState<null | 'approve' | 'reject' | 'suspend' | 'reinstate'>(null);
  const close = () => setDialog(null);
  const inv = ['mechanic', 'mechanics', 'overview'];
  const approve = useAction(() => api.post(`admin/mechanics/${id}/approve`), inv);
  const reinstate = useAction(() => api.post(`admin/mechanics/${id}/reinstate`), inv);
  const reject = useAction((reason: string) => api.post(`admin/mechanics/${id}/reject`, { reason }), inv);
  const suspend = useAction((reason: string) => api.post(`admin/mechanics/${id}/suspend`, { reason }), inv);

  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const m = q.data;
  const incomplete = m.skills.length === 0 || m.serviceAreas.length === 0;

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/mechanics" className="text-primary hover:underline">← Mechanics</Link></p>
      <PageHeader title={m.fullName} subtitle={<><Badge tone={statusTone(m.approvalStatus)}>{words(m.approvalStatus)}</Badge> {m.approvalStatus === 'APPROVED' && (m.isAvailable ? <Badge tone="success">On duty</Badge> : <Badge tone="neutral">Off duty</Badge>)}{m.availabilityUpdatedAt && <span className="ml-1 text-xs text-text-muted">since {dateTime(m.availabilityUpdatedAt)}</span>}</>}
        actions={canApprove && (
          <>
            {m.approvalStatus === 'PENDING' && <><Button onClick={() => setDialog('approve')}>Approve</Button><Button variant="danger" onClick={() => setDialog('reject')}>Reject</Button></>}
            {m.approvalStatus === 'APPROVED' && <Button variant="danger" onClick={() => setDialog('suspend')}>Suspend</Button>}
            {m.approvalStatus === 'SUSPENDED' && <Button onClick={() => setDialog('reinstate')}>Reinstate</Button>}
          </>
        )} />
      {m.approvalStatus === 'PENDING' && incomplete && <div className="mb-4"><Notice tone="warning">The profile is not complete (skills or service area missing). An approved mechanic cannot go on duty until it is.</Notice></div>}
      {m.rejectionReason && m.approvalStatus === 'REJECTED' && <div className="mb-4"><Notice tone="danger">Rejected: {m.rejectionReason}</Notice></div>}
      {m.suspensionReason && m.approvalStatus === 'SUSPENDED' && <div className="mb-4"><Notice tone="danger">Suspended: {m.suspensionReason}</Notice></div>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Profile">
          <KeyValues items={[
            ['Phone', m.phone], ['Joined', dateTime(m.createdAt)], ['Workshop', m.workshopName], ['Workshop address', m.workshopAddress],
            ['Home', [m.villageTown, m.district, m.state, m.pincode].filter(Boolean).join(', ') || null], ['Experience', m.experienceYears === null ? null : `${m.experienceYears} years`],
            ['Jobs completed', m.jobsCompleted], ['Rating', m.ratingCount === 0 ? 'No ratings yet' : `${m.ratingAvg} (${m.ratingCount})`], ['Reviewed', dateTime(m.reviewedAt)],
          ]} />
        </Card>
        <div className="space-y-6">
          <Card title="Skills">{m.skills.length ? <div className="flex flex-wrap gap-2">{m.skills.map((s) => <Badge key={s} tone="info">{s}</Badge>)}</div> : <p className="text-sm text-text-muted">No skills chosen yet.</p>}</Card>
          <Card title="Service area">{m.serviceAreas.length ? <ul className="space-y-1 text-sm">{m.serviceAreas.map((a, i) => <li key={i}>{a.label}: within <strong>{a.radiusKm} km</strong> of {a.centerLat.toFixed(3)}, {a.centerLng.toFixed(3)}</li>)}</ul> : <p className="text-sm text-text-muted">No service area set yet.</p>}</Card>
          <Card title="Documents">{m.documents.length ? <ul className="text-sm">{m.documents.map((d) => <li key={d.id}>{words(d.type)} — {words(d.status)}</li>)}</ul> : <p className="text-sm text-text-muted">Document upload is not part of this version of the app.</p>}</Card>
        </div>
      </div>
      {dialog === 'approve' && <ConfirmDialog title="Approve this mechanic" confirmLabel="Approve" onClose={close} pending={approve.isPending} error={approve.error?.message} onConfirm={() => approve.mutate(undefined, { onSuccess: close })}>{m.fullName} will be able to go on duty and receive jobs. Check their profile first.</ConfirmDialog>}
      {dialog === 'reinstate' && <ConfirmDialog title="Reinstate this mechanic" confirmLabel="Reinstate" onClose={close} pending={reinstate.isPending} error={reinstate.error?.message} onConfirm={() => reinstate.mutate(undefined, { onSuccess: close })}>{m.fullName} will be approved again and can go back on duty.</ConfirmDialog>}
      {dialog === 'reject' && <ReasonDialog title="Reject this mechanic" intro="The mechanic can read this reason in the app." confirmLabel="Reject" danger onClose={close} pending={reject.isPending} error={reject.error?.message} onSubmit={(r) => reject.mutate(r, { onSuccess: close })} />}
      {dialog === 'suspend' && <ReasonDialog title="Suspend this mechanic" intro="They go off duty immediately and open job offers are withdrawn. Jobs already accepted stay with them until you reassign." confirmLabel="Suspend" danger onClose={close} pending={suspend.isPending} error={suspend.error?.message} onSubmit={(r) => suspend.mutate(r, { onSuccess: close })} />}
    </>
  );
}
