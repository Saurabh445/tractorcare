'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { api, qs, type Paged } from '@/lib/api';
import { sourceText, type Source, type Tier, type Verification } from '@/lib/intelligence';
import type { Tone } from '@/lib/format';
import { useAction } from '@/components/hooks';
import { Badge, Button, Field, Input, Modal, Notice, Textarea } from '@/components/ui';

const TABS = [
  { href: '/intelligence', label: 'Overview', exact: true },
  { href: '/intelligence/models', label: 'Models' },
  { href: '/intelligence/series', label: 'Series' },
  { href: '/intelligence/filters', label: 'Filters & parts' },
  { href: '/intelligence/fluids', label: 'Oil & coolant' },
  { href: '/intelligence/schedules', label: 'Service intervals' },
  { href: '/intelligence/unmapped', label: 'Unmatched models' },
  { href: '/intelligence/imports', label: 'Imports' },
];

export function IntelNav() {
  const path = usePathname();
  return (
    <nav aria-label="Tractor Intelligence" className="mb-6 flex flex-wrap gap-1 border-b border-border">
      {TABS.map((t) => {
        const active = t.exact ? path === t.href : path.startsWith(t.href);
        return (
          <Link key={t.href} href={t.href} aria-current={active ? 'page' : undefined} className={`-mb-px rounded-t-md border-b-2 px-3 py-2 text-sm font-medium ${active ? 'border-brand text-on-brand-subtle' : 'border-transparent text-text-muted hover:text-text'}`}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

const verTone: Record<Verification, Tone> = { VERIFIED: 'success', NEEDS_REVIEW: 'warning', UNVERIFIED: 'neutral' };
const verLabel: Record<Verification, string> = { VERIFIED: 'Verified', NEEDS_REVIEW: 'Needs review', UNVERIFIED: 'Not verified' };
export const VerificationBadge = ({ status }: { status: Verification }) => <Badge tone={verTone[status]}>{verLabel[status]}</Badge>;

const tierTone: Record<Tier, Tone> = { EXACT: 'success', FAMILY: 'warning', GROUP: 'warning', UNMATCHED: 'danger' };
const tierLabel: Record<Tier, string> = { EXACT: 'Exact', FAMILY: 'Similar name', GROUP: 'Group', UNMATCHED: 'Not in catalogue' };
export const TierBadge = ({ tier }: { tier: Tier }) => <Badge tone={tierTone[tier]}>{tierLabel[tier]}</Badge>;

/** Where a record was read from: worksheet and row, with the file as a tooltip, or written out in full (`full`) on detail views. */
export const SourceNote = ({ source, full = false }: { source: Source; full?: boolean }) =>
  source.file || source.sheet ? (
    <span title={source.file ?? undefined} className="text-xs text-text-muted">
      {full && source.file ? `${source.file} · ${sourceText(source)}` : sourceText(source)}
    </span>
  ) : (
    <span className="text-xs text-text-muted">Entered by hand</span>
  );

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** A page-numbered list. Changing any filter goes back to page 1; the previous page stays on screen while the next loads. */
export function usePage<T>(key: string, path: string, params: Record<string, string | number | boolean | undefined>, pageSize = 25) {
  const [page, setPage] = useState(1);
  const sig = JSON.stringify(params);
  useEffect(() => setPage(1), [sig]);
  const q = useQuery({ queryKey: [key, params, page], queryFn: () => api.get<Paged<T>>(`${path}${qs({ ...params, page, pageSize })}`), placeholderData: keepPreviousData });
  return { ...q, page, setPage, pageSize };
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-text-muted">
      <span data-testid="pager-summary">{total === 0 ? 'Nothing found' : `Showing ${from}–${to} of ${total}`}</span>
      <div className="flex items-center gap-2">
        <Button small variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <span>Page {page} of {pages}</span>
        <Button small variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

/** Marks a record as checked against the manufacturer's documents. A note saying what it was checked against is required. */
export function VerifyDialog({ kind, id, title, onClose, invalidate }: { kind: string; id: string; title: string; onClose: () => void; invalidate: string[] }) {
  const [note, setNote] = useState('');
  const run = useAction((n: string) => api.post(`admin/intelligence/${kind}/${id}/verify`, { note: n }), invalidate);
  const ok = note.trim().length >= 5;
  return (
    <Modal title={`Mark as verified: ${title}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ok) run.mutate(note.trim(), { onSuccess: onClose }); }}>
        <p className="text-sm text-text-muted">Only do this after checking every figure against the manufacturer&apos;s own manual or parts catalogue for this exact model. Once verified, an import will never change it.</p>
        <Field label="What was it checked against?" hint="For example: Mahindra 575 DI XP Plus operator manual, page 14. Recorded with your name and the date.">{(fid) => <Textarea id={fid} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />}</Field>
        {run.isError && <Notice tone="danger">{run.error.message}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Back</Button>
          <Button type="submit" disabled={!ok || run.isPending}>{run.isPending ? 'Saving…' : 'Mark as verified'}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Verify / take back to review, for a signed-in admin who can write the catalogue. */
export function VerifyControls({ kind, id, status, title, invalidate, canWrite }: { kind: string; id: string; status: Verification; title: string; invalidate: string[]; canWrite: boolean }) {
  const [open, setOpen] = useState(false);
  const back = useAction(() => api.post(`admin/intelligence/${kind}/${id}/unverify`, {}), invalidate);
  if (!canWrite) return null;
  return (
    <>
      {status === 'VERIFIED' ? (
        <Button small variant="secondary" disabled={back.isPending} onClick={() => back.mutate(undefined)}>Back to review</Button>
      ) : (
        <Button small variant="secondary" onClick={() => setOpen(true)}>Verify…</Button>
      )}
      {open && <VerifyDialog kind={kind} id={id} title={title} invalidate={invalidate} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Search the catalogue for one model (used when linking an unmatched name and adding a model to a part). */
export function ModelPicker({ onPick, brandId }: { onPick: (m: { id: string; name: string; brand: string }) => void; brandId?: string | null }) {
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const res = useQuery({ queryKey: ['model-picker', q, brandId], queryFn: () => api.get<Paged<{ id: string; name: string; brand: { name: string }; series: { name: string } | null }>>(`admin/intelligence/models${qs({ q, brandId: brandId ?? undefined, pageSize: 8 })}`), enabled: q.trim().length >= 2 });
  return (
    <div className="space-y-2">
      <Input aria-label="Search for a model" placeholder="Type at least two letters of the model or brand" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {(res.data?.items ?? []).map((m) => (
          <li key={m.id}><button type="button" className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-primary-subtle/40" onClick={() => onPick({ id: m.id, name: m.name, brand: m.brand.name })}><span><strong>{m.name}</strong> <span className="text-text-muted">{m.brand.name}{m.series ? ` · ${m.series.name}` : ''}</span></span><span className="text-xs font-semibold text-primary">Choose</span></button></li>
        ))}
        {res.data && res.data.items.length === 0 && <li className="px-3 py-3 text-sm text-text-muted">No model matches. Add it under Models first.</li>}
        {!res.data && <li className="px-3 py-3 text-sm text-text-muted">{q.trim().length >= 2 ? 'Searching…' : 'Results appear here.'}</li>}
      </ul>
    </div>
  );
}

export const Toolbar = ({ children }: { children: ReactNode }) => <div className="mb-4 flex flex-wrap items-end gap-3">{children}</div>;
