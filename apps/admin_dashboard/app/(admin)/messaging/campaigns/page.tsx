'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useCan } from '@/components/hooks';
import { Icon } from '@/components/icons';
import { Pager, Toolbar, useDebounced, usePage } from '@/components/intelligence';
import { BasisBadge, CategoryIcon, StatusBadge } from '@/components/messaging';
import { Badge, Button, DataTable, ErrorBox, Field, Input, Spinner } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { CATEGORY_LABEL, pct, priorityTone, PRIORITY_LABEL, STATUS_LABEL, type CampaignRow, type CampaignStatus } from '@/lib/messaging';

const FILTERS: (CampaignStatus | '')[] = ['', 'DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'SENT', 'CANCELLED'];

function Campaigns() {
  const router = useRouter();
  const params = useSearchParams();
  const canSend = useCan('notifications.send');
  const [status, setStatus] = useState<CampaignStatus | ''>((params.get('status') as CampaignStatus | null) ?? '');
  const [kind, setKind] = useState('');
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const list = usePage<CampaignRow>('msg-campaigns', 'admin/messaging/campaigns', { status: status || undefined, kind: kind || undefined, q: q || undefined });
  const byStatus = (list.data as unknown as { byStatus?: Partial<Record<CampaignStatus, number>> } | undefined)?.byStatus ?? {};

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Status" className="flex flex-wrap gap-1 rounded-lg bg-background p-1">
          {FILTERS.map((s) => (
            <button key={s || 'all'} role="tab" aria-selected={status === s} onClick={() => setStatus(s)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${status === s ? 'bg-surface text-text shadow-sm' : 'text-text-muted hover:text-text'}`}>
              {s ? STATUS_LABEL[s] : 'All'}
              {s && byStatus[s] ? <span className={`ml-1.5 rounded-full px-1.5 text-xs ${s === 'PENDING_APPROVAL' ? 'bg-brand text-on-brand' : 'bg-border'}`}>{byStatus[s]}</span> : null}
            </button>
          ))}
        </div>
        {canSend && (
          <div className="flex gap-2">
            <Link href="/messaging/campaigns/new?kind=CUSTOM"><Button variant="brand"><Icon name="megaphone" size={16} />Write a message</Button></Link>
            <Link href="/messaging/campaigns/new?kind=RECOMMENDATION"><Button><Icon name="sparkles" size={16} />New recommendation</Button></Link>
          </div>
        )}
      </div>
      <Toolbar>
        <div className="w-72"><Field label="Search">{(id) => <Input id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="Title or text" />}</Field></div>
        <div className="w-56">
          <Field label="Kind">{(id) => (
            <select id={id} value={kind} onChange={(e) => setKind(e.target.value)} className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm">
              <option value="">Both</option>
              <option value="CUSTOM">Custom messages</option>
              <option value="RECOMMENDATION">Recommendations</option>
            </select>
          )}</Field>
        </div>
      </Toolbar>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable
            rows={list.data.items}
            rowKey={(c) => c.id}
            onRowClick={(c) => router.push(`/messaging/campaigns/${c.id}`)}
            empty={status ? `Nothing ${STATUS_LABEL[status].toLowerCase()}.` : 'No messages yet. Write one, or start a recommendation for a group of tractors.'}
            columns={[
              {
                header: 'Message',
                cell: (c) => (
                  <div className="flex items-start gap-3">
                    <CategoryIcon category={c.category} size={34} />
                    <div className="min-w-0">
                      <p className="font-semibold text-text">{c.title}</p>
                      <p className="mt-0.5 flex flex-wrap gap-1.5 text-xs text-text-muted">
                        <span>{c.kind === 'CUSTOM' ? 'Custom message' : 'Recommendation'} · {CATEGORY_LABEL[c.category] ?? c.category}</span>
                        {c.priority !== 'NORMAL' && <Badge tone={priorityTone(c.priority)}>{PRIORITY_LABEL[c.priority]}</Badge>}
                        {c.kind === 'RECOMMENDATION' && <BasisBadge basis={c.basis} />}
                      </p>
                    </div>
                  </div>
                ),
              },
              { header: 'Status', cell: (c) => <div className="space-y-1"><StatusBadge status={c.status} />{c.repeatEveryDays && c.status === 'SCHEDULED' && <p className="text-xs text-text-muted">Every {c.repeatEveryDays} days</p>}</div> },
              { header: 'When', cell: (c) => <span className="text-sm">{c.status === 'SCHEDULED' ? `Next ${dateTime(c.nextRunAt)}` : c.lastSentAt ? `Sent ${dateTime(c.lastSentAt)}` : c.scheduledFor ? `For ${dateTime(c.scheduledFor)}` : '—'}</span> },
              { header: 'Sent', align: 'right', cell: (c) => c.stats.sent || '—' },
              { header: 'Read', align: 'right', cell: (c) => (c.stats.sent ? pct(c.stats.read, c.stats.sent) : '—') },
              { header: 'Acted on', align: 'right', cell: (c) => (c.stats.sent ? `${pct(c.stats.clicked, c.stats.sent)}${c.stats.booked ? ` · ${c.stats.booked} booked` : ''}` : '—') },
              { header: 'By', cell: (c) => <span className="text-xs text-text-muted">{c.createdBy}</span> },
            ]}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} onPage={list.setPage} />
        </>
      )}
    </>
  );
}

export default function CampaignsPage() {
  return <Suspense fallback={<Spinner />}><Campaigns /></Suspense>;
}
