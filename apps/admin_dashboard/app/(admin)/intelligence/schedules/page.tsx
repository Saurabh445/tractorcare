'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAction, useCan } from '@/components/hooks';
import { SourceNote, VerificationBadge, VerifyControls } from '@/components/intelligence';
import { Button, Card, DataTable, ErrorBox, Field, Input, Modal, Notice, Spinner, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { TASK_LABELS, range, type ScheduleRow, type Schedules } from '@/lib/intelligence';

const KEYS = ['intel-schedules', 'intel-summary'];

function SetInterval({ task, existing, onClose }: { task: string; existing?: ScheduleRow; onClose: () => void }) {
  const [min, setMin] = useState(existing?.intervalHoursMin?.toString() ?? '');
  const [max, setMax] = useState(existing?.intervalHoursMax?.toString() ?? '');
  const [months, setMonths] = useState(existing?.intervalMonths?.toString() ?? '');
  const [rule, setRule] = useState(existing?.ruleText ?? '');
  const run = useAction(() => api.put(`admin/intelligence/schedules/${task}`, { label: TASK_LABELS[task], ...(min ? { intervalHoursMin: Number(min) } : {}), ...(max ? { intervalHoursMax: Number(max) } : {}), ...(months ? { intervalMonths: Number(months) } : {}), ruleText: rule.trim() || undefined }), KEYS);
  return (
    <Modal title={`${existing ? 'Change' : 'Set'} the interval: ${TASK_LABELS[task] ?? task}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate(undefined, { onSuccess: onClose }); }}>
        <p className="text-sm text-text-muted">This is the general interval, used when a tractor has no figure of its own for this job. Give hours, months, or both: it falls due on whichever comes first.</p>
        {existing?.verificationStatus === 'VERIFIED' && <Notice tone="warning">This interval is verified. Changing it puts it back to “needs review”.</Notice>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Hours, from">{(id) => <Input id={id} inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value.replace(/\D/g, ''))} />}</Field>
          <Field label="to (optional)">{(id) => <Input id={id} inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} />}</Field>
        </div>
        <Field label="Months (optional)">{(id) => <Input id={id} inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value.replace(/\D/g, ''))} />}</Field>
        <Field label="Rule or technical note (optional)">{(id) => <Textarea id={id} value={rule} onChange={(e) => setRule(e.target.value)} />}</Field>
        {run.isError && <Notice tone="danger">{run.error.message}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Back</Button><Button type="submit" disabled={run.isPending || (!min && !months)}>{run.isPending ? 'Saving…' : 'Save'}</Button></div>
      </form>
    </Modal>
  );
}

export default function SchedulesPage() {
  const canWrite = useCan('catalogue.write');
  const [setting, setSetting] = useState<{ task: string; existing?: ScheduleRow } | null>(null);
  const q = useQuery({ queryKey: ['intel-schedules'], queryFn: () => api.get<Schedules>('admin/intelligence/schedules') });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const { items, notSet } = q.data;
  return (
    <div className="space-y-5">
      <Notice tone="warning">These are the general intervals, taken from the supplied lists, and are indicative. A tractor&apos;s own oil and filter figures (from its model&apos;s row) are used first; these apply when it has none. Customers and mechanics see a verification warning on anything not verified.</Notice>
      {notSet.length > 0 && (
        <Card title="Jobs with no interval yet">
          <p className="mb-3 text-sm text-text-muted">No reminder is shown for these until you set an interval. Nothing here has a made-up default.{notSet.includes('INSPECTION') && <> <strong>General inspection</strong> is not in any of the supplied lists, so it is yours to decide.</>}</p>
          <ul className="divide-y divide-border">
            {notSet.map((t) => <li key={t} className="flex items-center justify-between py-2 text-sm"><span className="font-medium">{TASK_LABELS[t] ?? t}</span>{canWrite && <Button small onClick={() => setSetting({ task: t })}>Set interval</Button>}</li>)}
          </ul>
        </Card>
      )}
      <DataTable
        rows={items}
        rowKey={(s) => s.id}
        empty="No intervals have been imported."
        columns={[
          { header: 'Job', cell: (s) => <div><p className="font-semibold">{TASK_LABELS[s.task] ?? s.label}</p>{s.gradeText && <p className="text-xs text-text-muted">{s.gradeText}</p>}</div> },
          { header: 'Interval', cell: (s) => [range(s.intervalHoursMin, s.intervalHoursMax, 'hours'), s.intervalMonths ? `${s.intervalMonths} months` : null].filter(Boolean).join(' or ') || s.intervalText || '—' },
          { header: 'Rule / fitment check', cell: (s) => <div className="max-w-[28rem] text-xs">{s.ruleText && <p>{s.ruleText}</p>}{s.fitmentCheck && <p className="text-text-muted">Before fitting: {s.fitmentCheck}</p>}</div> },
          { header: 'Verification', cell: (s) => <div className="space-y-1"><VerificationBadge status={s.verificationStatus} /><div><SourceNote source={s.source} /></div></div> },
          { header: '', cell: (s) => canWrite && <div className="flex flex-col items-start gap-1"><Button small variant="ghost" onClick={() => setSetting({ task: s.task, existing: s })}>Change</Button><VerifyControls kind="schedule" id={s.id} status={s.verificationStatus} title={TASK_LABELS[s.task] ?? s.label} invalidate={KEYS} canWrite={canWrite} /></div> },
        ]}
      />
      {setting && <SetInterval task={setting.task} existing={setting.existing} onClose={() => setSetting(null)} />}
    </div>
  );
}
