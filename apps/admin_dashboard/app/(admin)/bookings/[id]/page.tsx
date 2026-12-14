'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog, ReasonDialog } from '@/components/dialogs';
import { useAction, useCan } from '@/components/hooks';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, DataTable, ErrorBox, KeyValues, Modal, Notice, PageHeader, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { bookingStatusLabel, bookingTone, dateTime, mapsUrl, rupees, statusTone, words } from '@/lib/format';

interface BookingPhoto { id: string; url: string; purpose: 'REQUEST' | 'BEFORE' | 'INSPECTION' | 'PROGRESS' | 'AFTER' | null; caption: string | null; by: 'CUSTOMER' | 'MECHANIC' | 'ADMIN'; at: string }
const PHOTO_GROUPS: [BookingPhoto['purpose'], string][] = [['REQUEST', 'Customer: photos of the problem'], ['BEFORE', 'Mechanic: before the work'], ['INSPECTION', 'Mechanic: inspection'], ['PROGRESS', 'Mechanic: during the work'], ['AFTER', 'Mechanic: after the work']];

interface Estimate {
  id: string; kind: 'CUSTOM' | 'ADDITIONAL_WORK'; status: string; revisionNo: number; notes: string | null; subtotal: string; taxTotal: string; grandTotal: string;
  sentAt: string | null; decidedAt: string | null; decisionNote: string | null; lines: Line[];
}
interface TrackerStage { key: string; label: string; state: 'done' | 'current' | 'upcoming' | 'skipped'; at: string | null }
interface Line { lineNo: number; itemType: string; description: string; quantity: string; unitPrice: string; taxAmount: string; lineTotal: string }
interface SpecGroup { title: string; rows: { label: string; value: string }[] }
interface TechnicalSheet {
  model: { brand: string; name: string; horsepower: number | null; imageUrl: string | null };
  variant: { name: string; driveType: string | null } | null;
  spec: { isVerified: boolean; source: string | null; sourceUrl: string | null; notes: string | null; groups: SpecGroup[] } | null;
  compatibleParts: { id: string; name: string; brand: string | null; partNumber: string | null; category: string | null; position: string | null; notes: string | null }[];
}
interface Detail {
  id: string; bookingNo: string; status: string; createdAt: string; scheduledStart: string; scheduledEnd: string; timeSlot: { label: string };
  serviceAddress: string; serviceLat: number | null; serviceLng: number | null; requestKind: string; requestLabel: string; type: string; customerNotes: string | null;
  tractor: { displayName: string; registrationNumber: string | null; horsepower: number | null; variantName: string | null; driveType: string | null; manufacturingYear: number | null; purchaseYear: number | null; ageYears: number | null; engineHours: string; photoUrl: string | null };
  technicalSheet: TechnicalSheet | null;
  services: { id: string; name: string }[];
  customer: { id: string; fullName: string; phone: string | null };
  mechanic: { id: string; fullName: string; phone: string | null; ratingAvg: string; ratingCount?: number; jobsCompleted: number } | null;
  quote: { status: string; subtotal: string; taxTotal: string; grandTotal: string; lines: Line[] } | null;
  parts: { id: string; name: string; quantity: string; unitPrice: string; lineTotal: string; source: string; status: string; flagReason: string | null }[];
  job: { enRouteAt: string | null; arrivedAt: string | null; startedAt: string | null; completedAt: string | null; workSummary: string | null; engineHoursAtService: string | null; customerAckMethod: string | null; mechanicConfirmedAt: string | null; mechanicConfirmNote: string | null; inspectionStartedAt: string | null; inspectionSummary: string | null; faultyComponents: { component: string; note: string | null }[]; inspectionChecklist?: ChecklistEntry[]; liveLocation?: { lat: number; lng: number; accuracyM: number | null; at: string } | null; progress: { id: string; note: string; at: string }[] } | null;
  estimates: Estimate[];
  photos: BookingPhoto[];
  tracker: { stages: TrackerStage[]; currentKey: string | null; cancelled: boolean };
  invoice: { id: string; invoiceNo: string; status: string; grandTotal: string; taxTotal: string; lines: Line[] } | null;
  payments: { id: string; method: string; status: string; amount: string; isSimulated: boolean; paidAt: string | null }[];
  timeline: { status: string; at: string; actorRole: string; reason: string | null }[];
  /** `manual`: an admin picks the mechanic and nothing is offered automatically, so "Search again" does not apply. */
  dispatchMode: 'manual' | 'automatic';
  cancellation: { by: string; reason: string | null; at: string } | null;
  /** The owner's rating of the job, once given (a hidden one is still shown here, marked). */
  review: Review | null;
  assignments: { id: string; mechanicName: string; status: string; offeredAt: string; respondedAt: string | null; rejectReason: string | null; assignedByAdmin: boolean }[];
}
interface ChecklistEntry { item: string; result: 'OK' | 'FIX' | 'REPLACE'; note: string | null }
interface Review { rating: number; tags: string[]; comment: string | null; status: 'VISIBLE' | 'HIDDEN'; at: string }
const CHECK_RESULT: Record<ChecklistEntry['result'], { label: string; tone: 'success' | 'warning' | 'brand' }> = { OK: { label: 'OK', tone: 'success' }, FIX: { label: 'Needs fixing', tone: 'warning' }, REPLACE: { label: 'Replace', tone: 'brand' } };
const REVIEW_TAG: Record<string, string> = { ON_TIME: 'On time', EXPLAINED_WORK: 'Explained the work', FAIR_PRICE: 'Fair price', CLEAN_WORK: 'Clean work', POLITE: 'Polite' };

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5 align-middle" role="img" aria-label={`Rated ${rating} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill={i <= rating ? '#F2A600' : 'none'} stroke={i <= rating ? '#F2A600' : 'currentColor'} strokeWidth="1.8" className={i <= rating ? '' : 'text-text-muted'}>
          <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" strokeLinejoin="round" />
        </svg>
      ))}
    </span>
  );
}

