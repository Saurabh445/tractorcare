'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { Badge } from '@/components/ui';
import { ACTION_LABEL, BASIS_LABEL, basisTone, CATEGORY_LABEL, STATUS_LABEL, statusTone, type Action, type Basis, type CampaignStatus, type Priority } from '@/lib/messaging';

const TABS = [
  { href: '/messaging', label: 'Overview', exact: true },
  { href: '/messaging/campaigns', label: 'Messages & recommendations' },
  { href: '/messaging/suggestions', label: 'Maintenance suggestions' },
  { href: '/messaging/tractors', label: 'Tractors' },
];

export function MessagingNav({ pending }: { pending?: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Recommendations and messages" className="mb-6 flex flex-wrap gap-1 border-b border-border">
      {TABS.map((t) => {
        const active = t.exact ? path === t.href : path.startsWith(t.href);
        return (
          <Link key={t.href} href={t.href} aria-current={active ? 'page' : undefined} className={`-mb-px inline-flex items-center gap-2 rounded-t-md border-b-2 px-3 py-2 text-sm font-medium ${active ? 'border-brand text-on-brand-subtle' : 'border-transparent text-text-muted hover:text-text'}`}>
            {t.label}
            {t.href === '/messaging/suggestions' && pending ? <span className="rounded-full bg-brand px-1.5 text-xs font-semibold text-on-brand">{pending}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}

export const StatusBadge = ({ status }: { status: CampaignStatus }) => <Badge tone={statusTone(status)}>{STATUS_LABEL[status]}</Badge>;
export const BasisBadge = ({ basis }: { basis: Basis }) => <Badge tone={basisTone(basis)}>{BASIS_LABEL[basis]}</Badge>;

const CATEGORY_ICON: Record<string, IconName> = {
  BOOKING: 'calendar',
  MAINTENANCE: 'wrench',
  ENGINE_OIL: 'drop',
  SPARE_PARTS: 'tag',
  SEASONAL: 'sun',
  SERVICE: 'wrench',
  OFFER: 'tag',
  ANNOUNCEMENT: 'megaphone',
  SERVICE_CAMP: 'calendar',
  URGENT: 'alert',
};
/** Icon tile colours per category: red for what needs attention, green for care, gold for offers. Same as the app. */
const CATEGORY_TILE: Record<string, string> = {
  URGENT: 'bg-brand text-on-brand',
  OFFER: 'bg-accent-subtle text-accent-text',
  SERVICE_CAMP: 'bg-accent-subtle text-accent-text',
  ANNOUNCEMENT: 'bg-secondary text-on-secondary',
  SEASONAL: 'bg-accent-subtle text-accent-text',
};
export const CategoryIcon = ({ category, size = 40 }: { category: string; size?: number }) => (
  <span className={`flex shrink-0 items-center justify-center rounded-full ${CATEGORY_TILE[category] ?? 'bg-primary-subtle text-primary'}`} style={{ width: size, height: size }}>
    <Icon name={CATEGORY_ICON[category] ?? 'bell'} size={Math.round(size * 0.5)} />
  </span>
);

/**
 * The message exactly as the customer app draws it: the push banner on the lock screen, then the card in the Notifications
 * & Recommendations inbox. Placeholders are filled with an example customer and tractor.
 */
export function PhonePreview(p: { category: string; priority: Priority; title: string; body: string; imageSrc?: string | null; action: Action; actionLabel?: string | null; basis: Basis; kind: 'CUSTOM' | 'RECOMMENDATION'; sample: { customer: string; tractor: string; hours: string; due: string } }) {
  const tractor = p.kind === 'RECOMMENDATION' ? p.sample.tractor : 'your tractor';
  const fill = (t: string) => t.replaceAll('{customer}', p.sample.customer.split(' ')[0] || 'there').replaceAll('{tractor}', tractor).replaceAll('{hours}', p.sample.hours).replaceAll('{due}', p.sample.due).replace(/\b(your) your tractor\b/gi, '$1 tractor');
  const title = fill(p.title) || 'Your title';
  const body = fill(p.body) || 'Your message';
  const label = p.action === 'NONE' ? null : (p.actionLabel?.trim() || ACTION_LABEL[p.action]);
  return (
    <div aria-label="Preview as the customer sees it" className="mx-auto w-[300px] rounded-[2.2rem] border-[10px] border-[#1D2320] bg-[#1D2320] shadow-xl">
      <div className="overflow-hidden rounded-[1.6rem] bg-background">
        {/* Lock-screen push */}
        <div className="bg-secondary px-3 pb-3 pt-4">
          <p className="mb-2 text-center text-[11px] font-medium text-on-secondary-muted">Push notification</p>
          <div className="rounded-xl bg-white/95 p-2.5 shadow">
            <div className="flex items-center gap-1.5 text-[10px] text-text-muted">
              <span className="flex h-4 w-4 items-center justify-center rounded bg-brand text-white"><Icon name="tractor" size={11} /></span>
              TractorMitra · now
            </div>
            <p className="mt-1 truncate text-[12.5px] font-semibold text-text">{title}</p>
            <p className="line-clamp-2 text-[11.5px] text-text-muted">{body}</p>
          </div>
        </div>
        {/* Inbox: the same card as the app's NotificationCard (apps/customer_app/lib/features/inbox_screen.dart) */}
        <div className="px-3 pb-5 pt-3">
          <p className="mb-2 text-[13px] font-semibold text-text">Notifications</p>
          <article className="overflow-hidden rounded-xl border border-primary/45 bg-surface">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {p.imageSrc && <img src={p.imageSrc} alt="" className="h-24 w-full object-cover" />}
            <div className="p-3">
              <div className="flex items-start gap-2.5">
                <CategoryIcon category={p.category} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[10px] font-semibold text-text-muted">{[CATEGORY_LABEL[p.category] ?? p.category, p.kind === 'RECOMMENDATION' ? p.sample.tractor : null].filter(Boolean).join(' · ')}</p>
                  <p className="text-[13px] font-extrabold leading-snug text-text">{title}</p>
                </div>
                <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />
              </div>
              <p className="mt-2 line-clamp-6 whitespace-pre-line text-[12px] leading-snug text-text">{body}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {p.priority === 'URGENT' && <span className="rounded-[5px] bg-danger-subtle px-2 py-0.5 text-[10px] font-bold text-danger">Urgent</span>}
                {p.priority === 'HIGH' && <span className="rounded-[5px] bg-brand-subtle px-2 py-0.5 text-[10px] font-bold text-on-brand-subtle">Important</span>}
                {p.kind === 'RECOMMENDATION' && <span className={`rounded-[5px] px-2 py-0.5 text-[10px] font-semibold ${APP_BASIS[p.basis].cls}`}>{APP_BASIS[p.basis].label}</span>}
                <span className="text-[10px] text-text-muted">just now</span>
              </div>
              {label && <span className={`mt-2.5 inline-flex rounded-md px-3 py-1.5 text-[11.5px] font-semibold ${p.action === 'BOOK_SERVICE' ? 'bg-brand text-on-brand' : 'bg-primary text-on-primary'}`}>{label}</span>}
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}

/** The source label exactly as the app words and colours it. */
const APP_BASIS: Record<Basis, { label: string; cls: string }> = {
  VERIFIED_TECHNICAL: { label: 'Verified for your tractor', cls: 'bg-success-subtle text-success' },
  SUPPLIED_DATA: { label: 'From supplied data', cls: 'bg-warning-subtle text-warning' },
  MANUAL: { label: 'From our service team', cls: 'bg-border text-text' },
};

export function Kpi({ label, value, hint, tone = 'neutral', icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'neutral' | 'brand' | 'primary' | 'accent'; icon?: IconName }) {
  const chip = { neutral: 'bg-background text-text-muted', brand: 'bg-brand-subtle text-brand', primary: 'bg-primary-subtle text-primary', accent: 'bg-accent-subtle text-accent-text' }[tone];
  return (
    <div className="shadow-card rounded-lg border border-border bg-surface p-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
        {icon && <span className={`flex h-8 w-8 items-center justify-center rounded-md ${chip}`}><Icon name={icon} size={17} /></span>}
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-text">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-text-muted">{hint}</p>}
    </div>
  );
}

/** A horizontal bar: part of a whole. */
export const Bar = ({ value, max, tone = 'primary' }: { value: number; max: number; tone?: 'primary' | 'brand' | 'accent' }) => (
  <div className="h-2 w-full overflow-hidden rounded-full bg-background" role="presentation">
    <div className={`h-full rounded-full ${tone === 'brand' ? 'bg-brand' : tone === 'accent' ? 'bg-accent' : 'bg-primary'}`} style={{ width: `${max === 0 ? 0 : Math.max(2, Math.round((value / max) * 100))}%` }} />
  </div>
);
