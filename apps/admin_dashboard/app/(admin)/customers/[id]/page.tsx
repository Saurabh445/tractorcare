'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/dialogs';
import { useAction, useCan } from '@/components/hooks';
import { Badge, Button, Card, DataTable, ErrorBox, KeyValues, PageHeader, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { bookingTone, dateTime, statusTone, words } from '@/lib/format';

interface Detail {
  id: string; fullName: string; phone: string | null; status: string; lastLoginAt: string | null; villageTown: string | null; district: string | null; state: string | null; pincode: string | null; createdAt: string;
  tractors: { id: string; displayName: string; registrationNumber: string | null; horsepower: number | null; manufacturingYear: number | null; engineHours: string | null; locationLabel: string | null }[];
  recentBookings: { id: string; bookingNo: string; status: string; scheduledStart: string }[];
}

export default function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const canManage = useCan('customers.manage');
  const q = useQuery({ queryKey: ['customer', id], queryFn: () => api.get<Detail>(`admin/customers/${id}`) });
  const [dialog, setDialog] = useState(false);
  const suspended = q.data?.status === 'SUSPENDED';
  const toggle = useAction(() => api.post(`admin/customers/${id}/${suspended ? 'reactivate' : 'suspend'}`), ['customer', 'customers']);
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const c = q.data;
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/customers" className="text-primary hover:underline">← Customers</Link></p>
      <PageHeader title={c.fullName} subtitle={<Badge tone={statusTone(c.status)}>{words(c.status)}</Badge>} actions={canManage && <Button variant={suspended ? 'primary' : 'danger'} onClick={() => setDialog(true)}>{suspended ? 'Reactivate' : 'Suspend'}</Button>} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Profile"><KeyValues items={[['Phone', c.phone], ['Joined', dateTime(c.createdAt)], ['Last sign-in', dateTime(c.lastLoginAt)], ['Address', [c.villageTown, c.district, c.state, c.pincode].filter(Boolean).join(', ') || null]]} /></Card>
        <Card title="Tractors">
          {c.tractors.length === 0 ? <p className="text-sm text-text-muted">No tractors added.</p> : (
            <ul className="space-y-3 text-sm">{c.tractors.map((t) => <li key={t.id}><p className="font-semibold">{t.displayName}</p><p className="text-xs text-text-muted">{[t.registrationNumber, t.horsepower ? `${t.horsepower} hp` : null, t.manufacturingYear, t.engineHours ? `${t.engineHours} h` : null, t.locationLabel].filter(Boolean).join(' · ')}</p></li>)}</ul>
          )}
        </Card>
      </div>
      <div className="mt-6"><Card title="Recent bookings">
        <DataTable rows={c.recentBookings} rowKey={(b) => b.id} empty="No bookings yet." columns={[
          { header: 'Booking', cell: (b) => <Link href={`/bookings/${b.id}`} className="whitespace-nowrap font-semibold text-primary hover:underline">{b.bookingNo}</Link> },
          { header: 'Status', cell: (b) => <Badge tone={bookingTone(b.status)}>{words(b.status)}</Badge> },
          { header: 'Scheduled', cell: (b) => dateTime(b.scheduledStart) },
        ]} />
      </Card></div>
      {dialog && <ConfirmDialog title={suspended ? 'Reactivate this customer' : 'Suspend this customer'} confirmLabel={suspended ? 'Reactivate' : 'Suspend'} danger={!suspended} onClose={() => setDialog(false)} pending={toggle.isPending} error={toggle.error?.message} onConfirm={() => toggle.mutate(undefined, { onSuccess: () => setDialog(false) })}>
        {suspended ? `${c.fullName} will be able to sign in and book again.` : `${c.fullName} is signed out immediately and cannot book until reactivated.`}
      </ConfirmDialog>}
    </>
  );
}
