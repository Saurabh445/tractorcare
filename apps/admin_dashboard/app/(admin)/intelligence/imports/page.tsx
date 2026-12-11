'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { Pager, Toolbar, useDebounced, usePage } from '@/components/intelligence';
import { Badge, Button, Card, DataTable, ErrorBox, Field, Input, Notice, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { DATASET_LABELS, type ImportReport, type ImportRun } from '@/lib/intelligence';

const KEYS = ['intel-imports', 'intel-summary', 'intel-models', 'intel-series', 'intel-filters', 'intel-fluids', 'intel-schedules', 'intel-unmapped', 'tractor-tree'];
const DETAIL_LABELS: Record<string, string> = { series: 'Series', models: 'Models', brands: 'Brands', 'filter entries': 'Filter rows', 'fluid groups': 'Oil and coolant rows', 'maintenance schedules': 'Service intervals', 'filter and fluid rows re-tied to the new models': 'Rows re-tied to new models' };
const sevTone = { INFO: 'neutral', WARNING: 'warning', ERROR: 'danger' } as const;

function Report({ r }: { r: ImportReport }) {
  return (
    <div className="space-y-4">
      <Notice tone={r.dryRun ? 'info' : r.status === 'COMPLETED' ? 'success' : 'warning'}>
        <strong>{r.dryRun ? 'Check only: nothing was saved.' : r.status === 'COMPLETED' ? 'Imported.' : 'Imported, with issues to look at.'}</strong>{' '}
        {DATASET_LABELS[r.dataset] ?? r.dataset} from <em>{r.sourceFile}</em>: {r.created} added, {r.updated} updated, {r.unchanged} already there and unchanged, {r.skippedVerified} verified records left untouched.
        {r.runId && !r.dryRun && <> <Link href={`/intelligence/imports/${r.runId}`} className="font-semibold underline">Open this import</Link></>}
      </Notice>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-background text-xs uppercase tracking-wide text-text-muted"><tr><th className="px-3 py-2">Records</th><th className="px-3 py-2 text-right">Added</th><th className="px-3 py-2 text-right">Updated</th><th className="px-3 py-2 text-right">Unchanged</th><th className="px-3 py-2 text-right">Verified, left alone</th></tr></thead>
          <tbody className="divide-y divide-border">{Object.entries(r.details).map(([k, t]) => <tr key={k}><td className="px-3 py-2">{DETAIL_LABELS[k] ?? k}</td><td className="px-3 py-2 text-right tabular-nums">{t.created}</td><td className="px-3 py-2 text-right tabular-nums">{t.updated}</td><td className="px-3 py-2 text-right tabular-nums">{t.unchanged}</td><td className="px-3 py-2 text-right tabular-nums">{t.skippedVerified}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-background text-xs uppercase tracking-wide text-text-muted"><tr><th className="px-3 py-2">Worksheet</th><th className="px-3 py-2">Used as</th><th className="px-3 py-2 text-right">Rows with data</th><th className="px-3 py-2 text-right">Rows imported</th></tr></thead>
          <tbody className="divide-y divide-border">{r.sheets.map((s) => <tr key={s.sheet}><td className="px-3 py-2">{s.sheet}</td><td className="px-3 py-2">{s.role === 'DATA' ? 'Data' : s.role === 'CROSS_CHECK' ? 'Cross-check only' : 'Ignored'}</td><td className="px-3 py-2 text-right tabular-nums">{s.rowsWithData}</td><td className="px-3 py-2 text-right tabular-nums">{s.rowsImported}</td></tr>)}</tbody>
        </table>
      </div>
      {(r.fitments.EXACT + r.fitments.FAMILY + r.fitments.GROUP + r.fitments.UNMATCHED > 0) && <p className="text-sm text-text-muted">Tied to the catalogue: {r.fitments.EXACT} exact · {r.fitments.FAMILY} similar name · {r.fitments.GROUP} group · <strong className={r.fitments.UNMATCHED > 0 ? 'text-danger' : ''}>{r.fitments.UNMATCHED} not in the catalogue</strong>.</p>}
      <div>
        <h3 className="mb-1 text-sm font-semibold">Issues found ({r.issues.length})</h3>
        {r.issues.length === 0 ? <p className="text-sm text-text-muted">None.</p> : (
          <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">
            {r.issues.slice(0, 200).map((i, n) => <li key={n} className="flex gap-2 px-3 py-2"><Badge tone={sevTone[i.severity]}>{i.severity.toLowerCase()}</Badge><span><span className="text-xs text-text-muted">{i.sheet}{i.row ? `, row ${i.row}` : ''} · {i.code}</span><br />{i.message}</span></li>)}
          </ul>
        )}
        {r.issues.length > 200 && <p className="mt-1 text-xs text-text-muted">Showing the first 200 of {r.issues.length}. The full list is saved with the import.</p>}
      </div>
    </div>
  );
}

function Upload() {
  const file = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File | null>(null);
  const [checked, setChecked] = useState<ImportReport | null>(null);
  const run = useAction(({ f, dry }: { f: File; dry: boolean }) => api.uploadWorkbook<ImportReport>(`admin/intelligence/imports?dryRun=${dry}`, f), KEYS);
  const result = run.data ?? checked;
  const done = run.data !== undefined && !run.data.dryRun;
  return (
    <Card title="Import a spreadsheet">
      <div className="space-y-4">
        <p className="text-sm text-text-muted">Brands and models, filter interchange and prices, or oil and coolant capacities (.xlsx, up to 5 MB). The file is recognised by its columns, so the order of worksheets does not matter. Importing again is safe: unchanged rows stay as they are, changed rows are updated, and anything you have verified is never overwritten. Nothing is deleted.</p>
        <div className="flex flex-wrap items-center gap-3">
          <input ref={file} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Spreadsheet file" onChange={(e) => { setChosen(e.target.files?.[0] ?? null); setChecked(null); run.reset(); }} />
          <Button variant="secondary" disabled={!chosen || run.isPending} onClick={() => chosen && run.mutate({ f: chosen, dry: true }, { onSuccess: (r) => setChecked(r) })}>{run.isPending && run.variables?.dry ? 'Checking…' : 'Check the file'}</Button>
          <Button disabled={!chosen || !checked || run.isPending || done} onClick={() => chosen && run.mutate({ f: chosen, dry: false }, { onSuccess: () => { if (file.current) file.current.value = ''; } })}>{run.isPending && !run.variables?.dry ? 'Importing…' : 'Import'}</Button>
        </div>
        {run.isError && <Notice tone="danger">{run.error.message}</Notice>}
        {result && <Report r={result} />}
      </div>
    </Card>
  );
}

export default function ImportsPage() {
  const canWrite = useCan('catalogue.write');
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const list = usePage<ImportRun>('intel-imports', 'admin/intelligence/imports', { q: q || undefined });
  return (
    <div className="space-y-6">
      {canWrite && <Upload />}
      <section>
        <h2 className="mb-3 text-base font-semibold">Import history</h2>
        <Toolbar><div className="w-72"><Field label="Search">{(id) => <Input id={id} placeholder="File name or kind of list" value={text} onChange={(e) => setText(e.target.value)} />}</Field></div></Toolbar>
        {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
          <>
            <DataTable
              rows={list.data.items}
              rowKey={(r) => r.id}
              empty="Nothing has been imported yet."
              columns={[
                { header: 'When', cell: (r) => dateTime(r.startedAt) },
                { header: 'List', cell: (r) => <div><p className="font-semibold">{DATASET_LABELS[r.dataset] ?? r.dataset}</p><p className="text-xs text-text-muted">{r.sourceFile}{r.by ? ` · ${r.by}` : ''}</p></div> },
                { header: 'Result', cell: (r) => <div className="flex flex-wrap gap-1">{r.dryRun && <Badge tone="info">Check only</Badge>}<Badge tone={r.status === 'COMPLETED' ? 'success' : r.status === 'FAILED' ? 'danger' : 'warning'}>{r.status === 'COMPLETED' ? 'Completed' : r.status === 'FAILED' ? 'Failed' : 'With issues'}</Badge></div> },
                { header: 'Records', cell: (r) => <span className="text-xs">{r.created} added · {r.updated} updated · {r.unchanged} unchanged · {r.skippedVerified} verified kept</span> },
                { header: 'Issues', cell: (r) => r.issueCount, align: 'right' },
                { header: '', cell: (r) => <Link className="text-sm font-semibold text-primary hover:underline" href={`/intelligence/imports/${r.id}`}>Open</Link> },
              ]}
            />
            <Pager page={list.page} pageSize={list.pageSize} total={list.data.total} onPage={list.setPage} />
          </>
        )}
      </section>
    </div>
  );
}
