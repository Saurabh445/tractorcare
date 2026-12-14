'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { Badge, Button, Card, DataTable, ErrorBox, Field, Input, Notice, PageHeader, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { rupees } from '@/lib/format';

interface Part { id: string; name: string; brand: string | null; partNumber: string | null; category: string | null; unit: string; referencePrice: string | null; isActive: boolean; fitsCount: number }

export default function PartsPage() {
  const canWrite = useCan('catalogue.write');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ name: '', brand: '', partNumber: '', categoryName: '', referencePrice: '' });
  const q = useQuery({ queryKey: ['parts', search], queryFn: () => api.get<Part[]>(`admin/tractors/parts?search=${encodeURIComponent(search)}`) });
  const create = useAction(() => api.post('admin/tractors/parts', { name: form.name, brand: form.brand || undefined, partNumber: form.partNumber || undefined, categoryName: form.categoryName || undefined, referencePrice: form.referencePrice || undefined }), ['parts']);
  const toggle = useAction((p: Part) => api.patch(`admin/tractors/parts/${p.id}`, { isActive: !p.isActive }), ['parts']);

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/tractors" className="text-primary hover:underline">← Tractor catalogue</Link></p>
      <PageHeader title="Spare parts" subtitle="Parts the team knows about. Link a part to the tractors it fits from a tractor variant's page, so the mechanic sees it on the job." />
      <div className="space-y-6">
        {canWrite && (
          <Card title="Add a part">
            <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined, { onSuccess: () => setForm({ name: '', brand: '', partNumber: '', categoryName: '', referencePrice: '' }) }); }}>
              <Field label="Name">{(id) => <Input id={id} required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
              <Field label="Brand">{(id) => <Input id={id} value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />}</Field>
              <Field label="Part number">{(id) => <Input id={id} value={form.partNumber} onChange={(e) => setForm({ ...form, partNumber: e.target.value })} />}</Field>
              <Field label="Category" hint="e.g. Filters">{(id) => <Input id={id} value={form.categoryName} onChange={(e) => setForm({ ...form, categoryName: e.target.value })} />}</Field>
              <Field label="Price (₹)" hint="A guide, optional">{(id) => <Input id={id} inputMode="decimal" value={form.referencePrice} onChange={(e) => setForm({ ...form, referencePrice: e.target.value })} />}</Field>
              <div className="sm:col-span-2 lg:col-span-5 flex justify-end"><Button type="submit" disabled={create.isPending || form.name.trim().length < 2}>{create.isPending ? 'Adding…' : 'Add part'}</Button></div>
              {create.isError && <div className="sm:col-span-2 lg:col-span-5"><Notice tone="danger">{create.error.message}</Notice></div>}
            </form>
          </Card>
        )}
        <div className="w-full sm:w-72"><Input aria-label="Search parts" placeholder="Search by name or part number" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        {q.isPending ? <Spinner /> : q.isError ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : (
          <DataTable rows={q.data} rowKey={(p) => p.id} empty="No parts yet." columns={[
            { header: 'Part', cell: (p) => <>{p.name}<span className="block text-xs text-text-muted">{[p.partNumber, p.brand, p.category].filter(Boolean).join(' · ')}</span></> },
            { header: 'Guide price', align: 'right', cell: (p) => rupees(p.referencePrice) },
            { header: 'Fits', cell: (p) => (p.fitsCount === 0 ? <span className="text-text-muted">Not linked to a tractor</span> : `${p.fitsCount} tractor${p.fitsCount === 1 ? '' : 's'}`) },
            { header: 'Status', cell: (p) => <Badge tone={p.isActive ? 'success' : 'neutral'}>{p.isActive ? 'Active' : 'Switched off'}</Badge> },
            ...(canWrite ? [{ header: '', align: 'right' as const, cell: (p: Part) => <Button small variant="secondary" loading={toggle.isPending} onClick={() => toggle.mutate(p)}>{p.isActive ? 'Switch off' : 'Switch on'}</Button> }] : []),
          ]} />
        )}
      </div>
    </>
  );
}
