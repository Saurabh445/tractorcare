'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { Badge, Button, Card, DataTable, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { dateOnly, rupees } from '@/lib/format';

interface Pricing { id: string; tractorModel: { id: string; name: string } | null; hpMin: number | null; hpMax: number | null; basePrice: string; labourCharge: string; validFrom: string; validTo: string | null; isActive: boolean }
interface Service { id: string; name: string; description: string | null; category: { id: string; name: string }; requiresQuotation: boolean; estimatedDurationMin: number | null; isActive: boolean; taxRateId: string | null; pricing: Pricing[] }
interface Category { id: string; name: string }
interface TaxRate { id: string; code: string; name: string; rate: string; isActive: boolean }
interface Slot { id: string; label: string; start: string; end: string; isActive: boolean }
interface Brand { id: string; name: string; models: { id: string; name: string; horsepower: number | null }[] }

const scope = (p: Pricing) => (p.tractorModel ? `Only ${p.tractorModel.name}` : p.hpMin || p.hpMax ? `${p.hpMin ?? 0}${p.hpMax ? `–${p.hpMax}` : '+'} hp` : 'Any tractor');

function Form({ title, onClose, onSubmit, pending, error, children, submitLabel = 'Save', valid = true }: { title: string; onClose: () => void; onSubmit: () => void; pending: boolean; error?: string | null; children: ReactNode; submitLabel?: string; valid?: boolean }) {
  const submit = (e: FormEvent) => { e.preventDefault(); if (valid) onSubmit(); };
  return (
    <Modal title={title} onClose={onClose}>
      <form className="space-y-4" onSubmit={submit}>
        {children}
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Back</Button><Button type="submit" disabled={!valid || pending}>{pending ? 'Saving…' : submitLabel}</Button></div>
      </form>
    </Modal>
  );
}

function NewService({ categories, taxRates, onClose }: { categories: Category[]; taxRates: TaxRate[]; onClose: () => void }) {
  const [f, setF] = useState({ name: '', categoryId: '', description: '', minutes: '90', taxRateId: '' });
  const m = useAction(() => api.post('admin/catalogue/services', { name: f.name.trim(), categoryId: f.categoryId, description: f.description.trim() || undefined, estimatedDurationMin: Number(f.minutes) || undefined, taxRateId: f.taxRateId || undefined }), ['services']);
  return (
    <Form title="New service" onClose={onClose} onSubmit={() => m.mutate(undefined, { onSuccess: onClose })} pending={m.isPending} error={m.error?.message} valid={f.name.trim().length >= 2 && !!f.categoryId} submitLabel="Create service">
      <Field label="Name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />}</Field>
      <Field label="Category">{(id) => <Select id={id} value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">Choose…</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
      <Field label="Description (optional)">{(id) => <Textarea id={id} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
      <Field label="Usual duration (minutes)">{(id) => <Input id={id} type="number" min={5} max={1440} value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} />}</Field>
      <Field label="Tax" hint="Leave empty for no tax. Rates are managed in the Tax rates tab.">{(id) => <Select id={id} value={f.taxRateId} onChange={(e) => setF({ ...f, taxRateId: e.target.value })}><option value="">No tax</option>{taxRates.filter((t) => t.isActive).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.rate}%)</option>)}</Select>}</Field>
      <p className="text-xs text-text-muted">A new service cannot be booked until it has a price.</p>
    </Form>
  );
}

