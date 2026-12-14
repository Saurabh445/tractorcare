'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { hoursText, num, OTHER_GREY, type UsageOverview } from '@/lib/usage';

export type DistributionMode = 'tractors' | 'brands' | 'ranges';

/** The width of a container, kept up to date (charts draw to it). */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e!.contentRect.width)));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Round axis steps: 1, 2, 2.5, 5 x 10^n. */
export function niceTicks(max: number, count = 6): number[] {
  if (!(max > 0)) return [0];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(Math.round(v * 100) / 100);
  if (out[out.length - 1]! < max) out.push(out[out.length - 1]! + step);
  return out;
}

export const compact = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}k` : v.toLocaleString('en-IN'));


export function Tip({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div role="tooltip" className="pointer-events-none absolute z-10 w-max max-w-[260px] rounded-md border border-border bg-surface px-3 py-2 text-xs shadow-[0_6px_18px_rgb(29_35_32/0.14)]" style={{ left: x + 14, top: y + 12 }}>
      {children}
    </div>
  );
}

/** A legend; with `active`, that entry is emphasised and the others recede (the brand of the hovered tractor). */
export function Legend({ items, active }: { items: { key: string; label: string; colour: string; hollow?: boolean }[]; active?: string | null }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-text-muted" aria-label="Legend">
      {items.map((i) => (
        <li key={i.key} className={`inline-flex items-center gap-1.5 rounded px-1 transition-opacity duration-150 ${active && active !== i.key ? 'opacity-40' : ''} ${active === i.key ? 'bg-background font-semibold' : ''}`}>
          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={i.hollow ? { border: `2px solid ${i.colour}` } : { background: i.colour }} />
          <span className="text-text">{i.label}</span>
        </li>
      ))}
    </ul>
  );
}

/** A chart card body with a "View as table" switch (every chart has one: some brand colours are low-contrast). */
export function ChartOrTable({ chart, table, empty, isEmpty, label }: { chart: ReactNode; table: ReactNode; empty: ReactNode; isEmpty: boolean; label: string }) {
  const [asTable, setAsTable] = useState(false);
  if (isEmpty) return <p className="py-8 text-center text-sm text-text-muted">{empty}</p>;
  return (
    <div>
      <div className="mb-2 flex justify-end">
        <Button variant="ghost" small onClick={() => setAsTable(!asTable)} aria-pressed={asTable} aria-label={`${asTable ? 'Show chart' : 'View as table'}: ${label}`}>
          {asTable ? 'Show chart' : 'View as table'}
        </Button>
      </div>
      {asTable ? <div className="overflow-x-auto">{table}</div> : chart}
    </div>
  );
}

export function SimpleTable({ head, rows, align }: { head: string[]; rows: ReactNode[][]; align?: ('l' | 'r')[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-text-muted">
          {head.map((h, i) => <th key={h} className={`px-2 py-1.5 font-semibold ${align?.[i] === 'r' ? 'text-right' : ''}`}>{h}</th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {rows.map((r, ri) => (
          <tr key={ri}>{r.map((c, i) => <td key={i} className={`px-2 py-1.5 ${align?.[i] === 'r' ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{c}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

// ------------------------------------------------------------------------------------- horizontal bars (generic)

/** Horizontal bars with the value written at the end: one measure, one axis. */
export function HBars({ rows, valueLabel, colour = 'var(--color-primary)', format = num, onClick }: { rows: { key: string; label: string; value: number; hint?: string; colour?: string }[]; valueLabel: string; colour?: string; format?: (n: number) => string; onClick?: (key: string) => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2" aria-label={valueLabel}>
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[minmax(7rem,11rem)_1fr_auto] items-center gap-3 text-sm" onMouseEnter={() => setHover(r.key)} onMouseLeave={() => setHover(null)}>
          <span className="truncate text-text" title={r.label}>{r.label}</span>
          <button type="button" disabled={!onClick} onClick={() => onClick?.(r.key)} className="relative h-5 w-full rounded-[3px] bg-background disabled:cursor-default" aria-label={`${r.label}: ${format(r.value)} ${valueLabel}`}>
            <span className="absolute inset-y-0 left-0 rounded-r-[4px]" style={{ width: `${(r.value / max) * 100}%`, background: r.colour ?? colour, opacity: hover && hover !== r.key ? 0.55 : 1 }} />
          </button>
          <span className="w-24 text-right tabular-nums text-text">{format(r.value)}{r.hint && <span className="block text-xs text-text-muted">{r.hint}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

// -------------------------------------------------------------------------------------------- stacked range bars

/** Tractors per engine-hour range, each bar split by brand (2px gaps between segments). Click a bar to filter to it. */
export function RangeBars({ data, colourOf, brandLabel, onPick }: { data: UsageOverview; colourOf: (k: string) => string; brandLabel: (k: string) => string; onPick?: (min: number, max: number | null) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ x: number; y: number; i: number } | null>(null);
  const height = 260;
  const pad = { left: 36, right: 8, top: 16, bottom: 42 };
  const max = Math.max(1, ...data.ranges.map((r) => r.total));
  const ticks = niceTicks(max, 4).filter((t) => Number.isInteger(t));
  const top = ticks[ticks.length - 1]!;
  const plotW = Math.max(100, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const band = plotW / data.ranges.length;
  const barW = Math.min(56, band * 0.62);
  const y = (v: number) => pad.top + plotH - (v / top) * plotH;
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Tractors in each engine-hour range, split by brand">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={pad.left + plotW} y1={y(t)} y2={y(t)} stroke="var(--color-border)" />
              <text x={pad.left - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--color-text-muted)">{t}</text>
            </g>
          ))}
          {data.ranges.map((r, i) => {
            const cx = pad.left + band * i + band / 2;
            let acc = 0;
            const segs = data.brandOrder.filter((k) => r.byBrand[k]).map((k) => ({ k, n: r.byBrand[k]! }));
            return (
              <g key={r.label} className={onPick ? 'cursor-pointer' : ''} onClick={() => onPick?.(r.min, r.max)} onMouseEnter={() => setHover({ x: cx, y: y(r.total), i })}>
                <rect x={cx - band / 2} y={pad.top} width={band} height={plotH} fill="transparent" />
                {segs.map((s, si) => {
                  const y0 = y(acc);
                  acc += s.n;
                  const y1 = y(acc);
                  const last = si === segs.length - 1;
                  const h = Math.max(1, y0 - y1 - (last ? 0 : 2));
                  return <rect key={s.k} x={cx - barW / 2} y={y1 + (last ? 0 : 2)} width={barW} height={h} rx={last ? 4 : 0} fill={colourOf(s.k)} />;
                })}
                {r.total > 0 && <text x={cx} y={y(r.total) - 6} textAnchor="middle" fontSize={12} fill="var(--color-text)">{r.total}</text>}
                <text x={cx} y={height - pad.bottom + 18} textAnchor="middle" fontSize={12} fill="var(--color-text-muted)">{r.label}</text>
              </g>
            );
          })}
          <line x1={pad.left} x2={pad.left + plotW} y1={y(0)} y2={y(0)} stroke="var(--color-border-strong)" />
          <text x={pad.left + plotW} y={height - 4} textAnchor="end" fontSize={12} fill="var(--color-text-muted)">Engine hours</text>
        </svg>
      )}
      {hover && (() => {
        const r = data.ranges[hover.i]!;
        return (
          <Tip x={hover.x} y={hover.y}>
            <p className="font-semibold">{r.label} hours: {r.total} tractor{r.total === 1 ? '' : 's'}</p>
            {data.brandOrder.filter((k) => r.byBrand[k]).map((k) => (
              <p key={k} className="flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-full" style={{ background: colourOf(k) }} />{brandLabel(k)}: {r.byBrand[k]}</p>
            ))}
            {onPick && <p className="mt-1 text-text-muted">Click to filter to this range</p>}
          </Tip>
        );
      })()}
    </div>
  );
}

