'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCan } from '@/components/hooks';
import { Icon } from '@/components/icons';
import { useDebounced } from '@/components/intelligence';
import { BasisBadge, PhonePreview } from '@/components/messaging';
import { Badge, Button, Card, Field, Input, Modal, Notice, Select, Spinner, Textarea } from '@/components/ui';
import { api, ApiError, qs } from '@/lib/api';
import { TASK_LABELS } from '@/lib/intelligence';
import {
  ACTION_LABEL,
  ADMIN_CATEGORIES,
  BASIS_LABEL,
  CATEGORY_LABEL,
  PRIORITY_LABEL,
  RECOMMENDATION_CATEGORIES,
  REQUEST_KIND_LABEL,
  type Action,
  type Audience,
  type AudiencePreview,
  type Basis,
  type Campaign,
  type CampaignKind,
  type CatalogueTree,
  type CustomerHit,
  type MessageTemplate,
  type PartHit,
  type Priority,
  type TractorRow,
} from '@/lib/messaging';

type Mode = 'customers' | 'tractors' | 'group' | 'all';
interface Picked { id: string; name: string; sub?: string | null }

export interface EditorSeed {
  kind: CampaignKind;
  /** Pre-chosen tractor (from the Tractors page). */
  tractor?: Picked | null;
  customer?: Picked | null;
  /** Pre-chosen tractors (from the usage analytics selection): can be thousands. */
  tractors?: Picked[];
  /** Where the pre-chosen tractors came from, shown above the form. */
  source?: string | null;
  /** A standard template to start from. */
  template?: MessageTemplate | null;
}

const toLocalInput = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const num = (s: string): number | undefined => (s.trim() === '' ? undefined : Number(s));

function Section({ step, title, hint, children }: { step: number; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-bold text-on-secondary">{step}</span>
        <div>
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-sm text-text-muted">{hint}</p>}
        </div>
      </div>
      {children}
    </Card>
  );
}

const Chip = ({ label, sub, onRemove }: { label: string; sub?: string | null; onRemove: () => void }) => (
  <span className="inline-flex items-center gap-2 rounded-md border border-border bg-background py-1 pl-3 pr-1 text-sm">
    <span>{label}{sub && <span className="text-text-muted"> · {sub}</span>}</span>
    <button type="button" aria-label={`Remove ${label}`} onClick={onRemove} className="flex h-6 w-6 items-center justify-center rounded text-text-muted hover:bg-border hover:text-text"><Icon name="x" size={14} /></button>
  </span>
);

