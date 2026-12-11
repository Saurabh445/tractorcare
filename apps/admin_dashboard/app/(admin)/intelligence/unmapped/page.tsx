'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { ModelPicker, Pager, Toolbar, useDebounced, usePage } from '@/components/intelligence';
import { Badge, Button, DataTable, ErrorBox, Field, Input, Modal, Notice, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import type { UnmappedRow } from '@/lib/intelligence';

export default function UnmappedPage() {
  const canWrite = useCan('catalogue.write');
  const [text, setText] = useState('');
  const [linking, setLinking] = useState<UnmappedRow | null>(null);
  const q = useDebounced(text);
  const list = usePage<UnmappedRow>('intel-unmapped', 'admin/intelligence/unmapped', { q: q || undefined });
  const link = useAction((v: { row: UnmappedRow; modelId: string }) => api.post(`admin/intelligence/unmapped/${v.row.kind}/${v.row.fitmentId}/link`, { modelId: v.modelId, note: `Linked by an admin from the unmatched list: “${v.row.token}”.` }), ['intel-unmapped', 'intel-summary', 'intel-filters', 'intel-fluids']);
  return (
    <>
      <Notice tone="info">The spreadsheets name these tractors, but no model in our catalogue matches. Nothing is guessed: until you link a name to a model or add the model, the part or oil figure is not offered for that tractor. Links you make are kept by later imports.</Notice>
      <div className="mt-4" />
      <Toolbar><div className="w-72"><Field label="Search">{(id) => <Input id={id} placeholder="Model name" value={text} onChange={(e) => setText(e.target.value)} />}</Field></div></Toolbar>
      {list.isPending ? <Spinner /> : list.isError ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : (
        <>
          <DataTable
            rows={list.data.items}
            rowKey={(r) => `${r.kind}-${r.fitmentId}`}
            empty="Every model named in the imported lists is tied to a catalogue model."
            columns={[
              { header: 'Name in the spreadsheet', cell: (r) => <strong>{r.token}</strong> },
              { header: 'Brand', cell: (r) => r.brandText },
              { header: 'Found in', cell: (r) => <div className="text-xs"><Badge>{r.kind === 'filter' ? 'Filter row' : 'Oil & coolant row'}</Badge> <span className="text-text-muted">{r.context}{r.row ? `, row ${r.row}` : ''}</span><p className="max-w-[24rem] text-text-muted">{r.modelsText}</p></div> },
              { header: '', cell: (r) => <div className="flex flex-col items-start gap-1">{canWrite && <Button small variant="ghost" onClick={() => setLinking(r)}>Link to a model</Button>}{r.kind === 'filter' && <Link className="text-xs font-semibold text-primary hover:underline" href={`/intelligence/filters/${r.ownerId}`}>Open the row</Link>}</div> },
            ]}
          />
          <Pager page={list.page} pageSize={list.pageSize} total={list.data.total} onPage={list.setPage} />
        </>
      )}
      {linking && (
        <Modal title={`Link “${linking.token}” to a model`} onClose={() => setLinking(null)}>
          <p className="mb-3 text-sm text-text-muted">Choose the catalogue model this name means. If it is a model we do not have yet, add it under Models first.</p>
          <ModelPicker brandId={linking.brandId} onPick={(m) => link.mutate({ row: linking, modelId: m.id }, { onSuccess: () => setLinking(null) })} />
          {link.isError && <div className="mt-3"><Notice tone="danger">{link.error.message}</Notice></div>}
        </Modal>
      )}
    </>
  );
}
