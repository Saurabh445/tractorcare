'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useCan } from '@/components/hooks';
import { Icon } from '@/components/icons';
import { Bar, CategoryIcon, Kpi } from '@/components/messaging';
import { Button, Card, ErrorBox, Notice, PageSkeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { CATEGORY_LABEL, pct, STATUS_LABEL, type CampaignStatus, type Overview } from '@/lib/messaging';

export default function MessagingOverview() {
  const canSend = useCan('notifications.send');
  const canApprove = useCan('notifications.approve');
  const q = useQuery({ queryKey: ['msg-overview'], queryFn: () => api.get<Overview>('admin/messaging/overview') });
  if (q.isPending) return <PageSkeleton label="Loading the overview…" />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const o = q.data;
  const t = o.last30Days;
  const maxCat = Math.max(1, ...t.byCategory.map((c) => c.sent));
  const statuses: CampaignStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'SENT', 'CANCELLED'];
  return (
    <div className="space-y-6">
      {canSend && (
        <div className="flex flex-wrap gap-2">
          <Link href="/messaging/campaigns/new?kind=CUSTOM"><Button variant="brand"><Icon name="megaphone" size={16} />Write a message</Button></Link>
          <Link href="/messaging/campaigns/new?kind=RECOMMENDATION"><Button><Icon name="sparkles" size={16} />New recommendation</Button></Link>
          <Link href="/messaging/tractors"><Button variant="secondary"><Icon name="tractor" size={16} />Find tractors</Button></Link>
        </div>
      )}

      {o.pendingSuggestions > 0 && (
        <Link href="/messaging/suggestions" className="card-lift flex items-center gap-4 rounded-lg border border-brand/30 bg-brand-subtle p-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand text-on-brand"><Icon name="wrench" size={20} /></span>
          <span className="flex-1">
            <span className="block font-semibold text-on-brand-subtle">{o.pendingSuggestions} maintenance reminder{o.pendingSuggestions === 1 ? '' : 's'} waiting for {canApprove ? 'your' : 'an'} approval</span>
            <span className="block text-sm text-on-brand-subtle/80">Jobs that have fallen due on customers' tractors, worked out from each tractor's own service history and rules.</span>
          </span>
          <Icon name="arrowRight" size={18} />
        </Link>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="Sent to customers" value={t.sent.toLocaleString('en-IN')} hint="Last 30 days, all kinds" icon="send" tone="primary" />
        <Kpi label="Delivered" value={pct(t.delivered, t.sent)} hint={`${t.delivered.toLocaleString('en-IN')} reached a phone`} icon="check" tone="primary" />
        <Kpi label="Read" value={pct(t.read, t.sent)} hint={`${t.read.toLocaleString('en-IN')} opened`} icon="bell" tone="accent" />
        <Kpi label="Acted on" value={pct(t.clicked, t.sent)} hint={`${t.clicked.toLocaleString('en-IN')} pressed a button`} icon="arrowRight" tone="brand" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card title="By kind, last 30 days">
          {t.byCategory.length === 0 ? (
            <p className="text-sm text-text-muted">Nothing sent yet.</p>
          ) : (
            <ul className="space-y-3">
              {t.byCategory.map((c) => (
                <li key={c.category} className="flex items-center gap-3">
                  <CategoryIcon category={c.category} size={30} />
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex justify-between text-sm"><span className="font-medium">{CATEGORY_LABEL[c.category] ?? c.category}</span><span className="tabular-nums text-text-muted">{c.sent} sent · {pct(c.read, c.sent)} read</span></div>
                    <Bar value={c.sent} max={maxCat} tone={c.category === 'BOOKING' ? 'primary' : c.category === 'URGENT' ? 'brand' : 'accent'} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Messages and recommendations">
          <ul className="divide-y divide-border text-sm">
            {statuses.map((s) => (
              <li key={s}>
                <Link href={`/messaging/campaigns?status=${s}`} className="flex items-center justify-between py-2.5 hover:text-primary">
                  <span>{STATUS_LABEL[s]}</span>
                  <span className={`tabular-nums font-semibold ${s === 'PENDING_APPROVAL' && (o.campaigns[s] ?? 0) > 0 ? 'text-brand' : ''}`}>{o.campaigns[s] ?? 0}</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-4">
            {o.pushEnabled ? (
              <Notice tone="success">Push notifications are on.{o.push.pending > 0 ? ` ${o.push.pending} waiting to be sent.` : ''}</Notice>
            ) : (
              <Notice tone="warning">Push notifications are off: messages reach the app's inbox (and the phone's notification bar while the app runs), but a closed app is not woken. Add the Firebase key (<code>FCM_SERVICE_ACCOUNT_FILE</code>) to turn push on.</Notice>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
