'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { Badge, Button, Card, ErrorBox, Input, Notice, PageHeader, Select, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';

interface Setting {
  key: string; value: string | number | null; isSet: boolean; description: string; isProvisional: boolean; type: string; group: string; label: string;
  editable: boolean; allowed: string[] | null; minLength: number | null; maxLength: number | null; min: number | null; max: number | null; updatedAt: string | null; updatedByEmail: string | null;
}

function SettingRow({ s, canWrite }: { s: Setting; canWrite: boolean }) {
  const [draft, setDraft] = useState(s.value === null ? '' : String(s.value));
  const save = useAction((value: string | number) => api.patch(`admin/settings/${s.key}`, { value }), ['settings', 'public-config']);
  const isNumber = s.type === 'integer' || s.type === 'number';
  const changed = draft !== (s.value === null ? '' : String(s.value));
  const bounds = s.min !== null || s.max !== null ? `Between ${s.min ?? '…'} and ${s.max ?? '…'}.` : null;
  return (
    <form className="grid gap-2 border-b border-border py-4 last:border-0 md:grid-cols-[1fr_20rem]" onSubmit={(e) => { e.preventDefault(); if (changed && draft.trim() !== '') save.mutate(isNumber ? Number(draft) : draft.trim()); }}>
      <div>
        <p className="font-medium">{s.label} {s.isProvisional && <Badge tone="warning">Provisional</Badge>} {!s.isSet && <Badge tone="danger">Not set</Badge>}</p>
        <p className="text-sm text-text-muted">{s.description} {bounds}</p>
        {s.updatedAt && <p className="mt-1 text-xs text-text-muted">Last changed {dateTime(s.updatedAt)}{s.updatedByEmail ? ` by ${s.updatedByEmail}` : ''}</p>}
      </div>
      <div className="space-y-2">
        <div className="flex gap-2">
          {s.allowed ? (
            <Select aria-label={s.label} value={draft} disabled={!canWrite || !s.editable} onChange={(e) => setDraft(e.target.value)}>{!s.isSet && <option value="">Choose…</option>}{s.allowed.map((a) => <option key={a} value={a}>{a}</option>)}</Select>
          ) : (
            <Input aria-label={s.label} type={isNumber ? 'number' : 'text'} value={draft} disabled={!canWrite || !s.editable} min={s.min ?? undefined} max={s.max ?? undefined} onChange={(e) => setDraft(e.target.value)} />
          )}
          {canWrite && s.editable && <Button type="submit" disabled={!changed || draft.trim() === '' || save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</Button>}
        </div>
        {save.isError && <p role="alert" className="text-xs text-danger">{save.error.message}</p>}
        {save.isSuccess && !changed && <p className="text-xs text-success">Saved.</p>}
      </div>
    </form>
  );
}

export default function SettingsPage() {
  const canWrite = useCan('settings.write');
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api.get<Setting[]>('admin/settings') });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const groups = [...new Set(q.data.map((s) => s.group))];
  return (
    <>
      <PageHeader title="Settings" subtitle="Rules the platform runs on. Changes take effect straight away and are recorded in the audit log." />
      <div className="mb-4"><Notice tone="warning">Settings marked <strong>Provisional</strong> hold a placeholder value the business has not decided yet. Review them before launch.</Notice></div>
      <div className="space-y-6">
        {groups.map((g) => (
          <Card key={g} title={g}>
            {q.data.filter((s) => s.group === g).map((s) => <SettingRow key={`${s.key}:${s.updatedAt}`} s={s} canWrite={canWrite} />)}
          </Card>
        ))}
      </div>
    </>
  );
}
