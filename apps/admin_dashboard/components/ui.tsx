'use client';

import { useEffect, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import type { Tone } from '@/lib/format';
import { Icon, type IconName } from '@/components/icons';

const tones: Record<Tone, string> = {
  neutral: 'bg-border text-text',
  info: 'bg-primary-subtle text-on-primary-subtle',
  success: 'bg-success-subtle text-success',
  warning: 'bg-warning-subtle text-warning',
  danger: 'bg-danger-subtle text-danger',
  brand: 'bg-brand-subtle text-on-brand-subtle',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${tones[tone]}`}>{children}</span>;
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'brand';
const variants: Record<Variant, string> = {
  primary: 'bg-primary text-on-primary shadow-xs hover:bg-primary-hover active:bg-primary-pressed disabled:bg-border disabled:text-text-muted disabled:shadow-none',
  secondary: 'bg-surface text-text border border-border-strong shadow-xs hover:bg-background hover:border-text-muted/40 active:bg-border/60 disabled:text-text-muted disabled:bg-background',
  danger: 'bg-danger text-white shadow-xs hover:bg-[#991818] active:bg-[#7f1414] disabled:bg-border disabled:text-text-muted disabled:shadow-none',
  /** The one key action on a page (TractorMitra red). Other actions stay green or plain. */
  brand: 'bg-brand text-on-brand shadow-xs hover:bg-brand-hover active:bg-on-brand-subtle disabled:bg-border disabled:text-text-muted disabled:shadow-none',
  ghost: 'text-primary hover:bg-primary-subtle active:bg-primary-subtle/80 disabled:text-text-muted',
};

export function Button({ variant = 'primary', small, loading, className = '', children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex shrink-0 select-none items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap transition-[background-color,border-color,color,transform] duration-100 active:translate-y-px disabled:translate-y-0 ${small ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-sm'} ${variants[variant]} ${className}`}
    >
      {loading && <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}

export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`shadow-card rounded-lg border border-border bg-surface ${className}`}>
      {(title || action) && (
        <header className="flex min-h-[52px] items-center justify-between gap-3 border-b border-border px-5 py-3">
          <h2 className="text-[15px] font-semibold text-text">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-text">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-3 py-10 text-sm text-text-muted">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-border-strong border-t-primary" />
      {label}
    </div>
  );
}

/** A grey block with a moving sheen: the shape of content that is still loading. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden className={`skeleton rounded-md ${className}`} />;
}

/** Placeholder for a page that is loading: a header, a row of cards and a table, so the layout does not jump. */
export function PageSkeleton({ label = 'Loading…', cards = 4 }: { label?: string; cards?: number }) {
  return (
    <div role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      <Skeleton className="mb-2 h-8 w-56" />
      <Skeleton className="mb-6 h-4 w-80" />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: cards }, (_, i) => <Skeleton key={i} className="h-28 rounded-lg" />)}
      </div>
      <Skeleton className="h-64 rounded-lg" />
    </div>
  );
}

export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  const message = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <div role="alert" className="flex gap-3 rounded-lg border border-danger/25 bg-danger-subtle p-4 text-sm text-danger">
      <Icon name="alert" size={18} className="mt-0.5 shrink-0" />
      <div className="min-w-0">
      <p>{message}</p>
      {retry && (
        <Button variant="secondary" small className="mt-3" onClick={retry}>
          Try again
        </Button>
      )}
      </div>
    </div>
  );
}

export function Empty({ children, icon = 'inbox' }: { children: ReactNode; icon?: IconName }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface px-4 py-12 text-center text-sm text-text-muted">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-subtle text-primary"><Icon name={icon} size={22} /></span>
      <div className="max-w-sm">{children}</div>
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: Tone; children: ReactNode }) {
  return <div className={`rounded-lg border border-current/10 px-4 py-3 text-sm leading-relaxed ${tones[tone]}`}>{children}</div>;
}

const fieldCls = 'w-full min-h-10 rounded-md border border-border-strong bg-surface px-3 py-2 text-sm shadow-xs transition-[border-color,box-shadow] duration-100 placeholder:text-text-muted/70 hover:border-text-muted/50 focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary/15 disabled:cursor-not-allowed disabled:bg-background disabled:text-text-muted';

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-text">{label}</label>
      {children(id)}
      {hint && !error && <p className="mt-1 text-xs text-text-muted">{hint}</p>}
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={`${fieldCls} ${p.className ?? ''}`} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={`${fieldCls} ${p.className ?? ''}`} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={3} {...p} className={`${fieldCls} ${p.className ?? ''}`} />;

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="animate-fade fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#1d2320]/45 p-4 pt-[8vh] backdrop-blur-[1.5px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`animate-pop w-full ${wide ? 'max-w-2xl' : 'max-w-[28rem]'} rounded-xl border border-border bg-surface shadow-[0_12px_32px_rgb(29_35_32/0.18)]`}>
        <header className="flex items-center justify-between gap-3 border-b border-border py-3 pr-3 pl-5">
          <h2 className="text-base font-semibold">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-background hover:text-text"><Icon name="x" size={18} /></button>
        </header>
        <div className="max-h-[75vh] overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export interface Column<T> {
  header: string;
  cell: (row: T) => ReactNode;
  align?: 'right';
}

export function DataTable<T>({ rows, columns, rowKey, onRowClick, empty }: { rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string; onRowClick?: (row: T) => void; empty: ReactNode }) {
  if (rows.length === 0) return <Empty>{empty}</Empty>;
  return (
    <>
    <ul className="space-y-2 md:hidden">
      {rows.map((row) => (
        <li key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined} className={`rounded-lg border border-border bg-surface p-4 shadow-card ${onRowClick ? 'cursor-pointer active:bg-primary-subtle/50' : ''}`}>
          <dl className="grid grid-cols-[minmax(0,7.5rem)_1fr] gap-x-3 gap-y-2 text-sm">
            {columns.map((c, i) => (
              c.header ? (
                <div key={c.header} className="contents">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-text-muted">{c.header}</dt>
                  <dd className="min-w-0 break-words">{c.cell(row)}</dd>
                </div>
              ) : <dd key={`action-${i}`} className="col-span-2 pt-1">{c.cell(row)}</dd>
            ))}
          </dl>
        </li>
      ))}
    </ul>
    <div className="hidden overflow-x-auto rounded-lg border border-border bg-surface shadow-card md:block">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 border-b border-border bg-background text-xs uppercase tracking-wide text-text-muted">
          <tr>
            {columns.map((c) => (
              <th key={c.header || 'actions'} className={`whitespace-nowrap px-4 py-3 font-semibold ${c.align === 'right' ? 'text-right' : ''}`}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined} className={`transition-colors ${onRowClick ? 'cursor-pointer hover:bg-primary-subtle/60' : 'hover:bg-background'}`}>
              {columns.map((c) => (
                <td key={c.header || 'actions'} className={`px-4 py-3 align-top ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>{c.cell(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

export function KeyValues({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs font-semibold uppercase tracking-wide text-text-muted">{k}</dt>
          <dd className="mt-0.5 text-sm">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function LoadMore({ hasMore, loading, onClick }: { hasMore: boolean; loading: boolean; onClick: () => void }) {
  if (!hasMore) return null;
  return (
    <div className="mt-4 text-center">
      <Button variant="secondary" onClick={onClick} loading={loading}>{loading ? 'Loading…' : 'Load more'}</Button>
    </div>
  );
}
