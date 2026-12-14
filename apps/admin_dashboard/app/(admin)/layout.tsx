'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useNotifications, useSession } from '@/components/hooks';
import { Button, Notice, Spinner } from '@/components/ui';
import { useQuery } from '@tanstack/react-query';
import { BrandMark, Icon, type IconName } from '@/components/icons';

const NAV: { href: string; label: string; icon: IconName; permission?: string; superOnly?: boolean }[] = [
  { href: '/', label: 'Overview', icon: 'home', permission: 'reports.view' },
  { href: '/notifications', label: 'Notifications', icon: 'bell' },
  { href: '/messaging', label: 'Recommendations', icon: 'megaphone', permission: 'notifications.read' },
  { href: '/bookings', label: 'Bookings', icon: 'calendar', permission: 'bookings.read' },
  { href: '/mechanics', label: 'Mechanics', icon: 'wrench', permission: 'mechanics.read' },
  { href: '/customers', label: 'Customers', icon: 'users', permission: 'customers.read' },
  { href: '/support', label: 'Support & complaints', icon: 'chat', permission: 'support.read' },
  { href: '/catalogue', label: 'Services & prices', icon: 'tag', permission: 'catalogue.read' },
  { href: '/tractors', label: 'Tractor catalogue', icon: 'tractor', permission: 'catalogue.read' },
  { href: '/intelligence', label: 'Tractor Intelligence', icon: 'sparkles', permission: 'catalogue.read' },
  { href: '/usage', label: 'Usage Analytics', icon: 'gauge', permission: 'reports.view' },
  { href: '/invoices', label: 'Invoices', icon: 'invoice', permission: 'invoices.read' },
  { href: '/payments', label: 'Payments', icon: 'card', permission: 'payments.read' },
  { href: '/settlements', label: 'Settlements', icon: 'wallet', permission: 'settlements.read' },
  { href: '/audit', label: 'Audit log', icon: 'list', permission: 'audit.read' },
  { href: '/settings', label: 'Settings', icon: 'settings', permission: 'settings.read' },
  { href: '/team', label: 'Team & roles', icon: 'shield', superOnly: true },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const session = useSession();
  const [open, setOpen] = useState(false);
  const config = useQuery({
    queryKey: ['public-config'],
    queryFn: async () => (await (await fetch('/api/public-config')).json()) as { brandName: string; devMode: boolean; devNotice?: string; paymentsMode: string },
    staleTime: 300_000,
  });
  useEffect(() => setOpen(false), [pathname]);
  // Only ask once the person is known to be signed in; the count is shown on the Notifications link and the mobile header.
  const unread = useNotifications(Boolean(session.data)).data?.unreadCount ?? 0;

  if (session.isPending) return <div className="p-8"><Spinner label="Opening your dashboard…" /></div>;
  if (session.isError || !session.data) {
    if (typeof window !== 'undefined') window.location.assign('/login');
    return <Spinner label="Signing you in…" />;
  }
  const user = session.data;
  const can = (n: (typeof NAV)[number]) => (n.superOnly ? user.role === 'SUPER_ADMIN' : !n.permission || user.role === 'SUPER_ADMIN' || user.permissions.includes(n.permission));
  const items = NAV.filter(can);
  const active = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  const brand = config.data?.brandName ?? 'TractorMitra';
  return (
    <div className="min-h-screen md:flex">
      <header className="flex items-center justify-between border-b border-border bg-surface px-4 py-3 md:hidden">
        <BrandMark name={brand} />
        <Button variant="secondary" small onClick={() => setOpen(!open)} aria-expanded={open}><Icon name="menu" size={16} />Menu{unread > 0 ? ` (${unread})` : ''}</Button>
      </header>
      <aside className={`${open ? 'block' : 'hidden'} w-full shrink-0 border-r border-border bg-surface md:sticky md:top-0 md:flex md:h-screen md:w-60 md:flex-col`}>
        <div className="hidden border-b border-border px-5 py-4 md:block">
          <BrandMark name={brand} sub="Operations centre" />
        </div>
        <nav aria-label="Main" className="space-y-0.5 overflow-y-auto px-3 py-3 md:flex-1">
          {items.map((n) => (
            <Link key={n.href} href={n.href} aria-current={active(n.href) ? 'page' : undefined} className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${active(n.href) ? 'bg-brand-subtle font-semibold text-on-brand-subtle shadow-[inset_3px_0_0_var(--color-brand)]' : 'font-medium text-text-muted hover:bg-background hover:text-text'}`}>
              <Icon name={n.icon} size={18} />
              <span className="flex-1">{n.label}</span>
              {n.href === '/notifications' && unread > 0 && (
                <span data-testid="unread-count" aria-label={`${unread} unread`} className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-semibold text-on-brand">
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </Link>
          ))}
        </nav>
        <div className="border-t border-border px-5 py-4 text-xs text-text-muted">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-sm font-bold text-primary">{(user.email ?? "A").slice(0, 1).toUpperCase()}</span>
            <div className="min-w-0">
              <p className="truncate font-medium text-text">{user.email}</p>
              <p>{user.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Admin'}</p>
            </div>
          </div>
          <button
            className="mt-3 inline-flex items-center gap-2 font-semibold text-text-muted hover:text-danger"
            onClick={async () => {
              await fetch('/api/auth/logout', { method: 'POST' });
              window.location.assign('/login');
            }}
          >
            <Icon name="logout" size={14} />Sign out
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-5 md:px-8 md:py-6">
        {config.data?.devMode && (
          <div className="mb-4">
            <Notice tone="warning">
              <strong>Development environment.</strong> {config.data.devNotice} Payments are {config.data.paymentsMode === 'simulated' ? 'simulated: no real money moves' : config.data.paymentsMode}.
            </Notice>
          </div>
        )}
        {/* Each page fades in when it opens; the menu stays where it is. */}
        <div key={pathname} className="animate-fade-up">{children}</div>
      </main>
    </div>
  );
}