function NewPrice({ service, brands, onClose }: { service: Service; brands: Brand[]; onClose: () => void }) {
  const [f, setF] = useState({ scope: 'any', modelId: '', hpMin: '', hpMax: '', base: '', labour: '0' });
  const body = () => ({
    basePrice: Number(f.base).toFixed(2),
    labourCharge: Number(f.labour || 0).toFixed(2),
    ...(f.scope === 'model' ? { tractorModelId: f.modelId } : {}),
    ...(f.scope === 'hp' ? { hpMin: f.hpMin ? Number(f.hpMin) : undefined, hpMax: f.hpMax ? Number(f.hpMax) : undefined } : {}),
  });
  const m = useAction(() => api.post(`admin/catalogue/services/${service.id}/pricing`, body()), ['services']);
  const valid = f.base !== '' && Number(f.base) >= 0 && (f.scope !== 'model' || !!f.modelId) && (f.scope !== 'hp' || !!(f.hpMin || f.hpMax));
  return (
    <Form title={`Add a price for ${service.name}`} onClose={onClose} onSubmit={() => m.mutate(undefined, { onSuccess: onClose })} pending={m.isPending} error={m.error?.message} valid={valid} submitLabel="Add price">
      <Field label="Applies to" hint="The most specific price wins: one exact model, then a horsepower range, then any tractor.">{(id) => <Select id={id} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })}><option value="any">Any tractor</option><option value="hp">A horsepower range</option><option value="model">One exact tractor model</option></Select>}</Field>
      {f.scope === 'hp' && <div className="grid grid-cols-2 gap-3"><Field label="From hp">{(id) => <Input id={id} type="number" min={1} value={f.hpMin} onChange={(e) => setF({ ...f, hpMin: e.target.value })} />}</Field><Field label="To hp (optional)">{(id) => <Input id={id} type="number" min={1} value={f.hpMax} onChange={(e) => setF({ ...f, hpMax: e.target.value })} />}</Field></div>}
      {f.scope === 'model' && <Field label="Tractor model">{(id) => <Select id={id} value={f.modelId} onChange={(e) => setF({ ...f, modelId: e.target.value })}><option value="">Choose…</option>{brands.filter((b) => b.models.length).map((b) => <optgroup key={b.id} label={b.name}>{b.models.map((mo) => <option key={mo.id} value={mo.id}>{b.name} {mo.name}{mo.horsepower ? ` (${mo.horsepower} hp)` : ''}</option>)}</optgroup>)}</Select>}</Field>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Service price (₹)">{(id) => <Input id={id} type="number" min={0} step="0.01" value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })} />}</Field>
        <Field label="Labour charge (₹)">{(id) => <Input id={id} type="number" min={0} step="0.01" value={f.labour} onChange={(e) => setF({ ...f, labour: e.target.value })} />}</Field>
      </div>
    </Form>
  );
}

function Services({ canWrite }: { canWrite: boolean }) {
  const services = useQuery({ queryKey: ['services'], queryFn: () => api.get<Service[]>('admin/catalogue/services?includeInactive=true') });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.get<Category[]>('admin/catalogue/categories') });
  const taxRates = useQuery({ queryKey: ['tax-rates'], queryFn: () => api.get<TaxRate[]>('admin/catalogue/tax-rates') });
  const brands = useQuery({ queryKey: ['brands'], queryFn: () => api.get<Brand[]>('catalogue/tractor-brands') });
  const [dialog, setDialog] = useState<null | { kind: 'service' } | { kind: 'price'; service: Service }>(null);
  const toggleService = useAction((v: { id: string; isActive: boolean }) => api.patch(`admin/catalogue/services/${v.id}`, { isActive: v.isActive }), ['services']);
  const togglePrice = useAction((v: { id: string; isActive: boolean }) => api.patch(`admin/catalogue/pricing/${v.id}`, { isActive: v.isActive }), ['services']);
  if (services.isPending || categories.isPending || taxRates.isPending || brands.isPending) return <Spinner />;
  const err = services.error ?? categories.error ?? taxRates.error ?? brands.error;
  if (err) return <ErrorBox error={err} retry={() => services.refetch()} />;
  const taxName = (id: string | null) => (id ? taxRates.data?.find((t) => t.id === id)?.name ?? 'Tax' : 'No tax');

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3"><Notice tone="warning">Demo prices were made up for testing. Set the real ones here.</Notice>{canWrite && <Button onClick={() => setDialog({ kind: 'service' })}>New service</Button>}</div>
      <div className="space-y-4">
        {services.data!.map((s) => (
          <Card key={s.id} title={<span className={s.isActive ? '' : 'text-text-muted'}>{s.name} <Badge>{s.category.name}</Badge> {!s.isActive && <Badge tone="danger">Switched off</Badge>}</span>}
            action={canWrite && <div className="flex gap-2"><Button small variant="secondary" onClick={() => setDialog({ kind: 'price', service: s })}>Add price</Button><Button small variant="ghost" onClick={() => toggleService.mutate({ id: s.id, isActive: !s.isActive })}>{s.isActive ? 'Switch off' : 'Switch on'}</Button></div>}>
            <p className="mb-3 text-xs text-text-muted">{s.estimatedDurationMin ? `About ${s.estimatedDurationMin} min · ` : ''}{taxName(s.taxRateId)}{s.description ? ` · ${s.description}` : ''}</p>
            {s.pricing.length === 0 ? <Notice tone="warning">No price yet: customers cannot book this service.</Notice> : (
              <DataTable rows={s.pricing} rowKey={(p) => p.id} empty="" columns={[
                { header: 'Applies to', cell: (p) => <span className={p.isActive ? '' : 'text-text-muted line-through'}>{scope(p)}</span> },
                { header: 'Service', align: 'right', cell: (p) => rupees(p.basePrice) },
                { header: 'Labour', align: 'right', cell: (p) => rupees(p.labourCharge) },
                { header: 'From', cell: (p) => dateOnly(p.validFrom) },
                { header: '', cell: (p) => (canWrite ? <Button small variant="ghost" onClick={() => togglePrice.mutate({ id: p.id, isActive: !p.isActive })}>{p.isActive ? 'Switch off' : 'Switch on'}</Button> : null) },
              ]} />
            )}
          </Card>
        ))}
      </div>
      {dialog?.kind === 'service' && <NewService categories={categories.data!} taxRates={taxRates.data!} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'price' && <NewPrice service={dialog.service} brands={brands.data!} onClose={() => setDialog(null)} />}
    </>
  );
}

