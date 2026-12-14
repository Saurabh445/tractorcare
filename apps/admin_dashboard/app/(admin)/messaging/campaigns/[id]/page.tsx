'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { CampaignEditor } from '@/components/campaign-editor';
import { ConfirmDialog, ReasonDialog } from '@/components/dialogs';
import { useAction, useCan } from '@/components/hooks';
import { Icon } from '@/components/icons';
import { Pager, usePage } from '@/components/intelligence';
import { BasisBadge, Kpi, PhonePreview, StatusBadge } from '@/components/messaging';
import { Badge, Button, Card, DataTable, ErrorBox, KeyValues, Notice, PageSkeleton, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { TASK_LABELS } from '@/lib/intelligence';
import { ACTION_LABEL, audienceText, CATEGORY_LABEL, pct, PRIORITY_LABEL, REQUEST_KIND_LABEL, type Campaign, type Delivery } from '@/lib/messaging';

type Detail = Campaign & { audienceNames: { customers: { id: string; name: string; phone: string | null }[]; tractors: { id: string; name: string; customer: string; registration: string | null }[] } };
const KEYS = ['msg-campaign', 'msg-campaigns', 'msg-overview', 'msg-deliveries'];

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  const canSend = useCan('notifications.send');
  const canApprove = useCan('notifications.approve');
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<null | 'send' | 'approve' | 'reject' | 'cancel'>(null);
  const q = useQuery({ queryKey: ['msg-campaign', id], queryFn: () => api.get<Detail>(`admin/messaging/campaigns/${id}`), refetchInterval: 20_000 });
  const send = useAction(() => api.post(`admin/messaging/campaigns/${id}/send`), KEYS);
  const approve = useAction(() => api.post(`admin/messaging/campaigns/${id}/approve`), KEYS);
  const reject = useAction((reason: string) => api.post(`admin/messaging/campaigns/${id}/reject`, { reason }), KEYS);
  const cancel = useAction((reason: string) => api.post(`admin/messaging/campaigns/${id}/cancel`, { reason }), KEYS);

  if (q.isPending) return <PageSkeleton label="Opening the message…" />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const c = q.data;
  const rec = c.kind === 'RECOMMENDATION';
  const editable = canSend && ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED'].includes(c.status);
  const names = { customers: c.audienceNames.customers.map((x) => x.name), tractors: c.audienceNames.tractors.map((x) => `${x.name} (${x.customer})`) };

  if (editing) {
    return (
      <>
        <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">Edit “{c.title}”</h2><Button variant="secondary" small onClick={() => setEditing(false)}>Stop editing</Button></div>
        {rec && c.status === 'SCHEDULED' && <div className="mb-4"><Notice tone="warning">This recommendation is approved. Saving a change sends it back for approval.</Notice></div>}
        <CampaignEditor existing={c} />
      </>
    );
  }

  const s = c.stats;
  return (
    <div className="space-y-6">
      <Link href="/messaging/campaigns" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">← All messages</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={c.status} />
            <Badge tone="neutral">{rec ? 'Recommendation' : 'Custom message'}</Badge>
            <Badge tone="info">{CATEGORY_LABEL[c.category] ?? c.category}</Badge>
            {c.priority !== 'NORMAL' && <Badge tone={c.priority === 'URGENT' ? 'danger' : 'brand'}>{PRIORITY_LABEL[c.priority]} priority</Badge>}
            {rec && <BasisBadge basis={c.basis} />}
            {c.isPromotional && <Badge tone="warning">Promotional</Badge>}
          </div>
          <h2 className="mt-2 text-xl font-semibold">{c.title}</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {editable && <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>}
          {canSend && c.status === 'DRAFT' && <Button variant="brand" onClick={() => setDialog('send')}><Icon name="send" size={15} />{rec ? 'Submit for approval' : c.scheduledFor ? 'Schedule' : 'Send now'}</Button>}
          {canApprove && c.status === 'PENDING_APPROVAL' && <><Button variant="secondary" onClick={() => setDialog('reject')}>Return to draft</Button><Button variant="brand" onClick={() => setDialog('approve')}><Icon name="check" size={15} />Approve{c.scheduledFor ? ' and schedule' : ' and send'}</Button></>}
          {canSend && ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED'].includes(c.status) && <Button variant="danger" onClick={() => setDialog('cancel')}>Cancel{c.status === 'SCHEDULED' && c.runCount > 0 ? ' future runs' : ''}</Button>}
        </div>
      </div>

      {c.status === 'PENDING_APPROVAL' && !canApprove && <Notice tone="info">Waiting for an admin who can approve recommendations.</Notice>}
      {c.lastRunSummary?.tooMany && <Notice tone="danger">The last run was stopped: the audience was larger than the safety limit. Narrow it down.</Notice>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          {c.runCount > 0 && (
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              <Kpi label="Sent" value={s.sent} icon="send" tone="primary" />
              <Kpi label="Delivered" value={pct(s.delivered, s.sent)} hint={`${s.delivered} of ${s.sent}${s.failed ? ` · ${s.failed} failed` : ' · 0 failed'}`} icon="check" tone="primary" />
              <Kpi label="Read" value={pct(s.read, s.sent)} hint={`${s.read} of ${s.sent}`} icon="bell" tone="accent" />
              <Kpi label="Pressed the button" value={pct(s.clicked, s.sent)} hint={`${s.clicked} of ${s.sent}`} icon="arrowRight" tone="brand" />
              <Kpi label="Booked after" value={s.booked} hint="Within 14 days of pressing Book service" icon="calendar" tone="brand" />
            </div>
          )}
          <Card title="Details">
            <KeyValues
              items={[
                ['Who receives it', <span key="a">{audienceText(c.audience)}{names.customers.length > 0 && <span className="block text-text-muted">{names.customers.join(', ')}</span>}{names.tractors.length > 0 && <span className="block text-text-muted">{names.tractors.join(', ')}</span>}</span>],
                ['Button', c.action === 'NONE' ? 'None' : `${c.actionLabel ?? ACTION_LABEL[c.action]}${c.action === 'BOOK_SERVICE' && c.actionData?.requestKind ? ` (opens ${REQUEST_KIND_LABEL[c.actionData.requestKind] ?? c.actionData.requestKind})` : ''}`],
                ...(rec ? ([
                  ['Maintenance job', c.maintenanceTask ? `${TASK_LABELS[c.maintenanceTask] ?? c.maintenanceTask}${c.onlyWhenDue ? ', only when due' : ''}` : 'None'],
                  ['Part', c.sparePart ? `${c.sparePart.name}${c.sparePart.partNumber ? ` (${c.sparePart.partNumber})` : ''} · ${c.sparePart.verified ? 'verified' : 'not verified'}` : 'None'],
                ] as [string, string][]) : []),
                ['When', c.status === 'SCHEDULED' ? `Next run ${dateTime(c.nextRunAt)}` : c.scheduledFor ? dateTime(c.scheduledFor) : 'As soon as it is sent'],
                ['Repeats', c.repeatEveryDays ? `Every ${c.repeatEveryDays} days${c.repeatUntil ? ` until ${dateTime(c.repeatUntil)}` : ''} · ${c.runCount} run${c.runCount === 1 ? '' : 's'} so far` : 'No'],
                ['Written by', `${c.createdBy} · ${dateTime(c.createdAt)}`],
                ...(c.approvedBy ? ([['Approved by', `${c.approvedBy} · ${dateTime(c.approvedAt)}`]] as [string, string][]) : []),
                ...(c.cancelledBy ? ([['Cancelled', `${c.cancelledBy} · ${dateTime(c.cancelledAt)} · “${c.cancelReason}”`]] as [string, string][]) : []),
              ]}
            />
          </Card>
          {c.lastRunSummary && (
            <Card title={`Last run · ${dateTime(c.lastRunSummary.at)}`}>
              <div className="flex flex-wrap gap-2 text-sm">
                <Badge tone="success">{c.lastRunSummary.sent} sent</Badge>
                <Badge tone="neutral">{c.lastRunSummary.targeted} matched</Badge>
                {c.lastRunSummary.duplicates > 0 && <Badge tone="info">{c.lastRunSummary.duplicates} already had it (not sent twice)</Badge>}
                {c.lastRunSummary.incompatible > 0 && <Badge tone="warning">{c.lastRunSummary.incompatible} not compatible</Badge>}
                {c.lastRunSummary.notDue > 0 && <Badge tone="neutral">{c.lastRunSummary.notDue} not due</Badge>}
                {c.lastRunSummary.optedOut > 0 && <Badge tone="neutral">{c.lastRunSummary.optedOut} switched these off</Badge>}
              </div>
            </Card>
          )}
          {c.runCount > 0 && <Deliveries id={id} />}
        </div>
        <aside className="xl:sticky xl:top-6 xl:self-start">
          <p className="mb-3 text-center text-xs font-semibold uppercase tracking-wide text-text-muted">As the customer sees it</p>
          <PhonePreview kind={c.kind} category={c.category} priority={c.priority} title={c.title} body={c.body} imageSrc={c.imageUrl ? `/api/bff${c.imageUrl}` : null} action={c.action} actionLabel={c.actionLabel} basis={c.basis} sample={{ customer: c.audienceNames.customers[0]?.name ?? 'Ramesh Kumar', tractor: c.audienceNames.tractors[0]?.name ?? 'Mahindra 575 DI XP Plus', hours: '1,240 hours', due: '1,250 hours' }} />
          <p className="mt-3 text-center text-xs text-text-muted">Example figures. Each customer's own name, tractor and hours are filled in.</p>
        </aside>
      </div>

      {dialog === 'send' && (
        <ConfirmDialog title={rec ? 'Submit for approval?' : c.scheduledFor ? 'Schedule this message?' : 'Send this message now?'} confirmLabel={rec ? 'Submit' : c.scheduledFor ? 'Schedule' : 'Send now'} onClose={() => setDialog(null)} pending={send.isPending} error={send.error?.message} onConfirm={() => send.mutate(undefined, { onSuccess: () => setDialog(null) })}>
          {rec ? 'An admin who can approve recommendations will check it before it reaches customers.' : `It goes to ${audienceText(c.audience)}${c.scheduledFor ? ` on ${dateTime(c.scheduledFor)}` : ' straight away'}. It cannot be taken back once delivered.`}
        </ConfirmDialog>
      )}
      {dialog === 'approve' && (
        <ConfirmDialog title="Approve this recommendation?" confirmLabel={c.scheduledFor ? 'Approve and schedule' : 'Approve and send'} onClose={() => setDialog(null)} pending={approve.isPending} error={approve.error?.message} onConfirm={() => approve.mutate(undefined, { onSuccess: () => setDialog(null) })}>
          It goes to {audienceText(c.audience)}{c.scheduledFor ? ` on ${dateTime(c.scheduledFor)}` : ' now'}, labelled “{c.basis === 'VERIFIED_TECHNICAL' ? 'Verified technical' : c.basis === 'SUPPLIED_DATA' ? 'From supplied data' : 'Written by our team'}”. Tractors it does not suit are left out automatically.
        </ConfirmDialog>
      )}
      {dialog === 'reject' && <ReasonDialog title="Return to draft" intro="Tell the writer what to change." confirmLabel="Return to draft" onClose={() => setDialog(null)} pending={reject.isPending} error={reject.error?.message} onSubmit={(r) => reject.mutate(r, { onSuccess: () => setDialog(null) })} />}
      {dialog === 'cancel' && <ReasonDialog title="Cancel this message" intro={c.status === 'SCHEDULED' && c.runCount > 0 ? 'Messages already delivered stay with the customers; no further runs are sent.' : 'Nobody will receive it.'} confirmLabel="Cancel it" danger onClose={() => setDialog(null)} pending={cancel.isPending} error={cancel.error?.message} onSubmit={(r) => cancel.mutate(r, { onSuccess: () => setDialog(null) })} />}
    </div>
  );
}

function Deliveries({ id }: { id: string }) {
  const [clickedOnly, setClickedOnly] = useState(false);
  const list = usePage<Delivery>('msg-deliveries', `admin/messaging/campaigns/${id}/deliveries`, { clickedOnly: clickedOnly || undefined });
  const when = (iso: string | null) => (iso ? <span className="text-xs">{dateTime(iso)}</span> : <span className="text-text-muted">—</span>);
  return (
    <Card title="Who received it" action={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={clickedOnly} onChange={(e) => setClickedOnly(e.target.checked)} />Only those who pressed the button</label>}>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} /> : (
        <>
          <DataTable
            rows={list.data.items}
            rowKey={(d) => d.id}
            empty="Nobody yet."
            columns={[
              { header: 'Customer', cell: (d) => <div><p className="font-medium">{d.customer}</p><p className="text-xs text-text-muted">{d.phone}{d.tractor ? ` · ${d.tractor}` : ''}</p></div> },
              { header: 'Delivered', cell: (d) => <div>{when(d.deliveredAt)}{d.deliveredVia && <p className="text-xs text-text-muted">{d.deliveredVia === 'push' ? 'by push' : 'in the app'}</p>}</div> },
              { header: 'Read', cell: (d) => when(d.readAt) },
              { header: 'Pressed', cell: (d) => (d.clickedAt ? <div>{when(d.clickedAt)}<p className="text-xs text-text-muted">{ACTION_LABEL[d.clickAction as keyof typeof ACTION_LABEL] ?? d.clickAction}</p></div> : when(null)) },
              { header: '', cell: (d) => <div className="space-y-1">{d.basis && d.basis !== 'MANUAL' && <BasisBadge basis={d.basis} />}{d.archivedAt && <Badge tone="neutral">No longer needed</Badge>}</div> },
            ]}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} onPage={list.setPage} />
        </>
      )}
    </Card>
  );
}
