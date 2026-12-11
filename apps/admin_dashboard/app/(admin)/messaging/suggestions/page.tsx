'use client';

import { useState } from 'react';
import { ReasonDialog } from '@/components/dialogs';
import { useAction, useCan } from '@/components/hooks';
import { Icon } from '@/components/icons';
import { Pager, usePage } from '@/components/intelligence';
import { BasisBadge } from '@/components/messaging';
import { Badge, Button, Empty, ErrorBox, Notice, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import type { Suggestion } from '@/lib/messaging';

const TABS: { key: Suggestion['status']; label: string }[] = [
  { key: 'PENDING', label: 'Waiting' },
  { key: 'SENT', label: 'Sent' },
  { key: 'DISMISSED', label: 'Dismissed' },
  { key: 'OUTDATED', label: 'No longer due' },
];
const KEYS = ['msg-suggestions', 'msg-overview'];

export default function SuggestionsPage() {
  const canSend = useCan('notifications.send');
  const canApprove = useCan('notifications.approve');
  const [status, setStatus] = useState<Suggestion['status']>('PENDING');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dismissing, setDismissing] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const list = usePage<Suggestion>('msg-suggestions', 'admin/messaging/suggestions', { status });
  const scan = useAction(() => api.post<{ tractors: number; created: number; outdated: number; archived: number }>('admin/messaging/suggestions/scan'), KEYS);
  const approve = useAction((ids: string[]) => api.post<{ sent: number; alreadySent: number; outdated: number; optedOut: number }>('admin/messaging/suggestions/approve', { ids }), KEYS);
  const dismiss = useAction((v: { ids: string[]; reason: string }) => api.post('admin/messaging/suggestions/dismiss', v), KEYS);
  const byStatus = (list.data as unknown as { byStatus?: Record<string, number> } | undefined)?.byStatus ?? {};
  const rows = list.data?.items ?? [];
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = rows.length > 0 && rows.every((r) => picked.has(r.id));

  async function sendPicked() {
    setResult(null);
    const r = await approve.mutateAsync([...picked]);
    setPicked(new Set());
    const extra = [r.alreadySent ? `${r.alreadySent} had already been told` : '', r.outdated ? `${r.outdated} were no longer due` : '', r.optedOut ? `${r.optedOut} customers had switched reminders off` : ''].filter(Boolean).join(', ');
    setResult(`${r.sent} reminder${r.sent === 1 ? '' : 's'} sent.${extra ? ` ${extra}.` : ''}`);
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Status" className="flex flex-wrap gap-1 rounded-lg bg-background p-1">
          {TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={status === t.key} onClick={() => { setStatus(t.key); setPicked(new Set()); }} className={`rounded-md px-3 py-1.5 text-sm font-medium ${status === t.key ? 'bg-surface text-text shadow-sm' : 'text-text-muted hover:text-text'}`}>
              {t.label}{byStatus[t.key] ? <span className={`ml-1.5 rounded-full px-1.5 text-xs ${t.key === 'PENDING' ? 'bg-brand text-on-brand' : 'bg-border'}`}>{byStatus[t.key]}</span> : null}
            </button>
          ))}
        </div>
        {canSend && (
          <Button variant="secondary" disabled={scan.isPending} onClick={() => scan.mutate(undefined, { onSuccess: (r) => setResult(`Checked ${r.tractors} tractors with service history: ${r.created} new suggestion${r.created === 1 ? '' : 's'}, ${r.outdated} no longer due, ${r.archived} sent reminder${r.archived === 1 ? '' : 's'} withdrawn.`) })}>
            <Icon name="sparkles" size={15} />{scan.isPending ? 'Checking every tractor…' : 'Check all tractors now'}
          </Button>
        )}
      </div>
      <p className="mb-4 text-sm text-text-muted">
        Every few hours the system works out, for each customer tractor, which routine jobs have fallen due from its model's own intervals, its engine hours and its service history. Nothing is sent until you approve it. When the job is done, the suggestion and any reminder already sent are withdrawn automatically.
      </p>
      {result && <div className="mb-4"><Notice tone="success">{result}</Notice></div>}
      {(scan.error || approve.error) && <div className="mb-4"><Notice tone="danger">{(scan.error ?? approve.error)!.message}</Notice></div>}

      {status === 'PENDING' && canApprove && rows.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface px-4 py-2.5">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(rows.map((r) => r.id)))} />Select all on this page</label>
          <span className="flex-1 text-sm text-text-muted">{picked.size} selected</span>
          <Button small variant="secondary" disabled={picked.size === 0} onClick={() => setDismissing(true)}>Dismiss</Button>
          <Button small variant="brand" disabled={picked.size === 0 || approve.isPending} onClick={sendPicked}><Icon name="send" size={14} />{approve.isPending ? 'Sending…' : `Send ${picked.size || ''} reminder${picked.size === 1 ? '' : 's'}`}</Button>
        </div>
      )}

      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : rows.length === 0 ? (
        <Empty>{status === 'PENDING' ? 'Nothing is due right now. Tractors need engine hours and a service on record before anything can be worked out.' : 'Nothing here.'}</Empty>
      ) : (
        <ul className="space-y-3">
          {rows.map((s) => (
            <li key={s.id} className={`shadow-card flex gap-4 rounded-lg border bg-surface p-4 ${picked.has(s.id) ? 'border-primary' : 'border-border'}`}>
              {status === 'PENDING' && canApprove && <input type="checkbox" aria-label={`Select ${s.title}`} className="mt-1.5" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />}
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${s.dueStatus === 'OVERDUE' ? 'bg-brand text-on-brand' : 'bg-accent-subtle text-accent-text'}`}><Icon name={s.task === 'ENGINE_OIL_CHANGE' ? 'drop' : 'wrench'} size={20} /></span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={s.dueStatus === 'OVERDUE' ? 'brand' : 'warning'}>{s.dueStatus === 'OVERDUE' ? 'Overdue' : 'Due'}</Badge>
                  <BasisBadge basis={s.basis} />
                  {s.due && <span className="text-xs text-text-muted">due at {s.due}</span>}
                </div>
                <p className="mt-1 font-semibold">{s.title}</p>
                <p className="text-sm text-text-muted">{s.body}</p>
                <p className="mt-2 text-xs text-text-muted">
                  <strong className="text-text">{s.customer.name}</strong> {s.customer.phone} · {s.tractor.name}{s.tractor.registration ? ` (${s.tractor.registration})` : ''} · {s.tractor.engineHours.toLocaleString('en-IN')} hours on the meter · rule: {s.ruleSource}
                </p>
                {(s.outdatedReason || s.decidedBy) && <p className="mt-1 text-xs text-text-muted">{s.decidedBy ? `${s.status === 'SENT' ? 'Sent' : 'Decided'} by ${s.decidedBy} · ${dateTime(s.decidedAt)}` : ''}{s.outdatedReason ? ` · ${s.outdatedReason}` : ''}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.data && <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} onPage={list.setPage} />}
      {dismissing && (
        <ReasonDialog
          title={`Dismiss ${picked.size} suggestion${picked.size === 1 ? '' : 's'}`}
          intro="The customers will not be told. Say why (kept in the audit log)."
          confirmLabel="Dismiss"
          onClose={() => setDismissing(false)}
          pending={dismiss.isPending}
          error={dismiss.error?.message}
          onSubmit={(reason) => dismiss.mutate({ ids: [...picked], reason }, { onSuccess: () => { setDismissing(false); setPicked(new Set()); } })}
        />
      )}
    </>
  );
}
