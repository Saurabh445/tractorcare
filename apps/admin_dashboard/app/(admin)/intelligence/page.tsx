'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Badge, Card, ErrorBox, Notice, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { DATASET_LABELS, type Summary, type Verification } from '@/lib/intelligence';

const STATES: Verification[] = ['VERIFIED', 'NEEDS_REVIEW', 'UNVERIFIED'];
const stateLabel: Record<Verification, string> = { VERIFIED: 'verified', NEEDS_REVIEW: 'need review', UNVERIFIED: 'not verified' };

function Stat({ label, value, href, tone }: { label: string; value: number | string; href?: string; tone?: 'warning' }) {
  const body = (
    <div className={`rounded-lg border bg-surface p-4 ${tone === 'warning' ? 'border-warning/40' : 'border-border'}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
  return href ? <Link href={href} className="block hover:opacity-90">{body}</Link> : body;
}

function Progress({ title, counts, href }: { title: string; counts: Record<Verification, number>; href: string }) {
  const total = STATES.reduce((n, s) => n + counts[s], 0);
  return (
    <Card title={title} action={<Link href={href} className="text-sm font-semibold text-primary hover:underline">Open</Link>}>
      <p className="text-sm"><strong>{counts.VERIFIED}</strong> of {total} verified</p>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-border" role="img" aria-label={`${counts.VERIFIED} verified, ${counts.NEEDS_REVIEW} need review, ${counts.UNVERIFIED} not verified`}>
        <div className="bg-success" style={{ width: `${total ? (counts.VERIFIED / total) * 100 : 0}%` }} />
        <div className="bg-warning" style={{ width: `${total ? (counts.NEEDS_REVIEW / total) * 100 : 0}%` }} />
      </div>
      <ul className="mt-3 space-y-1 text-sm text-text-muted">
        {STATES.map((s) => (
          <li key={s}><Link href={`${href}?status=${s}`} className="hover:text-primary hover:underline">{counts[s]} {stateLabel[s]}</Link></li>
        ))}
      </ul>
    </Card>
  );
}

export default function IntelligenceOverview() {
  const q = useQuery({ queryKey: ['intel-summary'], queryFn: () => api.get<Summary>('admin/intelligence/summary') });
  if (q.isPending) return <Spinner />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const s = q.data;
  return (
    <div className="space-y-6">
      <Notice tone="warning">
        Everything imported from the supplied spreadsheets starts as <strong>not verified</strong>. Customers and mechanics see a warning on it until you check it against the manufacturer&apos;s own documents and mark it verified. An import never overwrites anything you have verified.
      </Notice>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Brands" value={s.brands} href="/tractors" />
        <Stat label="Series" value={s.series} href="/intelligence/series" />
        <Stat label="Models" value={s.models} href="/intelligence/models" />
        <Stat label="Unmatched model names" value={s.unmatchedModels} href="/intelligence/unmapped" tone={s.unmatchedModels > 0 ? 'warning' : undefined} />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Progress title="Filters & parts" counts={s.filters} href="/intelligence/filters" />
        <Progress title="Oil & coolant" counts={s.fluids} href="/intelligence/fluids" />
        <Progress title="Service intervals" counts={s.schedules} href="/intelligence/schedules" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Model specifications" action={<Link href="/intelligence/models?specUnverified=true" className="text-sm font-semibold text-primary hover:underline">Review unverified</Link>}>
          <p className="text-sm"><strong>{s.specs.verified}</strong> specifications verified from the maker&apos;s own page, <strong>{s.specs.unverified}</strong> not yet checked.</p>
          <p className="mt-2 text-sm text-text-muted">Check a specification on the model&apos;s variant page and record the maker&apos;s link; the apps then show it as verified.</p>
        </Card>
        <Card title="Last import" action={<Link href="/intelligence/imports" className="text-sm font-semibold text-primary hover:underline">Imports</Link>}>
          {s.lastImport ? (
            <p className="text-sm"><Badge tone={s.lastImport.status === 'COMPLETED' ? 'success' : 'warning'}>{s.lastImport.status === 'COMPLETED' ? 'Completed' : 'Completed with issues'}</Badge> <strong>{DATASET_LABELS[s.lastImport.dataset] ?? s.lastImport.dataset}</strong><br /><span className="text-text-muted">{s.lastImport.sourceFile} · {dateTime(s.lastImport.startedAt)}</span></p>
          ) : <p className="text-sm text-text-muted">Nothing has been imported yet.</p>}
        </Card>
      </div>
      {!s.inspectionIntervalSet && (
        <Notice tone="info">
          <strong>General inspection interval not set.</strong> None of the spreadsheets gives one, so customers and mechanics see no inspection reminder. Decide the interval under <Link href="/intelligence/schedules" className="font-semibold underline">Service intervals</Link>.
        </Notice>
      )}
    </div>
  );
}
