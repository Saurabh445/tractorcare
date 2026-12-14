'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { use, useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { Badge, Button, Card, DataTable, ErrorBox, Input, KeyValues, Modal, Notice, PageHeader, PageSkeleton, Textarea } from '@/components/ui';
import { ChartOrTable, ReadingTimeline, SimpleTable } from '@/components/usage-charts';
import { api } from '@/lib/api';
import { dateOnly, dateTime, words } from '@/lib/format';
import { hoursText, num, ORIGIN_LABEL, SOURCE_LABEL, type ReadingRow, type UsageTractorProfile } from '@/lib/usage';

type Act = { kind: 'correct' | 'void' | 'verify'; reading: ReadingRow } | null;

export default function UsageTractorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const canManage = useCan('usage.manage');
  const [act, setAct] = useState<Act>(null);
  const q = useQuery({ queryKey: ['usage-tractor', id], queryFn: () => api.get<UsageTractorProfile>(`admin/usage-analytics/tractors/${id}`) });

  if (q.isError) return <><Back /><ErrorBox error={q.error} retry={() => q.refetch()} /></>;
  if (!q.data) return <><Back /><PageSkeleton label="Loading tractor…" /></>;
  const d = q.data;
  const t = d.tractor;
  const counted = d.readings.filter((r) => r.status === 'ACTIVE');
  const reminders = d.maintenance.reminders;

  return (
    <>
      <Back />
      <PageHeader
        title={`${t.brand} ${t.model}${t.variant ? ` · ${t.variant}` : ''}`}
        subtitle={<>Owner <Link className="font-semibold underline" href={`/customers/${t.customer.id}`}>{t.customer.name}</Link>{t.customer.phone ? ` · ${t.customer.phone}` : ''}{t.customer.status !== 'ACTIVE' ? ' · suspended' : ''} · figures worked out {dateTime(d.generatedAt)}</>}
      />

      <div className="grid gap-5 xl:grid-cols-3">
        <Card title="Tractor" className="xl:col-span-1">
          <KeyValues items={[
            ['Tractor ID', <span key="id" className="font-mono text-xs break-all">{t.id}</span>],
            ['Registration no.', t.registrationNumber],
            ['Horsepower', t.hp !== null ? `${t.hp} HP` : null],
            ['Drive', t.driveType],
            ['Year made', t.manufacturingYear],
            ['Year bought', t.purchaseYear],
            ['Added on', dateOnly(t.registeredAt)],
            ['Place', [t.village, t.district, t.state].filter(Boolean).join(', ') || t.locationLabel || null],
          ]} />
        </Card>
        <Card title="Engine hours" className="xl:col-span-2">
          <div className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Figure label="Current reading" value={hoursText(t.hours)} hint={t.hours === null ? 'never given' : t.hoursAt ? `on ${dateOnly(t.hoursAt)}` : 'date not known'} />
            <Figure label="First reading" value={hoursText(t.initialHours)} hint={t.initialHoursAt ? `on ${dateOnly(t.initialHoursAt)}` : undefined} />
            <Figure label="Readings counted" value={num(counted.length)} hint={`${d.readings.length - counted.length} corrected or withdrawn`} />
            <Figure label="Status" value={<span className="flex flex-wrap gap-1">{t.stale ? <Badge tone="warning">Out of date</Badge> : t.hours !== null ? <Badge tone="success">Current</Badge> : <Badge>No hours</Badge>}{t.flagged && <Badge tone="brand">To review</Badge>}{t.verified && <Badge tone="success">Verified</Badge>}</span>} />
          </div>
          {t.hours !== null && !t.hoursAt && <div className="mb-3"><Notice tone="info">This figure was saved before reading dates were kept, so its date is not known and it has no entry below.</Notice></div>}
          <ChartOrTable label="engine-hour readings" isEmpty={d.readings.length === 0} empty="No dated hour-meter readings yet."
            chart={<>
              <ReadingTimeline readings={d.readings} />
              <p className="mt-2 text-xs text-text-muted">Filled dot: verified · open dot: unverified · dashed grey ring: corrected or withdrawn (not counted). The line joins the counted readings.</p>
            </>}
            table={<SimpleTable head={['Date', 'Hours', 'Status']} align={['l', 'r', 'l']} rows={d.readings.map((r) => [dateTime(r.at), num(r.hours), `${words(r.status)} · ${words(r.verification)}`])} />} />
        </Card>
      </div>

      <div className="mt-5">
        <Card title="Reading history">
          <DataTable
            rows={[...d.readings].reverse()}
            rowKey={(r) => r.id}
            empty="No readings recorded."
            columns={[
              { header: 'Meter showed', cell: (r) => <><p className={r.status === 'ACTIVE' ? 'font-semibold' : 'text-text-muted line-through'}>{hoursText(r.hours)}</p><p className="text-xs text-text-muted">{dateTime(r.at)}</p></> },
              { header: 'Difference', align: 'right', cell: (r) => r.deltaHours === null ? <span className="text-text-muted">first</span> : <><span>{r.deltaHours >= 0 ? '+' : ''}{num(r.deltaHours)} h</span><p className="text-xs text-text-muted">from {num(r.previousHours)}</p></> },
              { header: 'Given by', cell: (r) => <><p>{SOURCE_LABEL[r.source]}{r.recordedBy ? ` · ${r.recordedBy}` : ''}</p><p className="text-xs text-text-muted">{ORIGIN_LABEL[r.origin]}{r.bookingNo ? ` · ${r.bookingNo}` : ''}</p></> },
              { header: 'Status', cell: (r) => (
                <div className="space-y-1">
                  <span className="flex flex-wrap gap-1">
                    {r.status === 'ACTIVE' ? <Badge tone="info">Counted</Badge> : r.status === 'CORRECTED' ? <Badge>Corrected</Badge> : <Badge tone="danger">Withdrawn</Badge>}
                    {r.verification === 'VERIFIED' ? <Badge tone="success">Verified</Badge> : <Badge>Unverified</Badge>}
                    {r.flagReason && !r.reviewed && <Badge tone="brand">To review</Badge>}
                  </span>
                  {r.flagReason && <p className="text-xs text-text-muted">{r.flagReason}</p>}
                  {r.correctionReason && <p className="text-xs text-text-muted">Correction: {r.correctionReason}</p>}
                  {r.reviewNote && <p className="text-xs text-text-muted">Review: {r.reviewNote}{r.reviewedBy ? ` (${r.reviewedBy})` : ''}</p>}
                  {r.photoUrl && (
                    <a href={`/api/bff${r.photoUrl}`} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-2 text-xs font-semibold text-primary hover:underline" aria-label={`Open the meter photo for the reading of ${hoursText(r.hours)}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/bff${r.photoUrl}`} alt="" loading="lazy" className="h-10 w-10 rounded border border-border object-cover" />
                      Meter photo
                    </a>
                  )}
                </div>
              ) },
              { header: 'Saved', cell: (r) => <span className="text-xs text-text-muted">{dateTime(r.recordedAt)}</span> },
              ...(canManage ? [{ header: '', cell: (r: ReadingRow) => r.status !== 'ACTIVE' ? null : (
                <div className="flex flex-wrap gap-1">
                  {r.verification !== 'VERIFIED' && <Button small variant="secondary" onClick={() => setAct({ kind: 'verify', reading: r })}>Verify</Button>}
                  <Button small variant="secondary" onClick={() => setAct({ kind: 'correct', reading: r })}>Correct</Button>
                  {r.id !== counted[0]?.id || counted.length > 1 ? <Button small variant="ghost" onClick={() => setAct({ kind: 'void', reading: r })}>Withdraw</Button> : null}
                </div>
              ) }] : []),
            ]}
          />
          <p className="mt-3 text-xs text-text-muted">Nothing is overwritten: a correction adds a new reading and keeps the wrong one, crossed out. Differences are worked out again along the history after any change.</p>
        </Card>
      </div>

      {d.intervals.length > 0 && (
        <div className="mt-5">
          <Card title={<span className="flex items-center gap-2">Use between readings <Badge tone="warning">Calculated</Badge></span>}>
            <SimpleTable head={['From', 'To', 'Days', 'Difference', 'Hours a day']} align={['l', 'l', 'r', 'r', 'r']}
              rows={d.intervals.map((i) => [dateOnly(i.from), dateOnly(i.to), num(i.days), `${num(i.difference)} h`, i.hoursPerDay === null ? '—' : `${num(i.hoursPerDay)} (estimate)`])} />
            <p className="mt-2 text-xs text-text-muted">Hours a day assumes even use over each gap and is only shown for gaps of a day or more.</p>
          </Card>
        </div>
      )}

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Card title="Maintenance (upcoming and due)">
          {!d.matched && <div className="mb-3"><Notice tone="info">This tractor's model is not linked to the oil, coolant and filter lists, so intervals may be missing.</Notice></div>}
          {reminders.length === 0 ? <p className="py-6 text-center text-sm text-text-muted">No maintenance interval applies yet.</p> : (
            <SimpleTable head={['Job', 'Status', 'Due at', 'Left', 'Last done']} align={['l', 'l', 'r', 'r', 'l']}
              rows={reminders.map((r) => [
                <span key="l">{r.label}{r.verified === false && <span className="block text-xs text-warning">unverified interval</span>}</span>,
                <Badge key="s" tone={r.status === 'OVERDUE' ? 'danger' : r.status === 'DUE' ? 'warning' : 'neutral'}>{words(r.status)}</Badge>,
                r.dueAtHours !== null ? hoursText(r.dueAtHours) : r.dueOn ?? '—',
                r.hoursRemaining === null ? '—' : `${num(r.hoursRemaining)} h`,
                r.lastServiceHours !== null ? `${hoursText(r.lastServiceHours)}${r.lastServiceOn ? `, ${r.lastServiceOn}` : ''}` : r.lastServiceOn ?? 'no record',
              ])} />
          )}
          {d.notices.map((n) => <p key={n} className="mt-2 text-xs text-text-muted">{n}</p>)}
        </Card>
        <Card title="Service history">
          {d.services.length === 0 ? <p className="py-6 text-center text-sm text-text-muted">No service records.</p> : (
            <SimpleTable head={['Date', 'Work', 'Hours']} align={['l', 'l', 'r']}
              rows={d.services.map((s) => [s.performedOn.slice(0, 10), <span key="w">{s.task ? words(s.task) : s.description}{s.partNumber ? <span className="block text-xs text-text-muted">Part {s.partNumber}</span> : null}</span>, num(s.engineHours)])} />
          )}
        </Card>
        <Card title="Bookings">
          {d.bookings.length === 0 ? <p className="py-6 text-center text-sm text-text-muted">No bookings for this tractor.</p> : (
            <SimpleTable head={['Booking', 'Kind', 'Status', 'Hours at job']} align={['l', 'l', 'l', 'r']}
              rows={d.bookings.map((b) => [<Link key="b" href={`/bookings/${b.id}`} className="font-semibold hover:underline">{b.bookingNo}</Link>, words(b.requestKind), words(b.status), num(b.hoursAtService)])} />
          )}
        </Card>
        <Card title="Spare parts">
          {d.parts.length === 0 ? <p className="py-6 text-center text-sm text-text-muted">No parts on this tractor's jobs.</p> : (
            <SimpleTable head={['Part', 'Qty', 'Status', 'Booking', 'Hours']} align={['l', 'r', 'l', 'l', 'r']}
              rows={d.parts.map((p) => [<span key="p">{p.name}{p.partNumber ? <span className="block text-xs text-text-muted">{p.partNumber}</span> : null}</span>, num(p.quantity), words(p.status), p.bookingNo, num(p.hoursAtService)])} />
          )}
        </Card>
      </div>

      {act && <ReadingDialog act={act} onClose={() => setAct(null)} />}
    </>
  );
}