interface Assignable {
  id: string; fullName: string; phone: string | null; isAvailable: boolean; location: string | null; serviceAreas: { label: string; radiusKm: number }[];
  distanceKm: number | null; coversJobLocation: boolean | null; skills: string[]; activeJobs: number; jobsCompleted: number; ratingAvg: string; blocked: string | null; warnings: string[];
}

const CAN_CANCEL = ['REQUESTED', 'SEARCHING', 'UNASSIGNED', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'INSPECTING'];
const CAN_ASSIGN = ['REQUESTED', 'SEARCHING', 'UNASSIGNED', 'ASSIGNED', 'EN_ROUTE'];

function LinesTable({ lines }: { lines: Line[] }) {
  return (
    <DataTable rows={lines} rowKey={(l) => String(l.lineNo)} empty="No lines." columns={[
      { header: 'Item', cell: (l) => <>{l.description}<span className="block text-xs text-text-muted">{words(l.itemType)}</span></> },
      { header: 'Qty', align: 'right', cell: (l) => l.quantity },
      { header: 'Unit price', align: 'right', cell: (l) => rupees(l.unitPrice) },
      { header: 'Tax', align: 'right', cell: (l) => rupees(l.taxAmount) },
      { header: 'Total', align: 'right', cell: (l) => rupees(l.lineTotal) },
    ]} />
  );
}

