'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Pager, useDebounced } from '@/components/intelligence';
import { Badge, Card, ErrorBox, Field, Input, KeyValues, Select, Spinner } from '@/components/ui';
import { api, qs } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { DATASET_LABELS, type ImportDetail } from '@/lib/intelligence';

const sevTone = { INFO: 'neutral', WARNING: 'warning', ERROR: 'danger' } as const;

export default function ImportDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [severity, setSeverity] = useState('');
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(text);
  useEffect(() => setPage(1), [severity, q]);
  const res = useQuery({
    queryKey: ['intel-import', id, severity, q, page],
    queryFn: () => api.get<ImportDetail>(`admin/intelligence/imports/${id}${qs({ severity: severity || undefined, q: q || undefined, page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });
  if (res.isPending) return <Spinner />;
  if (res.isError) return <ErrorBox error={res.error} retry={() => res.refetch()} />;
  const { run, sheets, severities, issues } = res.data;
  return (
    <div className="space-y-5">
      <p><Link href="/intelligence/imports" className="text-sm font-semibold text-primary hover:underline">← All imports</Link></p>
      <Card title={`${DATASET_LABELS[run.dataset] ?? run.dataset}${run.dryRun ? ' (check only)' : ''}`} action={<Badge tone={run.status === 'COMPLETED' ? 'success' : run.status === 'FAILED' ? 'danger' : 'warning'}>{run.status === 'COMPLETED' ? 'Completed' : run.status === 'FAILED' ? 'Failed' : 'Completed with issues'}</Badge>}>
        <KeyValues items={[
          ['File', run.sourceFile],
          ['File fingerprint (SHA-256)', <span key="h" className="break-all font-mono text-xs">{run.sourceSha256 ?? '—'}</span>],
          ['Started', dateTime(run.startedAt)],
          ['Finished', dateTime(run.finishedAt)],
          ['By', run.by ?? '—'],
          ['Rows read', run.rowsRead],
          ['Added / updated', `${run.created} / ${run.updated}`],
          ['Unchanged / verified kept', `${run.unchanged} / ${run.skippedVerified}`],
        ]} />
      </Card>
      <Card title="Worksheets">
        <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-text-muted"><tr><th className="py-1 pr-3">Worksheet</th><th className="py-1 pr-3">Used as</th><th className="py-1 pr-3 text-right">Rows declared</th><th className="py-1 pr-3 text-right">Rows with data</th><th className="py-1 text-right">Rows imported</th></tr></thead>
          <tbody className="divide-y divide-border">{sheets.map((s) => <tr key={s.sheet}><td className="py-1.5 pr-3">{s.sheet}</td><td className="py-1.5 pr-3">{s.role === 'DATA' ? 'Data' : s.role === 'CROSS_CHECK' ? 'Cross-check only' : 'Ignored'}</td><td className="py-1.5 pr-3 text-right tabular-nums">{s.rowsDeclared}</td><td className="py-1.5 pr-3 text-right tabular-nums">{s.rowsWithData}</td><td className="py-1.5 text-right tabular-nums">{s.rowsImported}</td></tr>)}</tbody>
        </table></div>
      </Card>
      <Card title={`Issues (${Object.values(severities).reduce((a, b) => a + (b ?? 0), 0)})`} action={<span className="text-xs text-text-muted">{severities.ERROR ?? 0} errors · {severities.WARNING ?? 0} warnings · {severities.INFO ?? 0} notes</span>}>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="w-44"><Field label="Severity">{(fid) => <Select id={fid} value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">All</option><option value="ERROR">Errors</option><option value="WARNING">Warnings</option><option value="INFO">Notes</option></Select>}</Field></div>
          <div className="w-64"><Field label="Search the messages">{(fid) => <Input id={fid} value={text} onChange={(e) => setText(e.target.value)} />}</Field></div>
        </div>
        {issues.items.length === 0 ? <p className="text-sm text-text-muted">No issues match.</p> : (
          <ul className="divide-y divide-border text-sm">
            {issues.items.map((i, n) => <li key={i.id ?? n} className="flex gap-2 py-2"><Badge tone={sevTone[i.severity]}>{i.severity.toLowerCase()}</Badge><span><span className="text-xs text-text-muted">{i.sheet}{i.row ? `, row ${i.row}` : ''} · {i.code}</span><br />{i.message}</span></li>)}
          </ul>
        )}
        <Pager page={issues.page} pageSize={issues.pageSize} total={issues.total} onPage={setPage} />
      </Card>
    </div>
  );
}