// -------------------------------------------------------------------------------------------------- column bars

/** Vertical bars over time or categories, one measure. */
export function ColumnBars({ rows, valueLabel, colour = 'var(--color-primary)', height = 220, format = num }: { rows: { key: string; label: string; value: number; tip?: ReactNode }[]; valueLabel: string; colour?: string; height?: number; format?: (n: number) => string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ x: number; y: number; i: number } | null>(null);
  const pad = { left: 44, right: 8, top: 14, bottom: 40 };
  const max = Math.max(1, ...rows.map((r) => r.value));
  const ticks = niceTicks(max, 4);
  const top = ticks[ticks.length - 1]!;
  const plotW = Math.max(60, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const band = plotW / Math.max(1, rows.length);
  const barW = Math.max(3, Math.min(40, band - 2));
  const y = (v: number) => pad.top + plotH - (v / top) * plotH;
  const every = Math.ceil(rows.length / Math.max(1, Math.floor(plotW / 64)));
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={valueLabel}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={pad.left + plotW} y1={y(t)} y2={y(t)} stroke="var(--color-border)" />
              <text x={pad.left - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill="var(--color-text-muted)">{compact(t)}</text>
            </g>
          ))}
          {rows.map((r, i) => {
            const cx = pad.left + band * i + band / 2;
            return (
              <g key={r.key} onMouseEnter={() => setHover({ x: cx, y: y(r.value), i })}>
                <rect x={cx - band / 2} y={pad.top} width={band} height={plotH} fill="transparent" />
                {r.value > 0 && <rect x={cx - barW / 2} y={y(r.value)} width={barW} height={Math.max(1, y(0) - y(r.value))} rx={Math.min(4, barW / 2)} fill={colour} opacity={hover && hover.i !== i ? 0.6 : 1} />}
                {i % every === 0 && <text x={cx} y={height - pad.bottom + 18} textAnchor="middle" fontSize={11} fill="var(--color-text-muted)">{r.label}</text>}
              </g>
            );
          })}
          <line x1={pad.left} x2={pad.left + plotW} y1={y(0)} y2={y(0)} stroke="var(--color-border-strong)" />
        </svg>
      )}
      {hover && rows[hover.i] && (
        <Tip x={hover.x} y={hover.y}>
          <p className="font-semibold">{rows[hover.i]!.label}</p>
          {rows[hover.i]!.tip ?? <p>{format(rows[hover.i]!.value)} {valueLabel}</p>}
        </Tip>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- scatter (2 numbers)

/** Each tractor at (engine hours, a count): service history against hours. */
export function CountScatter({ points, yLabel, colourOf, onOpen }: { points: { id: string; brandKey: string; brand: string; model: string; hours: number; y: number }[]; yLabel: string; colourOf: (k: string) => string; onOpen?: (id: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ x: number; y: number; i: number } | null>(null);
  const height = 240;
  const pad = { left: 40, right: 12, top: 12, bottom: 36 };
  const xt = niceTicks(Math.max(1, ...points.map((p) => p.hours)));
  const yt = niceTicks(Math.max(1, ...points.map((p) => p.y)), 4).filter((t) => Number.isInteger(t));
  const xTop = xt[xt.length - 1]!;
  const yTop = yt[yt.length - 1]!;
  const plotW = Math.max(60, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const X = (v: number) => pad.left + (v / xTop) * plotW;
  const Y = (v: number) => pad.top + plotH - (v / yTop) * plotH;
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={`${yLabel} against engine hours, one dot per tractor`}>
          {yt.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={pad.left + plotW} y1={Y(t)} y2={Y(t)} stroke="var(--color-border)" />
              <text x={pad.left - 8} y={Y(t) + 4} textAnchor="end" fontSize={12} fill="var(--color-text-muted)">{t}</text>
            </g>
          ))}
          {xt.map((t) => <text key={t} x={X(t)} y={height - pad.bottom + 18} textAnchor="middle" fontSize={12} fill="var(--color-text-muted)">{compact(t)}</text>)}
          <text x={pad.left + plotW} y={height - 2} textAnchor="end" fontSize={12} fill="var(--color-text-muted)">Engine hours</text>
          {points.map((p, i) => (
            <circle key={p.id} cx={X(p.hours)} cy={Y(p.y)} r={hover?.i === i ? 7 : 5} fill={colourOf(p.brandKey)} stroke="var(--color-surface)" strokeWidth={2}
              className={onOpen ? 'cursor-pointer' : ''} onClick={() => onOpen?.(p.id)} onMouseEnter={() => setHover({ x: X(p.hours), y: Y(p.y), i })} />
          ))}
          <line x1={pad.left} x2={pad.left + plotW} y1={Y(0)} y2={Y(0)} stroke="var(--color-border-strong)" />
        </svg>
      )}
      {hover && points[hover.i] && (
        <Tip x={hover.x} y={hover.y}>
          <p className="font-semibold">{points[hover.i]!.brand} {points[hover.i]!.model}</p>
          <p>{hoursText(points[hover.i]!.hours)} · {points[hover.i]!.y} {yLabel.toLowerCase()}</p>
        </Tip>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------- hour-reading timeline

/** One tractor's readings over calendar time. Counted readings are joined by a line; corrected / withdrawn ones are grey rings. */
export function ReadingTimeline({ readings }: { readings: { id: string; hours: number; at: string; status: string; verification: string; source: string }[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ x: number; y: number; i: number } | null>(null);
  const height = 240;
  const pad = { left: 52, right: 16, top: 14, bottom: 36 };
  const pts = readings.map((r) => ({ ...r, t: Date.parse(r.at) }));
  const t0 = Math.min(...pts.map((p) => p.t));
  const t1 = Math.max(...pts.map((p) => p.t));
  const span = Math.max(t1 - t0, 86_400_000);
  const yt = niceTicks(Math.max(1, ...pts.map((p) => p.hours)), 4);
  const yTop = yt[yt.length - 1]!;
  const plotW = Math.max(60, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const X = (t: number) => pad.left + ((t - t0) / span) * plotW;
  const Y = (v: number) => pad.top + plotH - (v / yTop) * plotH;
  const active = pts.filter((p) => p.status === 'ACTIVE');
  const day = (t: number) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' });
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Recorded engine hours over time">
          {yt.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={pad.left + plotW} y1={Y(t)} y2={Y(t)} stroke="var(--color-border)" />
              <text x={pad.left - 8} y={Y(t) + 4} textAnchor="end" fontSize={12} fill="var(--color-text-muted)">{compact(t)}</text>
            </g>
          ))}
          <text x={pad.left} y={height - 18} fontSize={12} fill="var(--color-text-muted)">{day(t0)}</text>
          {t1 > t0 && <text x={pad.left + plotW} y={height - 18} textAnchor="end" fontSize={12} fill="var(--color-text-muted)">{day(t1)}</text>}
          {active.length > 1 && <polyline fill="none" stroke="var(--color-primary)" strokeWidth={2} points={active.map((p) => `${X(p.t)},${Y(p.hours)}`).join(' ')} />}
          {pts.map((p, i) => {
            const counted = p.status === 'ACTIVE';
            return (
              <circle key={p.id} cx={X(p.t)} cy={Y(p.hours)} r={hover?.i === i ? 7 : 5}
                fill={counted ? (p.verification === 'VERIFIED' ? 'var(--color-primary)' : 'var(--color-surface)') : 'var(--color-surface)'}
                stroke={counted ? 'var(--color-primary)' : OTHER_GREY} strokeWidth={2} strokeDasharray={counted ? undefined : '2 2'}
                onMouseEnter={() => setHover({ x: X(p.t), y: Y(p.hours), i })} />
            );
          })}
        </svg>
      )}
      {hover && pts[hover.i] && (
        <Tip x={hover.x} y={hover.y}>
          <p className="font-semibold">{hoursText(pts[hover.i]!.hours)}</p>
          <p>{new Date(pts[hover.i]!.t).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>
          <p className="text-text-muted">{pts[hover.i]!.status === 'ACTIVE' ? (pts[hover.i]!.verification === 'VERIFIED' ? 'Verified' : 'Unverified') : pts[hover.i]!.status === 'CORRECTED' ? 'Corrected (not counted)' : 'Withdrawn (not counted)'}</p>
        </Tip>
      )}
    </div>
  );
}