const Back = () => <Link href="/usage" className="mb-3 inline-block text-sm font-semibold text-primary hover:underline">← Usage analytics</Link>;

function Figure({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
      {hint && <p className="text-xs text-text-muted">{hint}</p>}
    </div>
  );
}

function ReadingDialog({ act, onClose }: { act: NonNullable<Act>; onClose: () => void }) {
  const r = act.reading;
  const [hours, setHours] = useState(String(r.hours));
  const [text, setText] = useState('');
  const keys = ['usage-tractor', 'usage-overview', 'usage-tractors', 'usage-trends', 'usage-service'];
  const run = useAction(() => {
    const path = `admin/usage-analytics/readings/${r.id}/${act.kind}`;
    if (act.kind === 'correct') return api.post(path, { hours: Number(hours), reason: text });
    if (act.kind === 'void') return api.post(path, { reason: text });
    return api.post(path, text ? { note: text } : {});
  }, keys);
  const title = act.kind === 'correct' ? 'Correct a reading' : act.kind === 'void' ? 'Withdraw a reading' : 'Verify a reading';
  const needText = act.kind !== 'verify';
  const valid = (!needText || text.trim().length >= 3) && (act.kind !== 'correct' || (/^\d+(\.\d)?$/.test(hours) && Number(hours) !== r.hours));
  return (
    <Modal title={title} onClose={onClose}>
      <p className="mb-4 text-sm">{hoursText(r.hours)} on {dateTime(r.at)}, given by {SOURCE_LABEL[r.source]?.toLowerCase()}{r.recordedBy ? ` (${r.recordedBy})` : ''}.</p>
      {act.kind === 'correct' && (
        <label className="mb-3 block"><span className="mb-1 block text-xs font-semibold text-text-muted">The right figure (hours)</span>
          <Input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value.trim())} autoFocus />
        </label>
      )}
      <label className="mb-3 block"><span className="mb-1 block text-xs font-semibold text-text-muted">{act.kind === 'correct' ? 'What was wrong and how it was checked' : act.kind === 'void' ? 'Why it should not count' : 'How it was checked (optional)'}</span>
        <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={300} />
      </label>
      {act.kind === 'correct' && <p className="mb-3 text-xs text-text-muted">The wrong figure stays in the history, crossed out. The right one must fit between the readings before and after it.</p>}
      {act.kind === 'void' && <p className="mb-3 text-xs text-text-muted">The reading stays in the history, marked withdrawn, and stops counting.</p>}
      {run.error && <div className="mb-3"><ErrorBox error={run.error} /></div>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant={act.kind === 'void' ? 'danger' : 'primary'} disabled={!valid} loading={run.isPending} onClick={() => run.mutate(undefined, { onSuccess: onClose })}>
          {act.kind === 'correct' ? 'Save correction' : act.kind === 'void' ? 'Withdraw' : 'Mark verified'}
        </Button>
      </div>
    </Modal>
  );
}
