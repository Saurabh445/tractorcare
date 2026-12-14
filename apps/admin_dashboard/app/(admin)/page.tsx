'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useCan } from '@/components/hooks';
import { Icon, type IconName } from '@/components/icons';
import { Badge, Button, Card, DataTable, ErrorBox, Notice, PageHeader, PageSkeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { bookingTone, dateTime, rupees, shortDay, words } from '@/lib/format';

interface Overview {
  generatedAt: string;
  today: string;
  paymentsMode: string;
  bookings: { total: number; open: number; byStatus: Record<string, number>; perDay: { date: string; count: number }[] };
  people: { customers: number; mechanicsApproved: number; mechanicsAvailable: number; mechanicsPending: number };
  money: {
    invoicedTotal: string; invoiceCount: number; invoiced30Days: string; commissionEarned: string;
    collectedCash: string; collectedOnline: string; onlineIsSimulated: boolean; mechanicBalanceTotal: string;
  };
  attention: { needsMechanic: number; cashAwaitingConfirmation: number; mechanicsAwaitingApproval: number; draftSettlements: number };
  recentBookings: { id: string; bookingNo: string; status: string; scheduledStart: string; tractorName: string; services: string[]; customerName: string; mechanicName: string | null; quotedTotal: string | null }[];
}

/** One figure from the database. Links to the page that explains it. */
function Stat({ label, value, hint, href, icon }: { label: string; value: ReactNode; hint?: ReactNode; href?: string; icon: IconName }) {
  const body = (
    <div className={`shadow-card h-full rounded-lg border border-border bg-surface px-4 py-4 ${href ? 'card-lift' : ''}`}>
      <p className="flex items-center gap-2 text-[13px] font-medium text-text-muted"><span className="text-brand"><Icon name={icon} size={15} /></span>{label}</p>
      <p className="mt-2 text-[22px] font-semibold tabular-nums tracking-tight text-text">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-text-muted">{hint}</p>}
    </div>
  );
  return href ? <Link href={href} className="block h-full rounded-lg">{body}</Link> : body;
}

function PerDayChart({ data }: { data: Overview['bookings']['perDay'] }) {
  const [table, setTable] = useState(false);
  const total = data.reduce((n, d) => n + d.count, 0);
  return (
    <Card title="Bookings per day (last 14 days)" className="h-full" action={<Button variant="ghost" small onClick={() => setTable(!table)}>{table ? 'Show chart' : 'View as table'}</Button>}>
      {total === 0 ? (
        <p className="py-8 text-center text-sm text-text-muted">No bookings in the last 14 days.</p>
      ) : table ? (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase text-text-muted"><th className="py-1">Day</th><th className="py-1 text-right">Bookings</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.date} className="border-t border-border"><td className="py-1">{shortDay(d.date)}</td><td className="py-1 text-right tabular-nums">{d.count}</td></tr>)}</tbody>
        </table>
      ) : (
        <div role="img" aria-label={`Bookings per day for the last 14 days, ${total} in total`} className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -20 }} barCategoryGap={6}>
              <CartesianGrid vertical={false} stroke="var(--color-border)" />
              <XAxis dataKey="date" tickFormatter={shortDay} tick={{ fontSize: 12, fill: 'var(--color-text-muted)' }} tickLine={false} axisLine={{ stroke: 'var(--color-border-strong)' }} interval="preserveStartEnd" minTickGap={16} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--color-text-muted)' }} tickLine={false} axisLine={false} />
              <Tooltip cursor={{ fill: 'var(--color-primary-subtle)' }} labelFormatter={(d) => shortDay(typeof d === 'string' ? d : '')} formatter={(v) => [String(v), 'Bookings']} contentStyle={{ borderRadius: 6, border: '1px solid var(--color-border)', fontSize: 13, boxShadow: 'none' }} />
              {/* Today in red, earlier days in green. */}
              <Bar dataKey="count" fill="var(--color-primary)" radius={[2, 2, 0, 0]} maxBarSize={28} animationDuration={300} animationEasing="ease-out">
                {data.map((d, i) => <Cell key={d.date} fill={i === data.length - 1 ? 'var(--color-brand)' : 'var(--color-primary)'} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

// Colour by meaning, not by size: done is brand green, waiting is yellow, cancelled is grey.
const STATUS_COLOURS: Record<string, string> = {
  COMPLETED: '#236B45', COMPLETION_PENDING: '#3D8158', IN_PROGRESS: '#5E9A72', INSPECTING: '#5E9A72', ARRIVED: '#7FB08F', EN_ROUTE: '#A3C7AE',
  ASSIGNED: '#174B32', AWAITING_APPROVAL: '#E0A93A', UNASSIGNED: '#C21F2D', SEARCHING: '#C21F2D', REQUESTED: '#C21F2D', PENDING: '#C21F2D', CANCELLED: '#C9CDC8',
};
const OTHER_COLOURS = ['#D5DDD6', '#5C6560', '#B98A2E'];
const colourOf = (status: string, i: number) => STATUS_COLOURS[status] ?? OTHER_COLOURS[i % OTHER_COLOURS.length];

function StatusDonut({ byStatus }: { byStatus: Record<string, number> }) {
  const rows = Object.entries(byStatus).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([status, n]) => ({ status, n }));
  const total = rows.reduce((t, r) => t + r.n, 0);
  return (
    <Card title="Bookings by status" className="h-full">
      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-text-muted">Nothing booked yet.</p>
      ) : (
        <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col xl:flex-row">
          <div role="img" aria-label={`${total} bookings by status`} className="relative h-44 w-44 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={rows} dataKey="n" nameKey="status" innerRadius="62%" outerRadius="100%" paddingAngle={1} stroke="none" animationDuration={300}>
                  {rows.map((r, i) => <Cell key={r.status} fill={colourOf(r.status, i)} />)}
                </Pie>
                <Tooltip formatter={(v, _n, p) => [String(v), words(String((p?.payload as { status?: string } | undefined)?.status ?? ''))]} contentStyle={{ borderRadius: 6, border: '1px solid var(--color-border)', fontSize: 13, boxShadow: 'none' }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-semibold tabular-nums">{total}</span>
              <span className="text-xs text-text-muted">bookings</span>
            </div>
          </div>
          <ul className="w-full space-y-1.5 text-sm">
            {rows.map((r, i) => (
              <li key={r.status} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colourOf(r.status, i) }} />
                <span className="flex-1">{words(r.status)}</span>
                <span className="font-medium tabular-nums">{r.n}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** The page title, when the figures were read, and the most used actions. Every action is a real link. */
function OverviewHeader({ needsMechanic, updated }: { needsMechanic: number; updated: string }) {
  const actions: { href: string; label: string; icon: IconName }[] = [
    { href: '/bookings?view=queue', label: needsMechanic > 0 ? `Assign mechanics (${needsMechanic})` : 'Assign mechanics', icon: 'wrench' },
    { href: '/bookings', label: 'All bookings', icon: 'calendar' },
    { href: '/mechanics', label: 'Mechanics', icon: 'users' },
  ];
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-text">Overview</h1>
        <p className="mt-0.5 text-sm text-text-muted">Figures as of {updated}. Refreshes every 30 seconds.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {actions.map((a, i) => (
          <Link key={a.href} href={a.href} className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-semibold transition-colors ${i === 0 ? 'border-brand bg-brand text-on-brand hover:bg-brand-hover' : 'border-border-strong bg-surface text-text hover:bg-background'}`}>
            <Icon name={a.icon} size={15} />{a.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function OverviewPage() {
  const allowed = useCan('reports.view');
  const q = useQuery({ queryKey: ['overview'], queryFn: () => api.get<Overview>('admin/overview'), enabled: allowed, refetchInterval: 30_000 });

  if (!allowed) return <><PageHeader title="Welcome" /><Notice>Use the menu to open the areas you have access to.</Notice></>;
  if (q.isPending) return <PageSkeleton label="Loading the overview…" />;
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const o = q.data;
  const attention = [
    { n: o.attention.needsMechanic, text: o.attention.needsMechanic === 1 ? 'request waiting for a mechanic' : 'requests waiting for a mechanic', href: '/bookings?view=queue' },
    { n: o.attention.cashAwaitingConfirmation, text: o.attention.cashAwaitingConfirmation === 1 ? 'cash payment to confirm' : 'cash payments to confirm', href: '/payments?status=RECORDED' },
    { n: o.attention.mechanicsAwaitingApproval, text: o.attention.mechanicsAwaitingApproval === 1 ? 'mechanic awaiting approval' : 'mechanics awaiting approval', href: '/mechanics?status=PENDING' },
    { n: o.attention.draftSettlements, text: o.attention.draftSettlements === 1 ? 'settlement to approve' : 'settlements to approve', href: '/settlements?status=DRAFT' },
  ].filter((a) => a.n > 0);

  return (
    <>
      <OverviewHeader needsMechanic={o.attention.needsMechanic} updated={dateTime(o.generatedAt)} />
      {o.money.onlineIsSimulated && <div className="mb-4"><Notice tone="warning">Online payments so far are <strong>simulated</strong>: the money figures include test payments, not real money.</Notice></div>}

      {attention.length > 0 && (
        <Card title="Needs your attention" className="mb-6 border-l-[3px] border-l-brand">
          <ul className="flex flex-wrap gap-2">
            {attention.map((a) => (
              <li key={a.text}><Link href={a.href} className="flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm text-text transition-colors hover:border-border-strong hover:bg-background"><span className="h-2 w-2 rounded-full bg-brand" aria-hidden /><strong className="tabular-nums">{a.n}</strong> {a.text}<Icon name="arrowRight" size={14} /></Link></li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon="calendar" label="Open bookings" value={o.bookings.open} hint={`${o.bookings.total} in total`} href="/bookings" />
        <Stat icon="wrench" label="Mechanics on duty" value={`${o.people.mechanicsAvailable} / ${o.people.mechanicsApproved}`} hint={`${o.people.mechanicsPending} awaiting approval`} href="/mechanics?duty=true" />
        <Stat icon="users" label="Customers" value={o.people.customers} href="/customers" />
        <Stat icon="invoice" label="Invoiced" value={rupees(o.money.invoicedTotal)} hint={`${o.money.invoiceCount} invoices`} href="/invoices" />
        <Stat icon="rupee" label="Platform commission" value={rupees(o.money.commissionEarned)} hint="Earned on completed jobs" />
        <Stat icon="card" label="Collected online" value={rupees(o.money.collectedOnline)} hint={o.money.onlineIsSimulated ? 'Includes simulated payments' : undefined} href="/payments" />
        <Stat icon="wallet" label="Collected in cash" value={rupees(o.money.collectedCash)} hint="Confirmed by an admin" href="/payments" />
        <Stat icon="users" label="Owed to mechanics" value={rupees(o.money.mechanicBalanceTotal)} hint="Net, before settlement" href="/settlements" />
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2"><PerDayChart data={o.bookings.perDay} /></div>
        <StatusDonut byStatus={o.bookings.byStatus} />
      </div>

      <Card title="Recent bookings" action={<Link href="/bookings" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">See all <Icon name="arrowRight" size={14} /></Link>}>
        <DataTable
          rows={o.recentBookings}
          rowKey={(b) => b.id}
          empty="No bookings yet."
          columns={[
            { header: 'Booking', cell: (b) => <Link href={`/bookings/${b.id}`} className="whitespace-nowrap font-semibold text-primary hover:underline">{b.bookingNo}</Link> },
            { header: 'Status', cell: (b) => <Badge tone={bookingTone(b.status)}>{words(b.status)}</Badge> },
            { header: 'Customer', cell: (b) => b.customerName },
            { header: 'Service', cell: (b) => <>{b.services.join(', ')}<span className="block text-xs text-text-muted">{b.tractorName}</span></> },
            { header: 'Mechanic', cell: (b) => b.mechanicName ?? <span className="text-text-muted">Not assigned</span> },
            { header: 'Scheduled', cell: (b) => dateTime(b.scheduledStart) },
            { header: 'Quote', align: 'right', cell: (b) => rupees(b.quotedTotal) },
          ]}
        />
      </Card>
      <p className="mt-4 text-xs text-text-muted">Figures come straight from the database and refresh every 30 seconds. <Link href="/credits" className="underline">Image credits</Link></p>
    </>
  );
}