function TaxRates({ canWrite }: { canWrite: boolean }) {
  const q = useQuery({ queryKey: ['tax-rates'], queryFn: () => api.get<TaxRate[]>('admin/catalogue/tax-rates') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ code: '', name: '', rate: '' });
  const m = useAction(() => api.post('admin/catalogue/tax-rates', { code: f.code.trim(), name: f.name.trim(), rate: Number(f.rate).toFixed(2) }), ['tax-rates']);
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  return (
    <>
      <div className="mb-4 flex justify-between gap-3"><Notice>Which rate applies to which service is decided with the business&apos;s accountant. The demo rate is a placeholder.</Notice>{canWrite && <Button onClick={() => setOpen(true)}>New tax rate</Button>}</div>
      <DataTable rows={q.data} rowKey={(t) => t.id} empty="No tax rates." columns={[{ header: 'Code', cell: (t) => <span className="font-mono text-xs">{t.code}</span> }, { header: 'Name', cell: (t) => t.name }, { header: 'Rate', align: 'right', cell: (t) => `${t.rate}%` }, { header: '', cell: (t) => (t.isActive ? <Badge tone="success">Active</Badge> : <Badge>Off</Badge>) }]} />
      {open && <Form title="New tax rate" onClose={() => setOpen(false)} onSubmit={() => m.mutate(undefined, { onSuccess: () => setOpen(false) })} pending={m.isPending} error={m.error?.message} valid={f.code.trim().length >= 2 && f.name.trim().length >= 2 && f.rate !== ''}>
        <Field label="Code" hint="Letters and digits, e.g. GST18">{(id) => <Input id={id} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} autoFocus />}</Field>
        <Field label="Name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Rate (%)">{(id) => <Input id={id} type="number" min={0} max={100} step="0.01" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}</Field>
      </Form>}
    </>
  );
}

function TimeSlots({ canWrite }: { canWrite: boolean }) {
  const q = useQuery({ queryKey: ['time-slots'], queryFn: () => api.get<Slot[]>('admin/catalogue/time-slots') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ label: '', start: '08:00', end: '11:00' });
  const create = useAction(() => api.post('admin/catalogue/time-slots', { label: f.label.trim(), start: f.start, end: f.end }), ['time-slots']);
  const toggle = useAction((v: { id: string; isActive: boolean }) => api.patch(`admin/catalogue/time-slots/${v.id}`, { isActive: v.isActive }), ['time-slots']);
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  return (
    <>
      {canWrite && <div className="mb-4 text-right"><Button onClick={() => setOpen(true)}>New time slot</Button></div>}
      <DataTable rows={q.data} rowKey={(s) => s.id} empty="No time slots." columns={[{ header: 'Label', cell: (s) => s.label }, { header: 'From', cell: (s) => s.start }, { header: 'To', cell: (s) => s.end }, { header: '', cell: (s) => (canWrite ? <Button small variant="ghost" onClick={() => toggle.mutate({ id: s.id, isActive: !s.isActive })}>{s.isActive ? 'Switch off' : 'Switch on'}</Button> : null) }, { header: 'Status', cell: (s) => (s.isActive ? <Badge tone="success">Offered</Badge> : <Badge>Off</Badge>) }]} />
      {open && <Form title="New time slot" onClose={() => setOpen(false)} onSubmit={() => create.mutate(undefined, { onSuccess: () => setOpen(false) })} pending={create.isPending} error={create.error?.message} valid={f.label.trim().length >= 2 && f.start < f.end}>
        <Field label="Label">{(id) => <Input id={id} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} autoFocus />}</Field>
        <div className="grid grid-cols-2 gap-3"><Field label="From">{(id) => <Input id={id} type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />}</Field><Field label="To">{(id) => <Input id={id} type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />}</Field></div>
      </Form>}
    </>
  );
}

