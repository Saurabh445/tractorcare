'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useNotifications } from '@/components/hooks';
import { Badge, Button, Empty, ErrorBox, Notice, PageHeader, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { notificationKind, notificationLink, notificationTone, type AppNotification } from '@/lib/notifications';

export default function NotificationsPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const feed = useNotifications();
  const [failed, setFailed] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });

  async function open(n: AppNotification) {
    setFailed(null);
    // Failing to mark it read must never stop the admin from opening what they clicked.
    if (!n.isRead) await api.post(`me/notifications/${n.id}/read`).then(refresh, () => undefined);
    const link = notificationLink(n);
    if (link) router.push(link);
  }

  async function readAll() {
    setFailed(null);
    try {
      await api.post('me/notifications/read-all');
      await refresh();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'Could not mark them as read.');
    }
  }

  const unread = feed.data?.unreadCount ?? 0;
  return (
    <>
      <PageHeader
        title="Notifications"
        subtitle="What needs the team's attention: new requests to assign, mechanics who declined a job, cash to confirm, payments, and cancellations."
        actions={unread > 0 ? <Button variant="secondary" small onClick={readAll}>Mark all as read ({unread})</Button> : undefined}
      />
      {failed && <div className="mb-4"><Notice tone="danger">{failed}</Notice></div>}
      {feed.isPending ? (
        <Spinner />
      ) : feed.isError ? (
        <ErrorBox error={feed.error} retry={() => feed.refetch()} />
      ) : feed.data.items.length === 0 ? (
        <Empty>Nothing yet. When a customer sends a request or something needs your decision, it will appear here.</Empty>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface" aria-label="Notifications">
          {feed.data.items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                data-testid={`notification-${n.id}`}
                onClick={() => open(n)}
                className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-background ${n.isRead ? '' : 'bg-primary-subtle/50'}`}
              >
                <span
                  aria-label={n.isRead ? 'Read' : 'Unread'}
                  className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${n.isRead ? 'bg-transparent' : 'bg-accent'}`}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={`text-sm ${n.isRead ? 'font-medium' : 'font-bold'}`}>{n.title}</span>
                    <Badge tone={notificationTone(n.type)}>{notificationKind(n.type)}</Badge>
                  </span>
                  <span className="mt-0.5 block text-sm text-text-muted">{n.body}</span>
                  <span className="mt-1 block text-xs text-text-muted">{dateTime(n.createdAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