/** Writes or edits a custom message or a recommendation. Saving keeps it as a draft; the last button sends or submits it. */
export function CampaignEditor({ existing, seed }: { existing?: Campaign & { audienceNames?: { customers: { id: string; name: string; phone: string | null }[]; tractors: { id: string; name: string; customer: string; registration: string | null }[] } }; seed?: EditorSeed }) {
  const router = useRouter();
  const qc = useQueryClient();
  const canApprove = useCan('notifications.approve');
  const kind: CampaignKind = existing?.kind ?? seed?.kind ?? 'CUSTOM';
  const rec = kind === 'RECOMMENDATION';
  const a = existing?.audience ?? {};
  const tpl = existing ? null : (seed?.template ?? null);

  const [category, setCategory] = useState(existing?.category ?? tpl?.category ?? (rec ? 'MAINTENANCE' : 'ANNOUNCEMENT'));
  const [priority, setPriority] = useState<Priority>(existing?.priority ?? tpl?.priority ?? 'NORMAL');
  const [title, setTitle] = useState(existing?.title ?? tpl?.title ?? '');
  const [body, setBody] = useState(existing?.body ?? tpl?.body ?? '');
  const [action, setAction] = useState<Action>(existing?.action ?? tpl?.action ?? (rec ? 'BOOK_SERVICE' : 'NONE'));
  const [actionLabel, setActionLabel] = useState(existing?.actionLabel ?? '');
  const [requestKind, setRequestKind] = useState(existing?.actionData?.requestKind ?? tpl?.requestKind ?? 'SERVICING');
  const [basis, setBasis] = useState<Basis>(existing?.basis ?? tpl?.basis ?? 'MANUAL');
  const [promo, setPromo] = useState(existing?.isPromotional ?? false);
  const [task, setTask] = useState(existing?.maintenanceTask ?? tpl?.maintenanceTask ?? '');
  const [onlyDue, setOnlyDue] = useState(existing?.onlyWhenDue ?? tpl?.onlyWhenDue ?? false);
  const [confirming, setConfirming] = useState(false);
  const sending = useRef(false);
  const [part, setPart] = useState<{ id: string; name: string; partNumber: string | null; verified: boolean } | null>(existing?.sparePart ?? null);

  const initialMode: Mode = a.tractorIds?.length || seed?.tractor || seed?.tractors?.length ? 'tractors' : a.customerIds?.length || seed?.customer ? 'customers' : a.brandIds?.length || a.modelIds?.length || a.variantIds?.length || a.hpMin != null || a.hpMax != null || a.yearFrom != null || a.yearTo != null ? 'group' : a.allCustomers ? 'all' : rec ? 'group' : 'customers';
  const [mode, setMode] = useState<Mode>(initialMode);
  const [customers, setCustomers] = useState<Picked[]>(existing?.audienceNames?.customers.map((c) => ({ id: c.id, name: c.name, sub: c.phone })) ?? (seed?.customer ? [seed.customer] : []));
  const [tractors, setTractors] = useState<Picked[]>(existing?.audienceNames?.tractors.map((t) => ({ id: t.id, name: t.name, sub: t.customer })) ?? (seed?.tractors?.length ? seed.tractors : seed?.tractor ? [seed.tractor] : []));
  const [brandId, setBrandId] = useState(a.brandIds?.[0] ?? '');
  const [modelId, setModelId] = useState(a.modelIds?.[0] ?? '');
  const [variantId, setVariantId] = useState(a.variantIds?.[0] ?? '');
  const [hpMin, setHpMin] = useState(a.hpMin != null ? String(a.hpMin) : '');
  const [hpMax, setHpMax] = useState(a.hpMax != null ? String(a.hpMax) : '');
  const [yearFrom, setYearFrom] = useState(a.yearFrom != null ? String(a.yearFrom) : '');
  const [yearTo, setYearTo] = useState(a.yearTo != null ? String(a.yearTo) : '');

  const [when, setWhen] = useState<'now' | 'later'>(existing?.scheduledFor ? 'later' : 'now');
  const [at, setAt] = useState(toLocalInput(existing?.scheduledFor));
  const [repeat, setRepeat] = useState(Boolean(existing?.repeatEveryDays));
  const [every, setEvery] = useState(existing?.repeatEveryDays ? String(existing.repeatEveryDays) : '30');
  const [until, setUntil] = useState(existing?.repeatUntil ? existing.repeatUntil.slice(0, 10) : '');

  const [picture, setPicture] = useState<File | null>(null);
  const [picturePreview, setPicturePreview] = useState<string | null>(null);
  const [removePicture, setRemovePicture] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<null | 'save' | 'send'>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!picture) return setPicturePreview(null);
    const url = URL.createObjectURL(picture);
    setPicturePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);

  const tree = useQuery({ queryKey: ['msg-catalogue'], queryFn: () => api.get<CatalogueTree>('admin/messaging/catalogue'), staleTime: 300_000 });
  const brand = tree.data?.brands.find((b) => b.id === brandId);
  const model = brand?.models.find((m) => m.id === modelId);

  const audience: Audience = useMemo(() => {
    switch (mode) {
      case 'customers': return { customerIds: customers.map((c) => c.id) };
      case 'tractors': return { tractorIds: tractors.map((t) => t.id) };
      case 'all': return { allCustomers: true };
      case 'group': return {
        allCustomers: true,
        ...(brandId ? { brandIds: [brandId] } : {}),
        ...(modelId ? { modelIds: [modelId] } : {}),
        ...(variantId ? { variantIds: [variantId] } : {}),
        hpMin: num(hpMin), hpMax: num(hpMax), yearFrom: num(yearFrom), yearTo: num(yearTo),
      };
    }
  }, [mode, customers, tractors, brandId, modelId, variantId, hpMin, hpMax, yearFrom, yearTo]);

  const targeting = { kind, audience, sparePartId: rec ? (part?.id ?? null) : null, maintenanceTask: rec && task ? task : null, onlyWhenDue: rec && task ? onlyDue : false, isPromotional: promo };
  const debounced = useDebounced(JSON.stringify(targeting), 400);
  const preview = useQuery({
    queryKey: ['msg-audience', debounced],
    queryFn: () => api.post<AudiencePreview>('admin/messaging/audience/preview', JSON.parse(debounced)),
    enabled: mode === 'all' || mode === 'group' || (mode === 'customers' ? customers.length > 0 : tractors.length > 0),
    retry: false,
  });

  const sampleRow = preview.data?.sample.find((s) => s.outcome === 'SEND') ?? preview.data?.sample[0];
  const sample = {
    customer: sampleRow?.customerName ?? customers[0]?.name ?? 'Ramesh Kumar',
    tractor: sampleRow?.tractor?.name ?? tractors[0]?.name ?? 'Mahindra 575 DI XP Plus',
    hours: sampleRow?.tractor ? `${sampleRow.tractor.engineHours.toLocaleString('en-IN')} hours` : '1,240 hours',
    due: sampleRow?.due?.text ?? '1,250 hours',
  };

  function dto() {
    return {
      kind,
      category,
      priority,
      title: title.trim(),
      body: body.trim(),
      action,
      ...(action !== 'NONE' && actionLabel.trim() ? { actionLabel: actionLabel.trim() } : {}),
      ...(action === 'BOOK_SERVICE' ? { actionData: { requestKind } } : {}),
      basis: rec ? basis : 'MANUAL',
      isPromotional: promo,
      audience,
      ...(rec ? { sparePartId: part?.id ?? null, maintenanceTask: task || null, onlyWhenDue: Boolean(task) && onlyDue } : {}),
      scheduledFor: when === 'later' && at ? new Date(at).toISOString() : null,
      repeatEveryDays: repeat ? Number(every) : null,
      repeatUntil: repeat && until ? new Date(`${until}T23:59:59`).toISOString() : null,
    };
  }

  async function save(then: 'stay' | 'send') {
    if (sending.current) return;
    sending.current = true;
    setError(null);
    setBusy(then === 'send' ? 'send' : 'save');
    try {
      const saved = existing ? await api.patch<Campaign>(`admin/messaging/campaigns/${existing.id}`, dto()) : await api.post<Campaign>('admin/messaging/campaigns', dto());
      if (picture) await api.upload(`admin/messaging/campaigns/${saved.id}/image`, picture);
      else if (removePicture && existing?.imageUrl) await api.del(`admin/messaging/campaigns/${saved.id}/image`);
      if (then === 'send' && saved.status === 'DRAFT') await api.post(`admin/messaging/campaigns/${saved.id}/send`);
      await Promise.all(['msg-campaigns', 'msg-campaign', 'msg-overview'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      router.push(`/messaging/campaigns/${saved.id}`);
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'Could not save.');
      setBusy(null);
      sending.current = false;
      setConfirming(false);
    }
  }

  const ready = title.trim().length >= 3 && body.trim().length >= 3 && (mode === 'all' || mode === 'group' || (mode === 'customers' ? customers.length > 0 : tractors.length > 0));
  const sendLabel = rec ? (existing?.status === 'SCHEDULED' ? 'Save and send for re-approval' : 'Submit for approval') : when === 'later' ? (existing?.status === 'SCHEDULED' ? 'Save schedule' : 'Schedule') : 'Send now';
  const categories = rec ? RECOMMENDATION_CATEGORIES : ADMIN_CATEGORIES;
  const image = removePicture ? null : (picturePreview ?? (existing?.imageUrl ? `/api/bff${existing.imageUrl}` : null));

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        {(tpl || seed?.source) && (
          <div className="rounded-lg border border-primary/25 bg-primary-subtle/50 px-4 py-3 text-sm" data-testid="editor-origin">
            {seed?.source && <p><strong>{tractors.length.toLocaleString('en-IN')} tractor{tractors.length === 1 ? '' : 's'}</strong> chosen in {seed.source}. Everything else works as for any message: check who receives it, then confirm.</p>}
            {tpl && <p className={seed?.source ? 'mt-1' : ''}>Started from the standard template <strong>{tpl.name}</strong>. Edit anything before sending.</p>}
            {tpl?.todo && <p className="mt-1 font-semibold text-on-primary-subtle">To do: {tpl.todo}</p>}
          </div>
        )}
        {rec && (
          <Notice tone="info">
            A recommendation is advice about the customer's tractor. It reaches only tractors it suits (a part only the models it is listed for; a maintenance job only models that have a rule for it), it is labelled with where its advice comes from, and an admin with approval rights must approve it before it is sent.
          </Notice>
        )}

        <Section step={1} title="Who receives it" hint={rec ? 'One message per matching tractor.' : 'One message per customer.'}>
          <div role="radiogroup" aria-label="Audience" className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
            {([
              ['customers', 'Chosen customers', 'users'],
              ['tractors', 'Chosen tractors', 'tractor'],
              ['group', 'A group of tractors', 'list'],
              ['all', 'All customers', 'megaphone'],
            ] as const).map(([m, label, icon]) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`flex items-center gap-2 rounded-md border px-3 py-2.5 text-left text-sm font-medium ${mode === m ? 'border-primary bg-primary-subtle text-on-primary-subtle' : 'border-border hover:bg-background'}`}>
                <Icon name={icon} size={16} />{label}
              </button>
            ))}
          </div>

          {mode === 'customers' && <CustomerPicker picked={customers} onChange={setCustomers} />}
          {mode === 'tractors' && <TractorPicker picked={tractors} onChange={setTractors} />}
          {mode === 'group' && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Field label="Brand">{(id) => <Select id={id} value={brandId} onChange={(e) => { setBrandId(e.target.value); setModelId(''); setVariantId(''); }}><option value="">Any brand</option>{tree.data?.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</Field>
              <Field label="Model">{(id) => <Select id={id} value={modelId} disabled={!brand} onChange={(e) => { setModelId(e.target.value); setVariantId(''); }}><option value="">Any model</option>{brand?.models.map((m) => <option key={m.id} value={m.id}>{m.name}{m.horsepower ? ` (${m.horsepower} hp)` : ''}</option>)}</Select>}</Field>
              <Field label="Variant">{(id) => <Select id={id} value={variantId} disabled={!model} onChange={(e) => setVariantId(e.target.value)}><option value="">Any variant</option>{model?.variants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select>}</Field>
              <Field label="Horsepower from">{(id) => <Input id={id} inputMode="numeric" value={hpMin} onChange={(e) => setHpMin(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 40" />}</Field>
              <Field label="Horsepower to">{(id) => <Input id={id} inputMode="numeric" value={hpMax} onChange={(e) => setHpMax(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 50" />}</Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Year from">{(id) => <Input id={id} inputMode="numeric" value={yearFrom} onChange={(e) => setYearFrom(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="2015" />}</Field>
                <Field label="Year to">{(id) => <Input id={id} inputMode="numeric" value={yearTo} onChange={(e) => setYearTo(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="2022" />}</Field>
              </div>
            </div>
          )}
          {mode === 'all' && <p className="text-sm text-text-muted">Every active customer{rec ? ' tractor' : ''}. {promo ? 'Customers who switched promotions off are left out.' : ''}</p>}

          <AudienceSummary q={preview} rec={rec} />
        </Section>

        {rec && (
          <Section step={2} title="What it is based on" hint="Tie it to a part or a routine job so only suitable tractors receive it, and say honestly where the advice comes from.">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="Maintenance job (optional)" hint="Only tractors whose model has an interval for it.">{(id) => (
                <Select id={id} value={task} onChange={(e) => setTask(e.target.value)}>
                  <option value="">None</option>
                  {Object.entries(TASK_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              )}</Field>
              <label className={`mt-6 flex items-start gap-2 text-sm ${task ? '' : 'opacity-50'}`}>
                <input type="checkbox" className="mt-0.5" disabled={!task} checked={onlyDue} onChange={(e) => setOnlyDue(e.target.checked)} />
                <span>Only tractors on which it is due or overdue now <span className="block text-xs text-text-muted">Worked out from each tractor's hours and service history. A reminder already sent for the same due point is not sent again.</span></span>
              </label>
            </div>
            <div className="mt-4"><PartPicker part={part} onChange={setPart} /></div>
            <div className="mt-4">
              <Field label="Source of the advice" hint="Shown on the customer's card.">{(id) => (
                <Select id={id} value={basis} onChange={(e) => setBasis(e.target.value as Basis)}>
                  {(['MANUAL', 'SUPPLIED_DATA', 'VERIFIED_TECHNICAL'] as Basis[]).map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}
                </Select>
              )}</Field>
              {basis === 'VERIFIED_TECHNICAL' && <p className="mt-2 text-xs text-text-muted">Allowed only with a part or job that was checked against the manufacturer. A tractor whose own rule is not verified gets the "supplied data" label instead.</p>}
            </div>
          </Section>
        )}

        <Section step={rec ? 3 : 2} title="The message" hint={<>Write it as the customer should read it. <code className="rounded bg-background px-1">{'{customer}'}</code> <code className="rounded bg-background px-1">{'{tractor}'}</code> <code className="rounded bg-background px-1">{'{hours}'}</code> <code className="rounded bg-background px-1">{'{due}'}</code> are filled in for each person.</>}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="Category">{(id) => <Select id={id} value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</Select>}</Field>
            <Field label="Priority">{(id) => <Select id={id} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>{(['LOW', 'NORMAL', 'HIGH', 'URGENT'] as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</Select>}</Field>
          </div>
          <div className="mt-3 space-y-3">
            <Field label={`Title (${title.length}/90)`}>{(id) => <Input id={id} value={title} maxLength={90} onChange={(e) => setTitle(e.target.value)} placeholder={rec ? 'Time for an oil change on your {tractor}' : 'Free service camp this Sunday'} />}</Field>
            <Field label={`Message (${body.length}/600)`}>{(id) => <Textarea id={id} rows={5} value={body} maxLength={600} onChange={(e) => setBody(e.target.value)} placeholder="What the customer should know, and what to do next." />}</Field>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field label="Button">{(id) => <Select id={id} value={action} onChange={(e) => setAction(e.target.value as Action)}>{(Object.keys(ACTION_LABEL) as Action[]).map((k) => <option key={k} value={k}>{ACTION_LABEL[k]}</option>)}</Select>}</Field>
            <Field label="Button text (optional)">{(id) => <Input id={id} value={actionLabel} maxLength={24} disabled={action === 'NONE'} onChange={(e) => setActionLabel(e.target.value)} placeholder={action === 'NONE' ? '' : ACTION_LABEL[action]} />}</Field>
            {action === 'BOOK_SERVICE' && <Field label="Opens the booking for">{(id) => <Select id={id} value={requestKind} onChange={(e) => setRequestKind(e.target.value)}>{Object.entries(REQUEST_KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { setPicture(e.target.files?.[0] ?? null); setRemovePicture(false); }} />
            <Button type="button" variant="secondary" small onClick={() => fileInput.current?.click()}><Icon name="image" size={15} />{image ? 'Change picture' : 'Add a picture'}</Button>
            {image && <Button type="button" variant="ghost" small onClick={() => { setPicture(null); setRemovePicture(true); }}>Remove picture</Button>}
            <span className="text-xs text-text-muted">JPEG, PNG or WebP, up to 6 MB. Use only pictures you own or may use.</span>
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={promo} onChange={(e) => setPromo(e.target.checked)} />
            <span>This is promotional (an offer, a camp, marketing) <span className="block text-xs text-text-muted">Customers who switched promotions off will not receive it.</span></span>
          </label>
        </Section>

        <Section step={rec ? 4 : 3} title="When">
          <div role="radiogroup" aria-label="When" className="flex flex-wrap gap-2">
            {([['now', rec ? 'As soon as it is approved' : 'Now'], ['later', 'At a date and time']] as const).map(([w, label]) => (
              <button key={w} type="button" role="radio" aria-checked={when === w} onClick={() => setWhen(w)} className={`rounded-md border px-3 py-2 text-sm font-medium ${when === w ? 'border-primary bg-primary-subtle text-on-primary-subtle' : 'border-border hover:bg-background'}`}>{label}</button>
            ))}
          </div>
          {when === 'later' && <div className="mt-3 w-64"><Field label="Send at (India time)">{(id) => <Input id={id} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />}</Field></div>}
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
            Repeat it, for a recurring reminder
          </label>
          {repeat && (
            <div className="mt-3 grid grid-cols-2 gap-3 md:w-[28rem]">
              <Field label="Every (days)">{(id) => <Input id={id} inputMode="numeric" value={every} onChange={(e) => setEvery(e.target.value.replace(/\D/g, '').slice(0, 3))} />}</Field>
              <Field label="Until (optional)">{(id) => <Input id={id} type="date" value={until} onChange={(e) => setUntil(e.target.value)} />}</Field>
            </div>
          )}
          {repeat && rec && task && onlyDue && <p className="mt-2 text-xs text-text-muted">Each run re-checks which tractors are due, so a customer is reminded once per due point, not once per run.</p>}
        </Section>

        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => router.back()}>Back</Button>
          <Button type="button" variant="secondary" disabled={!ready || busy !== null} onClick={() => save('stay')}>{busy === 'save' ? 'Saving…' : existing && existing.status !== 'DRAFT' ? 'Save changes' : 'Save draft'}</Button>
          {(!existing || existing.status === 'DRAFT') && (
            <Button type="button" variant="brand" disabled={!ready || busy !== null || (when === 'later' && !at)} onClick={() => setConfirming(true)}><Icon name="send" size={15} />{busy === 'send' ? 'Working…' : sendLabel}</Button>
          )}
        </div>
        {rec && canApprove && (!existing || existing.status === 'DRAFT') && <p className="text-right text-xs text-text-muted">You can approve it yourself on the next page.</p>}
      </div>

      {confirming && (
        <ConfirmSend
          rec={rec}
          preview={preview.data}
          previewLoading={preview.isFetching}
          mode={mode}
          chosenTractors={mode === 'tractors' ? tractors.length : null}
          typeLabel={`${rec ? 'Recommendation' : 'Custom message'} · ${CATEGORY_LABEL[category] ?? category}${tpl ? ` · template “${tpl.name}”` : ''}`}
          priority={PRIORITY_LABEL[priority]}
          when={when === 'later' && at ? `${new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}${repeat ? `, then every ${every} days` : ''}` : rec ? 'As soon as it is approved' : 'Now'}
          title={title}
          busy={busy === 'send'}
          error={error}
          sendLabel={sendLabel}
          onCancel={() => { setConfirming(false); setError(null); }}
          onConfirm={() => save('send')}
        />
      )}

      <aside className="xl:sticky xl:top-6 xl:self-start">
        <p className="mb-3 text-center text-xs font-semibold uppercase tracking-wide text-text-muted">Preview in the customer app</p>
        <PhonePreview kind={kind} category={category} priority={priority} title={title} body={body} imageSrc={image} action={action} actionLabel={actionLabel} basis={rec ? (preview.data && basis === 'VERIFIED_TECHNICAL' && preview.data.verified === 0 && preview.data.send > 0 ? 'SUPPLIED_DATA' : basis) : 'MANUAL'} sample={sample} />
        <p className="mt-3 text-center text-xs text-text-muted">Example: {sample.customer.split(' ')[0]}, {sample.tractor}.</p>
      </aside>
    </div>
  );
}

/**
 * The last check before anything is sent: how many tractors were chosen, how many distinct people receive it (a custom
 * message reaches each customer once however many of their tractors were chosen; a recommendation is about each tractor),
 * who is left out and why, and a list of the first recipients. The counts come from the server, the same code that sends.
 */
function ConfirmSend(p: { rec: boolean; preview?: AudiencePreview; previewLoading: boolean; mode: Mode; chosenTractors: number | null; typeLabel: string; priority: string; when: string; title: string; busy: boolean; error: string | null; sendLabel: string; onCancel: () => void; onConfirm: () => void }) {
  const d = p.preview;
  const notSent = d ? d.total - d.send : 0;
  const rows: [string, ReactNode][] = d ? [
    ...(p.chosenTractors !== null ? ([['Selected tractors', p.chosenTractors.toLocaleString('en-IN')]] as [string, ReactNode][]) : d.tractors !== undefined ? ([['Tractors covered', d.tractors.toLocaleString('en-IN')]] as [string, ReactNode][]) : []),
    ['Unique customers', <strong key="c">{(d.customers ?? 0).toLocaleString('en-IN')}</strong>],
    [p.rec ? 'Recommendations to send (one per suitable tractor)' : 'Messages to send (one per customer)', <strong key="s">{d.send.toLocaleString('en-IN')}</strong>],
    ...(notSent > 0 ? ([['Left out', [d.incompatible && `${d.incompatible} not compatible`, d.notDue && `${d.notDue} not due`, d.optedOut && `${d.optedOut} switched these off`].filter(Boolean).join(', ')]] as [string, ReactNode][]) : []),
    ['Notification type', p.typeLabel],
    ['Priority', p.priority],
    ['When', p.when],
  ] : [];
  const dupNote = d && !p.rec && p.chosenTractors !== null && d.customers !== undefined && d.customers < p.chosenTractors
    ? `Some customers own more than one of the chosen tractors: each receives one message, not one per tractor. For them {tractor} reads "your tractor".`
    : d && p.rec && d.customers !== undefined && d.send > d.customers
      ? 'Some customers own more than one chosen tractor: each tractor gets its own recommendation, with its own hours and due point.'
      : null;
  return (
    <Modal title={p.rec ? 'Check and submit for approval' : 'Check and send'} onClose={p.onCancel} wide>
      {!d || p.previewLoading ? <Spinner label="Counting the recipients…" /> : d.tooMany ? (
        <Notice tone="danger">That reaches more than {d.max.toLocaleString('en-IN')}. Narrow it down.</Notice>
      ) : (
        <div className="space-y-4 text-sm" data-testid="confirm-send">
          <p className="font-semibold">“{p.title}”</p>
          <dl className="grid grid-cols-[minmax(0,15rem)_1fr] gap-x-4 gap-y-2 rounded-lg border border-border bg-background p-3">
            {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-text-muted">{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {dupNote && <Notice tone="info">{dupNote}</Notice>}
          {d.send === 0 && <Notice tone="warning">Nobody would receive it. Change who receives it, or what it is based on.</Notice>}
          {d.sample.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">Recipients{d.total > d.sample.length ? ` (first ${d.sample.length} of ${d.total.toLocaleString('en-IN')})` : ''}</p>
              <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border" data-testid="confirm-recipients">
                {d.sample.map((s) => (
                  <li key={`${s.customerId}-${s.tractor?.id ?? ''}`} className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <span>{s.customerName}{s.tractor && <span className="text-text-muted"> · {s.tractor.name}{s.tractor.registration ? ` · ${s.tractor.registration}` : ''}</span>}</span>
                    {s.outcome === 'SEND' ? <Badge tone="success">Receives</Badge> : <span className="text-xs text-text-muted">{s.note}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {p.rec && <p className="text-xs text-text-muted">A recommendation is checked by an admin with approval rights before it reaches anyone.</p>}
          {p.error && <Notice tone="danger">{p.error}</Notice>}
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={p.onCancel} disabled={p.busy}>Back to the message</Button>
        <Button variant="brand" loading={p.busy} disabled={!d || p.previewLoading || d.tooMany || d.send === 0} onClick={p.onConfirm} data-testid="confirm-send-button"><Icon name="send" size={15} />{p.sendLabel}</Button>
      </div>
    </Modal>
  );
}

function AudienceSummary({ q, rec }: { q: ReturnType<typeof useQuery<AudiencePreview>>; rec: boolean }) {
  if (q.fetchStatus === 'idle' && !q.data) return <p className="mt-4 text-sm text-text-muted">Choose who receives it to see how many it reaches.</p>;
  if (q.isPending) return <div className="mt-4"><Spinner label="Counting who it reaches…" /></div>;
  if (q.isError) return <div className="mt-4"><Notice tone="danger">{q.error.message}</Notice></div>;
  const d = q.data;
  if (d.tooMany) return <div className="mt-4"><Notice tone="danger">That reaches more than {d.max.toLocaleString('en-IN')} {rec ? 'tractors' : 'customers'}. Narrow it down.</Notice></div>;
  return (
    <div className="mt-4 rounded-md border border-border bg-background p-3" data-testid="audience-summary">
      <p className="text-sm">
        <strong className="text-lg tabular-nums text-primary">{d.send}</strong> {rec ? 'tractor' : 'customer'}{d.send === 1 ? '' : 's'} will receive it
        {d.total !== d.send && <span className="text-text-muted"> (of {d.total} matching)</span>}
      </p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {d.customers !== undefined && <Badge tone="info">{d.customers} unique customer{d.customers === 1 ? '' : 's'}</Badge>}
        {d.tractors !== undefined && d.tractors > 0 && <Badge tone="neutral">{d.tractors} tractor{d.tractors === 1 ? '' : 's'} covered</Badge>}
        {d.incompatible > 0 && <Badge tone="warning">{d.incompatible} not compatible</Badge>}
        {d.notDue > 0 && <Badge tone="neutral">{d.notDue} not due</Badge>}
        {d.optedOut > 0 && <Badge tone="neutral">{d.optedOut} switched these off</Badge>}
        {rec && d.verified > 0 && <Badge tone="success">{d.verified} on verified data</Badge>}
      </div>
      {d.sample.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-primary">Show who</summary>
          <ul className="mt-2 max-h-56 divide-y divide-border overflow-y-auto">
            {d.sample.map((s) => (
              <li key={`${s.customerId}-${s.tractor?.id ?? ''}`} className="flex items-center justify-between gap-3 py-1.5">
                <span>{s.customerName}{s.tractor && <span className="text-text-muted"> · {s.tractor.name}{s.due?.text ? ` · due ${s.due.text}` : ''}</span>}</span>
                {s.outcome === 'SEND' ? (rec ? <BasisBadge basis={s.basis} /> : <Badge tone="success">Receives</Badge>) : <span className="text-xs text-text-muted">{s.note}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function CustomerPicker({ picked, onChange }: { picked: Picked[]; onChange: (p: Picked[]) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const hits = useQuery({ queryKey: ['msg-customers', q], queryFn: () => api.get<{ items: CustomerHit[] }>(`admin/messaging/customers${qs({ q })}`), enabled: q.length >= 2 });
  return (
    <div className="space-y-3">
      {picked.length > 0 && <div className="flex flex-wrap gap-2">{picked.map((c) => <Chip key={c.id} label={c.name} sub={c.sub} onRemove={() => onChange(picked.filter((x) => x.id !== c.id))} />)}</div>}
      <Field label="Find a customer">{(id) => <Input id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="Name or phone number" />}</Field>
      {hits.data && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {hits.data.items.length === 0 && <li className="px-3 py-2 text-sm text-text-muted">No customer found.</li>}
          {hits.data.items.map((c) => {
            const on = picked.some((p) => p.id === c.id);
            return (
              <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span><strong>{c.name}</strong> <span className="text-text-muted">{c.phone} {c.place ? `· ${c.place}` : ''} · {c.tractors} tractor{c.tractors === 1 ? '' : 's'}</span></span>
                <Button type="button" small variant={on ? 'ghost' : 'secondary'} disabled={on} onClick={() => onChange([...picked, { id: c.id, name: c.name, sub: c.phone }])}>{on ? 'Added' : 'Add'}</Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const CHIPS_SHOWN = 24;

function TractorPicker({ picked, onChange }: { picked: Picked[]; onChange: (p: Picked[]) => void }) {
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const q = useDebounced(text);
  const hits = useQuery({ queryKey: ['msg-tractor-hits', q], queryFn: () => api.get<{ items: TractorRow[] }>(`admin/messaging/tractors${qs({ q })}`), enabled: q.length >= 2 });
  // A selection from usage analytics can be thousands: show the first few, the rest on request.
  const shown = all ? picked : picked.slice(0, CHIPS_SHOWN);
  return (
    <div className="space-y-3">
      {picked.length > 0 && (
        <div>
          <div className="flex flex-wrap gap-2" data-testid="picked-tractors">{shown.map((t) => <Chip key={t.id} label={t.name} sub={t.sub} onRemove={() => onChange(picked.filter((x) => x.id !== t.id))} />)}</div>
          {picked.length > CHIPS_SHOWN && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              {!all && <span className="text-text-muted">and {(picked.length - CHIPS_SHOWN).toLocaleString('en-IN')} more</span>}
              <Button type="button" small variant="ghost" onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</Button>
              <Button type="button" small variant="ghost" onClick={() => onChange([])}>Remove all</Button>
            </div>
          )}
        </div>
      )}
      <Field label="Find a tractor" hint="Or use the Tractors tab to filter by brand, model, horsepower and year, and see each one's full profile.">{(id) => <Input id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="Owner's name, phone or registration" />}</Field>
      {hits.data && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {hits.data.items.length === 0 && <li className="px-3 py-2 text-sm text-text-muted">No tractor found.</li>}
          {hits.data.items.map((t) => {
            const on = picked.some((p) => p.id === t.id);
            return (
              <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span><strong>{t.name}</strong> <span className="text-text-muted">{t.registration ?? ''} · {t.customer.name} · {t.engineHours.toLocaleString('en-IN')} h</span></span>
                <Button type="button" small variant={on ? 'ghost' : 'secondary'} disabled={on} onClick={() => onChange([...picked, { id: t.id, name: t.name, sub: t.customer.name }])}>{on ? 'Added' : 'Add'}</Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PartPicker({ part, onChange }: { part: { id: string; name: string; partNumber: string | null; verified: boolean } | null; onChange: (p: { id: string; name: string; partNumber: string | null; verified: boolean } | null) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const hits = useQuery({ queryKey: ['msg-parts', q], queryFn: () => api.get<{ items: PartHit[] }>(`admin/messaging/parts${qs({ q })}`), enabled: q.length >= 2 && !part });
  if (part) {
    return (
      <div className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-2 text-sm">
        <span><strong>{part.name}</strong> {part.partNumber && <span className="text-text-muted">{part.partNumber}</span>} <Badge tone={part.verified ? 'success' : 'warning'}>{part.verified ? 'Verified' : 'Not verified'}</Badge></span>
        <Button type="button" small variant="ghost" onClick={() => onChange(null)}>Remove</Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Field label="Recommend a part (optional)" hint="Only tractors of the models the part is listed for (exact matches) receive it.">{(id) => <Input id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="Part name or number" />}</Field>
      {hits.data && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {hits.data.items.length === 0 && <li className="px-3 py-2 text-sm text-text-muted">No part found.</li>}
          {hits.data.items.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span><strong>{p.name}</strong> <span className="text-text-muted">{[p.brand, p.partNumber].filter(Boolean).join(' ')} · listed for {p.exactFitments} model{p.exactFitments === 1 ? '' : 's'}</span> {p.verified && <Badge tone="success">Verified</Badge>}</span>
              <Button type="button" small variant="secondary" disabled={p.exactFitments === 0} onClick={() => onChange({ id: p.id, name: p.name, partNumber: p.partNumber, verified: p.verified })}>{p.exactFitments === 0 ? 'Fits no model' : 'Choose'}</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