function Tractors({ canWrite }: { canWrite: boolean }) {
  const q = useQuery({ queryKey: ['brands'], queryFn: () => api.get<Brand[]>('catalogue/tractor-brands') });
  const [dialog, setDialog] = useState<null | 'brand' | 'model'>(null);
  const [f, setF] = useState({ name: '', brandId: '', hp: '' });
  const brand = useAction(() => api.post('admin/catalogue/tractor-brands', { name: f.name.trim() }), ['brands']);
  const model = useAction(() => api.post('admin/catalogue/tractor-models', { brandId: f.brandId, name: f.name.trim(), horsepower: f.hp ? Number(f.hp) : undefined }), ['brands']);
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const close = () => { setDialog(null); setF({ name: '', brandId: '', hp: '' }); };
  return (
    <>
      {canWrite && <div className="mb-4 flex justify-end gap-2"><Button variant="secondary" onClick={() => setDialog('brand')}>New brand</Button><Button onClick={() => setDialog('model')}>New model</Button></div>}
      <div className="grid gap-4 md:grid-cols-2">
        {q.data.map((b) => <Card key={b.id} title={b.name}>{b.models.length === 0 ? <p className="text-sm text-text-muted">No models yet.</p> : <ul className="space-y-1 text-sm">{b.models.map((m) => <li key={m.id} className="flex justify-between"><span>{m.name}</span><span className="text-text-muted">{m.horsepower ? `${m.horsepower} hp` : '—'}</span></li>)}</ul>}</Card>)}
      </div>
      {dialog === 'brand' && <Form title="New brand" onClose={close} onSubmit={() => brand.mutate(undefined, { onSuccess: close })} pending={brand.isPending} error={brand.error?.message} valid={f.name.trim().length >= 2}><Field label="Brand name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />}</Field></Form>}
      {dialog === 'model' && <Form title="New tractor model" onClose={close} onSubmit={() => model.mutate(undefined, { onSuccess: close })} pending={model.isPending} error={model.error?.message} valid={!!f.brandId && f.name.trim().length >= 1}>
        <Field label="Brand">{(id) => <Select id={id} value={f.brandId} onChange={(e) => setF({ ...f, brandId: e.target.value })}><option value="">Choose…</option>{q.data.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
        <Field label="Model name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Horsepower" hint="Used to choose horsepower-range prices.">{(id) => <Input id={id} type="number" min={1} max={500} value={f.hp} onChange={(e) => setF({ ...f, hp: e.target.value })} />}</Field>
      </Form>}
    </>
  );
}

const TABS = [['services', 'Services & prices'], ['tax', 'Tax rates'], ['slots', 'Time slots'], ['tractors', 'Tractor brands & models']] as const;

export default function CataloguePage() {
  const canWrite = useCan('catalogue.write');
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('services');
  return (
    <>
      <PageHeader title="Services & prices" subtitle="What customers can book, and what it costs. A price is pinned to a booking when it is made, so later changes never alter existing bookings." />
      <div role="tablist" className="mb-6 flex flex-wrap gap-1 border-b border-border">
        {TABS.map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === key ? 'border-brand text-on-brand-subtle' : 'border-transparent text-text-muted hover:text-text'}`}>{label}</button>)}
      </div>
      {tab === 'services' && <Services canWrite={canWrite} />}
      {tab === 'tax' && <TaxRates canWrite={canWrite} />}
      {tab === 'slots' && <TimeSlots canWrite={canWrite} />}
      {tab === 'tractors' && <Tractors canWrite={canWrite} />}
    </>
  );
}