/** The booking's 14 stages, the same list the customer and the mechanic see. Done stages fill in green, the current one pulses. */
function StageTracker({ tracker }: { tracker: Detail['tracker'] }) {
  return (
    <ol aria-label="Booking progress" className="text-sm">
      {tracker.stages.map((st, i) => {
        const last = i === tracker.stages.length - 1;
        const done = st.state === 'done';
        const current = st.state === 'current';
        const skipped = st.state === 'skipped';
        return (
          <li key={st.key} data-stage={st.key} data-state={st.state} className="flex gap-3" style={{ animationDelay: `${i * 45}ms` }}>
            <div className="flex w-6 flex-col items-center">
              <span
                aria-hidden
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 text-[11px] font-bold transition-colors duration-500 ${
                  done ? 'border-success bg-success text-white' : current ? 'border-accent bg-accent-subtle text-accent-text motion-safe:animate-pulse' : skipped ? 'border-transparent bg-border text-text-muted' : 'border-border-strong bg-surface'
                }`}
              >
                {done ? '✓' : current ? '●' : skipped ? '–' : ''}
              </span>
              {!last && <span aria-hidden className={`w-0.5 flex-1 transition-colors duration-700 ${done ? 'bg-success' : 'bg-border'}`} />}
            </div>
            <div className={`pb-3 ${skipped ? 'text-text-muted' : ''}`}>
              <p className={current ? 'font-bold' : done ? 'font-semibold' : 'font-medium text-text-muted'}>
                {st.label}
                <span className="sr-only">{done ? ' (done)' : current ? ' (now)' : skipped ? ' (not needed for this job)' : ' (coming up)'}</span>
              </p>
              {done && st.at && <p className="text-xs text-text-muted">{dateTime(st.at)}</p>}
              {skipped && <p className="text-xs text-text-muted">Not needed for this job</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const estimateTone = (status: string): 'success' | 'danger' | 'warning' | 'neutral' => (status === 'APPROVED' ? 'success' : status === 'REJECTED' ? 'danger' : status === 'SENT' ? 'warning' : 'neutral');
const estimateStatusText = (status: string): string => (status === 'SENT' ? 'Waiting for the customer' : status === 'SUPERSEDED' ? 'Replaced by a newer version' : status === 'EXPIRED' ? 'Expired (booking cancelled)' : words(status));

function AssignDialog({ id, current, onClose }: { id: string; current: string | null; onClose: () => void }) {
  const list = useQuery({ queryKey: ['assignable', id], queryFn: () => api.get<{ hasLocation: boolean; mechanics: Assignable[] }>(`admin/bookings/${id}/assignable-mechanics`) });
  const [mechanicId, setMechanicId] = useState('');
  const assign = useAction((mid: string) => api.post(`admin/bookings/${id}/assign`, { mechanicId: mid }), ['booking', 'bookings', 'overview', 'assignable']);
  const chosen = list.data?.mechanics.find((m) => m.id === mechanicId);
  return (
    <Modal title={current ? 'Change the mechanic' : 'Assign a mechanic'} onClose={onClose} wide>
      <div className="space-y-4">
        <p className="text-sm text-text-muted">The mechanic gets the job straight away and a notification with the customer, tractor and place. {current ? 'The mechanic who has it now is told it has moved.' : ''}</p>
        {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
          <>
            {!list.data.hasLocation && <Notice tone="warning">This request has no map location, so distances cannot be shown. Check the address with the customer.</Notice>}
            {list.data.mechanics.length === 0 ? <Notice tone="warning">No approved mechanics yet. Approve one under Mechanics first.</Notice> : (
              <div role="radiogroup" aria-label="Mechanic" className="max-h-96 space-y-2 overflow-y-auto pr-1">
                {list.data.mechanics.map((m) => (
                  <label key={m.id} className={`block rounded-md border p-3 text-sm ${m.blocked ? 'cursor-not-allowed border-border opacity-60' : 'cursor-pointer hover:border-primary'} ${mechanicId === m.id ? 'border-primary bg-primary-subtle' : 'border-border'}`}>
                    <div className="flex items-start gap-3">
                      <input type="radio" name="mechanic" className="mt-1" disabled={Boolean(m.blocked)} checked={mechanicId === m.id} onChange={() => setMechanicId(m.id)} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{m.fullName}</span>
                          <Badge tone={m.isAvailable ? 'success' : 'neutral'}>{m.isAvailable ? 'On duty' : 'Off duty'}</Badge>
                          {m.distanceKm !== null && <span className="text-text-muted">{m.distanceKm} km from the job{m.coversJobLocation === false ? ' (outside their area)' : ''}</span>}
                        </div>
                        <p className="text-xs text-text-muted">{[m.location, m.phone, `${m.activeJobs} active job${m.activeJobs === 1 ? '' : 's'}`, `${m.jobsCompleted} done`, Number(m.ratingAvg) > 0 ? `rated ${Number(m.ratingAvg).toFixed(1)}` : null].filter(Boolean).join(' · ')}</p>
                        {m.skills.length > 0 && <p className="text-xs text-text-muted">Skills: {m.skills.join(', ')}</p>}
                        {m.blocked && <p className="mt-1 text-xs font-medium text-danger">{m.blocked}</p>}
                        {m.warnings.map((w) => <p key={w} className="mt-1 flex items-start gap-1 text-xs font-medium text-warning"><Icon name="alert" size={13} className="mt-px shrink-0" />{w}</p>)}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            )}
          </>
        )}
        {chosen && chosen.warnings.length > 0 && <Notice tone="warning">{chosen.fullName} has {chosen.warnings.length === 1 ? 'a warning' : 'warnings'} shown above. You can still assign them if you know it is fine.</Notice>}
        {assign.isError && <Notice tone="danger">{assign.error.message}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Back</Button>
          <Button disabled={!mechanicId || assign.isPending} onClick={() => assign.mutate(mechanicId, { onSuccess: onClose })}>{assign.isPending ? 'Assigning…' : chosen ? `Assign ${chosen.fullName}` : 'Assign'}</Button>
        </div>
      </div>
    </Modal>
  );
}

/** The technical sheet a mechanic is working from: model, variant, specification, and the parts known to fit. */
function TractorCard({ b }: { b: Detail }) {
  const sheet = b.technicalSheet;
  const t = b.tractor;
  return (
    <Card title="Tractor">
      <div className="flex flex-col gap-4 sm:flex-row">
        {t.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <a href={`/api/bff${t.photoUrl}`} target="_blank" rel="noreferrer" className="shrink-0"><img src={`/api/bff${t.photoUrl}`} alt={`Photo of ${t.displayName} sent by the customer`} className="h-40 w-full rounded-md border border-border object-cover sm:w-56" /></a>
        ) : (
          <div className="flex h-40 w-full shrink-0 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border-strong bg-background px-4 text-center text-sm text-text-muted sm:w-56"><Icon name="tractor" size={26} className="text-border-strong" />The customer did not send a photo</div>
        )}
        <div className="min-w-0 flex-1">
          <KeyValues items={[
            ['Tractor', <>{t.displayName}{t.variantName && t.variantName !== 'Standard' ? <span className="text-text-muted"> · {t.variantName}</span> : null}{t.horsepower ? <span className="text-text-muted"> · {t.horsepower} hp</span> : null}</>],
            ['Drive', t.driveType],
            ['Registration', t.registrationNumber],
            ['Made', t.manufacturingYear ? String(t.manufacturingYear) : null],
            ['Bought', t.purchaseYear ? <>{t.purchaseYear}{t.ageYears !== null ? <span className="text-text-muted"> · {t.ageYears === 0 ? 'bought this year' : `${t.ageYears} year${t.ageYears === 1 ? '' : 's'} old`}</span> : null}</> : null],
            ['Engine hours', t.engineHours === '0' || t.engineHours === '0.0' ? null : t.engineHours],
          ]} />
        </div>
      </div>
      {sheet?.spec ? (
        <div className="mt-5 border-t border-border pt-4">
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm font-semibold">Specification <Badge tone={sheet.spec.isVerified ? 'success' : 'warning'}>{sheet.spec.isVerified ? 'Verified' : 'Not verified'}</Badge>{sheet.spec.isVerified && (sheet.spec.sourceUrl ? <a className="text-xs font-medium text-primary underline" href={sheet.spec.sourceUrl} target="_blank" rel="noopener noreferrer">Source page</a> : <span className="text-xs font-normal text-text-muted">(no source link recorded)</span>)}</p>
          {!sheet.spec.isVerified && <p className="mb-3 text-xs text-text-muted">These figures have not been checked against the maker&apos;s documents{sheet.spec.source ? ` (source: ${sheet.spec.source})` : ''}. Treat them as a guide.</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            {sheet.spec.groups.map((g) => (
              <div key={g.title}>
                <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{g.title}</p>
                <dl className="mt-1 text-sm">{g.rows.map((r) => <div key={r.label} className="flex justify-between gap-3 border-b border-border/60 py-1"><dt className="text-text-muted">{r.label}</dt><dd className="text-right font-medium">{r.value}</dd></div>)}</dl>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="mt-4 border-t border-border pt-4 text-sm text-text-muted">{sheet ? 'No specification has been entered for this tractor yet.' : 'This tractor was entered by hand, so there is no catalogue specification.'}{sheet && <> <Link href="/tractors" className="text-primary hover:underline">Open the tractor catalogue</Link></>}</p>
      )}
      {sheet && sheet.compatibleParts.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <p className="mb-2 text-sm font-semibold">Spare parts that fit</p>
          <ul className="space-y-1 text-sm">
            {sheet.compatibleParts.map((p) => <li key={p.id}><span className="font-medium">{p.name}</span><span className="text-text-muted">{[p.partNumber, p.brand, p.position, p.notes].filter(Boolean).map((x) => ` · ${x}`).join('')}</span></li>)}
          </ul>
        </div>
      )}
    </Card>
  );
}

export default function BookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const canManage = useCan('bookings.manage');
  const q = useQuery({ queryKey: ['booking', id], queryFn: () => api.get<Detail>(`admin/bookings/${id}`), refetchInterval: 15_000 });
  const [dialog, setDialog] = useState<null | 'assign' | 'cancel' | 'override' | 'redispatch'>(null);
  const close = () => setDialog(null);
  const inv = ['booking', 'bookings', 'overview'];
  const cancel = useAction((reason: string) => api.post(`admin/bookings/${id}/cancel`, { reason }), inv);
  const override = useAction((reason: string) => api.post(`admin/bookings/${id}/complete-override`, { reason }), [...inv, 'invoices']);
  const redispatch = useAction(() => api.post<{ offered: number }>(`admin/bookings/${id}/redispatch`), inv);
  const reviewStatus = useAction((status: 'VISIBLE' | 'HIDDEN') => api.post(`admin/bookings/${id}/review/status`, { status }), [...inv, 'mechanics', 'mechanic']);

  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const b = q.data;

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/bookings" className="text-primary hover:underline">← Bookings</Link></p>
      <PageHeader
        title={b.bookingNo}
        subtitle={<><Badge tone={bookingTone(b.status)}>{bookingStatusLabel(b.status)}</Badge> <span className="ml-2">{b.requestLabel} · placed {dateTime(b.createdAt)}</span></>}
        actions={canManage && (
          <>
            {CAN_ASSIGN.includes(b.status) && <Button onClick={() => setDialog('assign')}>{b.mechanic ? 'Change mechanic' : 'Assign mechanic'}</Button>}
            {b.dispatchMode === 'automatic' && ['SEARCHING', 'UNASSIGNED'].includes(b.status) && b.assignments.length > 0 && <Button variant="secondary" onClick={() => setDialog('redispatch')}>Search again</Button>}
            {b.status === 'COMPLETION_PENDING' && <Button variant="secondary" onClick={() => setDialog('override')}>Complete without customer code</Button>}
            {(CAN_CANCEL.includes(b.status) || (b.status === 'AWAITING_APPROVAL' && !b.job?.startedAt)) && <Button variant="danger" onClick={() => setDialog('cancel')}>Cancel booking</Button>}
          </>
        )}
      />
      {['SEARCHING', 'UNASSIGNED'].includes(b.status) && (() => {
        // The mechanic who last turned the job down, so the admin reads why before choosing someone else.
        const declined = [...b.assignments].reverse().find((a) => a.status === 'REJECTED');
        return declined ? <div className="mb-4"><Notice tone="warning"><strong>{declined.mechanicName} turned this job down</strong>{declined.rejectReason ? `: “${declined.rejectReason}”` : ''}. Choose another mechanic. The customer sees only that a mechanic is still being found, never this reason.</Notice></div> : null;
      })()}
      {b.status === 'REQUESTED' && <div className="mb-4"><Notice tone="info"><strong>New request.</strong> Check the customer, tractor and place below, then choose a mechanic.{canManage ? '' : ' You need the “manage bookings” permission to assign one.'}</Notice></div>}
      {['SEARCHING', 'UNASSIGNED'].includes(b.status) && <div className="mb-4"><Notice tone="warning">No mechanic has this job yet. Choose one to assign.</Notice></div>}
      {b.status === 'EN_ROUTE' && <div className="mb-4"><Notice tone="info">{b.job?.liveLocation ? <>{b.mechanic?.fullName ?? 'The mechanic'} is on the way. Position shared {dateTime(b.job.liveLocation.at)}{mapsUrl(b.job.liveLocation.lat, b.job.liveLocation.lng) && <> · <a className="font-semibold text-primary hover:underline" href={mapsUrl(b.job.liveLocation.lat, b.job.liveLocation.lng)!} target="_blank" rel="noreferrer">See where they are</a></>}. The customer sees the same point on a map.</> : <>{b.mechanic?.fullName ?? 'The mechanic'} is on the way. Their phone has not shared a position in the last 15 minutes (the app must be open).</>}</Notice></div>}
      {b.status === 'ASSIGNED' && b.job && !b.job.mechanicConfirmedAt && <div className="mb-4"><Notice tone="info">Waiting for {b.mechanic?.fullName ?? 'the mechanic'} to call the customer and confirm the visit.</Notice></div>}
      {b.cancellation && <div className="mb-4"><Notice tone="danger">Cancelled by {words(b.cancellation.by)} on {dateTime(b.cancellation.at)}{b.cancellation.reason ? `: “${b.cancellation.reason}”` : '.'}</Notice></div>}
      {b.estimates.some((e) => e.status === 'SENT') && <div className="mb-4"><Notice tone="warning">{b.mechanic?.fullName ?? 'The mechanic'} sent the customer an estimate of <strong>{rupees(b.estimates.find((e) => e.status === 'SENT')!.grandTotal)}</strong>. Work is paused until the customer approves or declines it.</Notice></div>}
      {b.parts.some((p) => p.status === 'PROPOSED') && <div className="mb-4"><Notice tone="warning">An extra part is waiting for the customer to approve.</Notice></div>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Job">
            <KeyValues items={[
              ['Request', <>{b.requestLabel}{b.services.length > 0 && <span className="text-text-muted"> · {b.services.map((s) => s.name).join(', ')}</span>}</>],
              ['What the customer wrote', b.customerNotes],
              ['When', <>{dateTime(b.scheduledStart)} <span className="text-text-muted">({b.timeSlot.label})</span></>],
              ['Where', <>{b.serviceAddress}{mapsUrl(b.serviceLat, b.serviceLng) && <> · <a className="text-primary hover:underline" href={mapsUrl(b.serviceLat, b.serviceLng)!} target="_blank" rel="noreferrer">Open in maps</a></>}</>],
              ['Customer', <><Link className="text-primary hover:underline" href={`/customers/${b.customer.id}`}>{b.customer.fullName}</Link>{b.customer.phone && <span className="text-text-muted"> · {b.customer.phone}</span>}</>],
              ['Mechanic', b.mechanic ? <><Link className="text-primary hover:underline" href={`/mechanics/${b.mechanic.id}`}>{b.mechanic.fullName}</Link>{b.mechanic.phone && <span className="text-text-muted"> · {b.mechanic.phone}</span>}{(b.mechanic.ratingCount ?? 0) > 0 && <span className="text-text-muted"> · rated {Number(b.mechanic.ratingAvg).toFixed(1)} from {b.mechanic.ratingCount}</span>}</> : 'Not assigned'],
            ]} />
            {b.job && (
              <div className="mt-5 border-t border-border pt-4">
                <KeyValues items={[
                  ['Confirmed with customer', b.job.mechanicConfirmedAt ? <>{dateTime(b.job.mechanicConfirmedAt)}{b.job.mechanicConfirmNote && <span className="text-text-muted"> · “{b.job.mechanicConfirmNote}”</span>}</> : 'Not yet'],
                  ['On the way', dateTime(b.job.enRouteAt)], ['Arrived', dateTime(b.job.arrivedAt)], ['Inspection started', dateTime(b.job.inspectionStartedAt)], ['Work started', dateTime(b.job.startedAt)], ['Finished', dateTime(b.job.completedAt)],
                  ['Work summary', b.job.workSummary], ['Engine hours', b.job.engineHoursAtService], ['Customer sign-off', b.job.customerAckMethod ? words(b.job.customerAckMethod) : null],
                ]} />
              </div>
            )}
          </Card>

          <TractorCard b={b} />

          {!b.quote && b.type === 'CUSTOM' && <Notice tone="info">No price was set at booking. The mechanic inspects the tractor and sends the customer an estimate; once the customer approves it, it becomes the price that is invoiced.</Notice>}

          {b.quote && <Card title={<>Agreed price <Badge tone={statusTone(b.quote.status)}>{words(b.quote.status)}</Badge></>}><LinesTable lines={b.quote.lines} /><p className="mt-3 text-right text-sm">Total <strong className="tabular-nums">{rupees(b.quote.grandTotal)}</strong></p></Card>}

          {b.review && (
            <Card
              title={<>Customer's rating {b.review.status === 'HIDDEN' && <Badge tone="neutral">Hidden</Badge>}</>}
              action={canManage && (
                <Button variant="secondary" small loading={reviewStatus.isPending} onClick={() => reviewStatus.mutate(b.review!.status === 'HIDDEN' ? 'VISIBLE' : 'HIDDEN')}>
                  {b.review.status === 'HIDDEN' ? 'Show again' : 'Hide rating'}
                </Button>
              )}
            >
              <p className="flex items-center gap-2 text-sm"><Stars rating={b.review.rating} /> <strong>{b.review.rating} of 5</strong> <span className="text-text-muted">· {dateTime(b.review.at)}</span></p>
              {b.review.tags.length > 0 && <p className="mt-2 flex flex-wrap gap-2">{b.review.tags.map((t) => <Badge key={t} tone="info">{REVIEW_TAG[t] ?? words(t)}</Badge>)}</p>}
              {b.review.comment && <p className="mt-2 text-sm">“{b.review.comment}”</p>}
              <p className="mt-2 text-xs text-text-muted">{b.review.status === 'HIDDEN' ? 'Hidden ratings do not count in the mechanic\'s average and the mechanic cannot see them.' : 'Counts in the mechanic\'s average. Hide it only if it is abusive or about the wrong job.'}</p>
              {reviewStatus.error && <p className="mt-2 text-sm text-danger">{reviewStatus.error.message}</p>}
            </Card>
          )}

          {b.job && (b.job.inspectionStartedAt || b.job.inspectionSummary || b.job.faultyComponents.length > 0 || (b.job.inspectionChecklist?.length ?? 0) > 0) && (
            <Card title="Inspection">
              {b.job.inspectionSummary || b.job.faultyComponents.length > 0 || (b.job.inspectionChecklist?.length ?? 0) > 0 ? (
                <div className="space-y-3 text-sm">
                  {b.job.inspectionSummary && <p>{b.job.inspectionSummary}</p>}
                  {b.job.faultyComponents.length > 0 && (
                    <ul className="list-disc space-y-1 pl-5">
                      {b.job.faultyComponents.map((c, i) => <li key={i}><span className="font-medium">{c.component}</span>{c.note && <span className="text-text-muted"> · {c.note}</span>}</li>)}
                    </ul>
                  )}
                  {(b.job.inspectionChecklist?.length ?? 0) > 0 && (
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Checklist · {b.job.inspectionChecklist!.length} checked, {b.job.inspectionChecklist!.filter((c) => c.result !== 'OK').length} need work</p>
                      <ul className="divide-y divide-border rounded border border-border">
                        {[...b.job.inspectionChecklist!].sort((x, y) => Number(x.result === 'OK') - Number(y.result === 'OK')).map((c, i) => (
                          <li key={i} className="flex items-center justify-between gap-3 px-3 py-2">
                            <span>{c.item}{c.note && <span className="block text-xs text-text-muted">{c.note}</span>}</span>
                            <Badge tone={CHECK_RESULT[c.result].tone}>{CHECK_RESULT[c.result].label}</Badge>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : <p className="text-sm text-text-muted">The mechanic started inspecting {dateTime(b.job.inspectionStartedAt)} and has not written anything down yet.</p>}
            </Card>
          )}

          {b.estimates.map((e) => (
            <Card key={e.id} title={<>{e.kind === 'ADDITIONAL_WORK' ? 'Extra work estimate' : 'Estimate'}{e.revisionNo > 1 ? ` (version ${e.revisionNo})` : ''} <Badge tone={estimateTone(e.status)}>{estimateStatusText(e.status)}</Badge></>}>
              <LinesTable lines={e.lines} />
              <p className="mt-3 text-right text-sm">{e.kind === 'ADDITIONAL_WORK' ? 'Extra if approved' : 'Total if approved'} <strong className="tabular-nums">{rupees(e.grandTotal)}</strong></p>
              {e.notes && <p className="mt-2 text-sm">Note from the mechanic: {e.notes}</p>}
              <p className="mt-2 text-xs text-text-muted">Sent {dateTime(e.sentAt)}{e.decidedAt ? ` · answered ${dateTime(e.decidedAt)}` : ''}{e.decisionNote ? ` · customer said: “${e.decisionNote}”` : ''}</p>
            </Card>
          ))}

          {b.photos.length > 0 && (
            <Card title={<>Photos <span className="text-sm font-normal text-text-muted">({b.photos.length})</span></>}>
              <div className="space-y-4">
                {PHOTO_GROUPS.filter(([purpose]) => b.photos.some((p) => p.purpose === purpose)).map(([purpose, label]) => (
                  <div key={purpose}>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
                    <ul className="flex flex-wrap gap-3">
                      {b.photos.filter((p) => p.purpose === purpose).map((p) => (
                        <li key={p.id} className="w-28">
                          <a href={`/api/bff${p.url}`} target="_blank" rel="noreferrer" aria-label={`Open picture: ${label}${p.caption ? `, ${p.caption}` : ''}`}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/api/bff${p.url}`} alt={p.caption ?? label} loading="lazy" className="h-28 w-28 rounded border border-border object-cover" />
                          </a>
                          {p.caption && <span className="mt-1 block text-xs text-text-muted">{p.caption}</span>}
                          <span className="block text-xs text-text-muted">{dateTime(p.at)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {b.job && b.job.progress.length > 0 && (
            <Card title="Updates from the mechanic">
              <ul className="space-y-2 text-sm">
                {[...b.job.progress].reverse().map((p) => <li key={p.id}>{p.note}<span className="block text-xs text-text-muted">{dateTime(p.at)}</span></li>)}
              </ul>
            </Card>
          )}

          {b.parts.length > 0 && (
            <Card title="Extra parts">
              <DataTable rows={b.parts} rowKey={(p) => p.id} empty="" columns={[
                { header: 'Part', cell: (p) => <>{p.name}{p.flagReason && <span className="block text-xs text-warning">{p.flagReason}</span>}</> },
                { header: 'Status', cell: (p) => <Badge tone={statusTone(p.status) === 'neutral' && p.status === 'PROPOSED' ? 'warning' : statusTone(p.status)}>{words(p.status)}</Badge> },
                { header: 'Qty', align: 'right', cell: (p) => p.quantity },
                { header: 'Total', align: 'right', cell: (p) => rupees(p.lineTotal) },
              ]} />
            </Card>
          )}

          {b.invoice && (
            <Card title={<>Invoice {b.invoice.invoiceNo} <Badge tone={statusTone(b.invoice.status)}>{words(b.invoice.status)}</Badge></>} action={<Link href={`/invoices/${b.invoice.id}`} className="text-sm font-semibold text-primary hover:underline">Open invoice</Link>}>
              <LinesTable lines={b.invoice.lines} />
              <p className="mt-3 text-right text-sm">Grand total <strong className="tabular-nums">{rupees(b.invoice.grandTotal)}</strong></p>
            </Card>
          )}

          {b.payments.length > 0 && (
            <Card title="Payments">
              <DataTable rows={b.payments} rowKey={(p) => p.id} empty="" columns={[
                { header: 'Method', cell: (p) => <>{words(p.method)}{p.isSimulated && <span className="ml-2"><Badge tone="warning">Simulated</Badge></span>}</> },
                { header: 'Status', cell: (p) => <Badge tone={statusTone(p.status)}>{words(p.status)}</Badge> },
                { header: 'Paid', cell: (p) => dateTime(p.paidAt) },
                { header: 'Amount', align: 'right', cell: (p) => rupees(p.amount) },
              ]} />
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card title={b.tracker.cancelled ? 'Progress (cancelled)' : 'Progress'}>
            <StageTracker tracker={b.tracker} />
          </Card>
          <Card title="Status history">
            <ol className="space-y-3 border-l-2 border-border pl-4">
              {b.timeline.map((t, i) => (
                <li key={i} className="relative text-sm">
                  <span className="absolute -left-[22px] top-1.5 h-2.5 w-2.5 rounded-full bg-primary" />
                  <p className="font-semibold">{words(t.status)}</p>
                  <p className="text-xs text-text-muted">{dateTime(t.at)} · {words(t.actorRole)}</p>
                  {t.reason && <p className="text-xs text-text-muted">{t.reason}</p>}
                </li>
              ))}
            </ol>
          </Card>
          <Card title="Who has had this job">
            {b.assignments.length === 0 ? <p className="text-sm text-text-muted">Nobody has been assigned yet.</p> : (
              <ul className="space-y-3 text-sm">
                {b.assignments.map((a) => (
                  <li key={a.id}>
                    <div className="flex items-center justify-between gap-2"><span className="font-medium">{a.mechanicName}</span><Badge tone={a.status === 'ACCEPTED' ? 'success' : a.status === 'OFFERED' ? 'info' : 'neutral'}>{words(a.status)}</Badge></div>
                    <p className="text-xs text-text-muted">Offered {dateTime(a.offeredAt)}{a.assignedByAdmin ? ' · chosen by an admin' : ''}{a.rejectReason ? ` · “${a.rejectReason}”` : ''}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {dialog === 'assign' && <AssignDialog id={id} current={b.mechanic?.fullName ?? null} onClose={close} />}
      {dialog === 'cancel' && <ReasonDialog title="Cancel this booking" intro="The customer and any mechanic are told. This cannot be undone." confirmLabel="Cancel booking" danger onClose={close} pending={cancel.isPending} error={cancel.error?.message} onSubmit={(r) => cancel.mutate(r, { onSuccess: close })} />}
      {dialog === 'override' && <ReasonDialog title="Complete without the customer's code" intro="Use this only when the customer cannot give the code (lost phone, no signal) and you have confirmed the work by other means. The invoice is created and the override is audited." confirmLabel="Complete job" onClose={close} minLength={5} pending={override.isPending} error={override.error?.message} onSubmit={(r) => override.mutate(r, { onSuccess: close })} />}
      {dialog === 'redispatch' && (
        <ConfirmDialog title="Offer to nearby mechanics again" confirmLabel="Search again" onClose={close} pending={redispatch.isPending} error={redispatch.error?.message} onConfirm={() => redispatch.mutate(undefined, { onSuccess: close })}>
          New offers go out to the nearest free mechanics, including ones who did not answer last time.
        </ConfirmDialog>
      )}
    </>
  );
}
