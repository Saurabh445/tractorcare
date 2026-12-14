'use client';

import { useState } from 'react';
import { usePaged } from '@/components/hooks';
import { Badge, DataTable, ErrorBox, Input, LoadMore, Modal, PageHeader, Spinner } from '@/components/ui';
import { dateTime } from '@/lib/format';

interface Row { id: string; createdAt: string; action: string; entityType: string; entityId: string; actorRole: string; actor: { email: string | null; role: string } | null; before: unknown; after: unknown; requestId: string | null; ip: string | null }

export default function AuditPage() {
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [open, setOpen] = useState<Row | null>(null);
  const list = usePaged<Row>('audit', 'admin/audit-logs', { action: action.trim() || undefined, entityType: entityType.trim() || undefined });
  return (
    <>
      <PageHeader title="Audit log" subtitle="Who did what, and when. Entries can never be edited or removed." />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="w-full sm:w-60"><Input aria-label="Action" placeholder="Action, e.g. booking.cancel" value={action} onChange={(e) => setAction(e.target.value)} /></div>
        <div className="w-full sm:w-48"><Input aria-label="Kind of record" placeholder="Kind, e.g. booking" value={entityType} onChange={(e) => setEntityType(e.target.value)} /></div>
      </div>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable rows={list.rows} rowKey={(r) => r.id} onRowClick={(r) => setOpen(r)} empty="Nothing recorded for those filters." columns={[
            { header: 'When', cell: (r) => dateTime(r.createdAt) },
            { header: 'Action', cell: (r) => <span className="font-mono text-xs font-semibold">{r.action}</span> },
            { header: 'Record', cell: (r) => <>{r.entityType}<span className="block font-mono text-xs text-text-muted">{r.entityId.slice(0, 8)}…</span></> },
            { header: 'By', cell: (r) => <>{r.actor?.email ?? <span className="text-text-muted">System or app user</span>}<span className="ml-2"><Badge>{r.actorRole}</Badge></span></> },
          ]} />
          <LoadMore hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
      {open && (
        <Modal title={open.action} onClose={() => setOpen(null)} wide>
          <dl className="mb-3 grid grid-cols-2 gap-2 text-sm"><dt className="text-text-muted">When</dt><dd>{dateTime(open.createdAt)}</dd><dt className="text-text-muted">Record</dt><dd className="break-all font-mono text-xs">{open.entityType} {open.entityId}</dd><dt className="text-text-muted">Request</dt><dd className="font-mono text-xs">{open.requestId ?? '—'}</dd><dt className="text-text-muted">From</dt><dd className="font-mono text-xs">{open.ip ?? '—'}</dd></dl>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><p className="mb-1 text-xs font-semibold uppercase text-text-muted">Before</p><pre className="max-h-64 overflow-auto rounded-md bg-background p-3 text-xs">{open.before ? JSON.stringify(open.before, null, 2) : '—'}</pre></div>
            <div><p className="mb-1 text-xs font-semibold uppercase text-text-muted">After</p><pre className="max-h-64 overflow-auto rounded-md bg-background p-3 text-xs">{open.after ? JSON.stringify(open.after, null, 2) : '—'}</pre></div>
          </div>
        </Modal>
      )}
    </>
  );
}
