'use client';

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { compact, niceTicks, useWidth } from '@/components/usage-charts';
import { hoursText, type PeriodBasis, type Stats, type UsageOverview, type UsagePoint } from '@/lib/usage';

const ROW = 44;
const PAD = { left: 132, right: 56, top: 28, bottom: 36 };
const TIP_W = 264;

/** A stable small offset from an id, so a tractor's dot never jumps between renders. */
function jitter(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return ((Math.abs(h) % 1000) / 1000) * 2 - 1;
}
const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const dateText = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

interface Dot { p: UsagePoint; cx: number; cy: number; colour: string }

/**
 * The dots, drawn once. Hover never re-renders them (that would redraw thousands of circles on every mouse move): the
 * hovered dot is lifted with a CSS class set directly on its element, and a copy is drawn on top so it sits above its
 * neighbours. Selected tractors carry a dark ring.
 */
const Dots = memo(function Dots({ dots, selected, interactive }: { dots: Dot[]; selected?: ReadonlySet<string>; interactive: boolean }) {
  return (
    <>
      {dots.map(({ p, cx, cy, colour }) => {
        const picked = selected?.has(p.id);
        return (
          <circle
            key={p.id}
            data-id={p.id}
            className="tm-dot"
            cx={cx}
            cy={cy}
            r={5.5}
            fill={p.stale ? 'var(--color-surface)' : colour}
            stroke={picked ? 'var(--color-text)' : p.stale ? colour : 'var(--color-surface)'}
            strokeWidth={picked ? 2.5 : 2}
            tabIndex={interactive ? 0 : -1}
            role={interactive ? 'button' : undefined}
            aria-label={`${p.brand} ${p.model}, ${hoursText(p.hours)}${p.owner ? `, ${p.owner}` : ''}${picked ? ', selected' : ''}`}
          />
        );
      })}
    </>
  );
});

/** A floating panel that measures itself and stays inside the chart (flips left of the point, then clamps vertically). */
function FloatTip({ x, y, width, height, children, pinned }: { x: number; y: number; width: number; height: number; children: ReactNode; pinned?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(120);
  useLayoutEffect(() => {
    if (ref.current) setH(ref.current.offsetHeight);
  }, [children]);
  const left = x + 18 + TIP_W <= width ? x + 18 : Math.max(0, x - 18 - TIP_W);
  const top = Math.min(Math.max(0, y - h / 2), Math.max(0, height - h));
  return (
    <div
      ref={ref}
      role="tooltip"
      className={`tm-tip absolute z-20 rounded-lg border border-border bg-surface px-3.5 py-3 text-xs shadow-[0_10px_28px_rgb(23_75_50/0.18)] ${pinned ? '' : 'pointer-events-none'}`}
      style={{ left, top, width: TIP_W }}
    >
      {children}
    </div>
  );
}

function PointTip({ p, basis, touch, canOpen }: { p: UsagePoint; basis?: PeriodBasis | null; touch: boolean; canOpen: boolean }) {
  const hoursLabel = basis === 'reading' ? 'Latest reading in the period' : basis === 'updated' ? 'Latest update in the period' : basis === 'not_updated' ? 'Last reading before the period ended' : 'Current engine hours';
  const rows: [string, ReactNode][] = [
    ['Horsepower', p.hp !== null ? `${p.hp} HP` : 'Not known'],
    [hoursLabel, <strong key="h" className="text-text">{hoursText(p.hours)}</strong>],
    ...(p.owner !== undefined ? ([['Customer', p.owner], ['Registration', p.registration ?? 'Not given']] as [string, ReactNode][]) : []),
    ['Hour meter updated', p.hoursAt ? `${dateText(p.hoursAt)}${p.stale ? ' (out of date)' : ''}` : 'Date not known'],
    ...(p.owner !== undefined ? ([['Location', p.place ?? 'Not given']] as [string, ReactNode][]) : []),
  ];
  return (
    <>
      <p className="text-[13px] font-semibold leading-snug text-text">{p.brand} {p.model}</p>
      {p.variant && <p className="text-text-muted">{p.variant}</p>}
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-text-muted">{k}</dt>
            <dd className="text-right text-text">{v}</dd>
          </div>
        ))}
      </dl>
      {(p.flagged || p.verified) && <p className="mt-2 text-text-muted">{p.verified ? 'Latest reading verified' : 'A reading awaits review'}</p>}
      {canOpen && <p className="mt-2 border-t border-border pt-2 font-semibold text-primary">{touch ? 'Tap again to open the details' : 'Click to open the details'}</p>}
    </>
  );
}

/**
 * Engine hours on the horizontal axis, one row per brand. "tractors": each tractor is a dot (hollow when its reading is
 * out of date); "brands": the spread of each brand (lowest, middle half, median, highest). The range boundaries from the
 * settings are faint guides, so ranges can be read straight off the chart.
 */
export function HoursDistribution({ data, mode, colourOf, brandLabel, onOpen, onHoverBrand, selected }: {
  data: UsageOverview;
  mode: 'tractors' | 'brands';
  colourOf: (k: string) => string;
  brandLabel: (k: string) => string;
  onOpen?: (id: string) => void;
  onHoverBrand?: (key: string | null) => void;
  selected?: ReadonlySet<string>;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const svg = useRef<SVGSVGElement>(null);
  const [hot, setHot] = useState<{ id: string; pinned: boolean } | null>(null);
  const [boxTip, setBoxTip] = useState<{ x: number; y: number; body: ReactNode } | null>(null);
  const pointer = useRef<string>('mouse');
  const rows = data.brands.filter((b) => b.withHours > 0);
  const maxHours = Math.max(1, ...rows.map((r) => r.max ?? 0));
  const ticks = niceTicks(maxHours);
  const top = ticks[ticks.length - 1]!;
  const plotW = Math.max(100, width - PAD.left - PAD.right);
  const x = (h: number) => PAD.left + (h / top) * plotW;
  const height = PAD.top + rows.length * ROW + PAD.bottom;
  const guides = data.settings.hourRanges.filter((b) => b < top);

  const dots = useMemo(() => {
    const rowOf = new Map(rows.map((r, i) => [r.key, i]));
    const out: Dot[] = [];
    for (const p of data.points) {
      const i = rowOf.get(p.brandKey);
      if (i === undefined) continue;
      const cy = PAD.top + i * ROW + ROW / 2 + jitter(p.id) * (ROW / 2 - 10);
      out.push({ p, cx: PAD.left + (p.hours / top) * plotW, cy, colour: colourOf(p.brandKey) });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.points, data.brands, top, plotW, colourOf]);
  const byId = useMemo(() => new Map(dots.map((d) => [d.p.id, d])), [dots]);
  const hotDot = hot ? byId.get(hot.id) : undefined;

  // Lift the hovered dot (and let the previous one settle back) without re-rendering the layer.
  useEffect(() => {
    const el = hot ? svg.current?.querySelector(`[data-id="${hot.id}"]`) : null;
    el?.classList.add('is-hot');
    onHoverBrand?.(hot ? (byId.get(hot.id)?.p.brandKey ?? null) : null);
    return () => el?.classList.remove('is-hot');
  }, [hot, byId, onHoverBrand]);

  // A tap elsewhere on the page closes a pinned (touch) tooltip.
  useEffect(() => {
    if (!hot?.pinned) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('[data-id], .tm-tip')) setHot(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [hot]);

  const idOf = (e: { target: EventTarget }) => (e.target as Element).getAttribute?.('data-id') ?? null;
  const label = mode === 'tractors' ? `Engine hours of ${data.points.length} tractors, one row per brand` : `Spread of engine hours by brand for ${rows.length} brands`;

  return (
    <div ref={ref} className="relative" onMouseLeave={() => { setBoxTip(null); if (!hot?.pinned) setHot(null); }}>
      {width > 0 && (
        <svg ref={svg} width={width} height={height} role="img" aria-label={label} className="block select-none">
          {guides.map((g) => (
            <g key={g}>
              <line x1={x(g)} x2={x(g)} y1={PAD.top - 6} y2={height - PAD.bottom} stroke="var(--color-border-strong)" strokeDasharray="3 4" />
              <text x={x(g)} y={PAD.top - 12} textAnchor="middle" fontSize={11} fill="var(--color-text-muted)">{compact(g)}</text>
            </g>
          ))}
          <line x1={PAD.left} x2={PAD.left + plotW} y1={height - PAD.bottom} y2={height - PAD.bottom} stroke="var(--color-border-strong)" />
          {ticks.map((t) => <text key={t} x={x(t)} y={height - PAD.bottom + 18} textAnchor="middle" fontSize={12} fill="var(--color-text-muted)">{compact(t)}</text>)}
          <text x={PAD.left + plotW} y={height - 2} textAnchor="end" fontSize={12} fill="var(--color-text-muted)">Engine hours</text>

          {rows.map((b, i) => {
            const cy = PAD.top + i * ROW + ROW / 2;
            const faded = hotDot && hotDot.p.brandKey !== b.key;
            return (
              <g key={b.key} opacity={faded ? 0.55 : 1} style={{ transition: 'opacity 160ms' }}>
                <line x1={PAD.left} x2={PAD.left + plotW} y1={cy} y2={cy} stroke="var(--color-border)" />
                <text x={PAD.left - 10} y={cy + 4} textAnchor="end" fontSize={13} fill="var(--color-text)" fontWeight={hotDot?.p.brandKey === b.key ? 600 : 400}>{truncate(brandLabel(b.key), 17)}</text>
                <text x={PAD.left + plotW + 8} y={cy + 4} fontSize={12} fill="var(--color-text-muted)">n {b.withHours}</text>
                {mode === 'brands' && <BoxRow s={b} cy={cy} x={x} colour={colourOf(b.key)} onHover={(body) => setBoxTip(body ? { x: x(b.median ?? 0), y: cy, body } : null)} />}
              </g>
            );
          })}

          {mode === 'tractors' && (
            <g
              onPointerDown={(e) => { pointer.current = e.pointerType; }}
              onPointerOver={(e) => { const id = idOf(e); if (id && e.pointerType !== 'touch') setHot({ id, pinned: false }); }}
              onPointerOut={(e) => { if (e.pointerType !== 'touch' && idOf(e)) setHot((h) => (h?.pinned ? h : null)); }}
              onFocus={(e) => { const id = idOf(e); if (id) setHot({ id, pinned: false }); }}
              onBlur={() => setHot((h) => (h?.pinned ? h : null))}
              onClick={(e) => {
                const id = idOf(e);
                if (!id) return;
                // Touch: the first tap shows the details card, a second tap on the same tractor opens it.
                if (pointer.current === 'touch') {
                  if (hot?.id === id && hot.pinned) onOpen?.(id);
                  else setHot({ id, pinned: true });
                } else onOpen?.(id);
              }}
              onKeyDown={(e) => { const id = idOf(e); if (id && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen?.(id); } }}
              className={onOpen ? 'cursor-pointer' : ''}
            >
              <Dots dots={dots} selected={selected} interactive={Boolean(onOpen)} />
              {hotDot && (
                <circle
                  className="tm-dot-top"
                  cx={hotDot.cx}
                  cy={hotDot.cy}
                  r={5.5}
                  fill={hotDot.p.stale ? 'var(--color-surface)' : hotDot.colour}
                  stroke={hotDot.p.stale ? hotDot.colour : 'var(--color-surface)'}
                  strokeWidth={2}
                  pointerEvents="none"
                />
              )}
            </g>
          )}
        </svg>
      )}
      {hotDot && (
        <FloatTip x={hotDot.cx} y={hotDot.cy} width={width} height={height} pinned={hot?.pinned}>
          <PointTip p={hotDot.p} basis={data.period?.basis} touch={pointer.current === 'touch'} canOpen={Boolean(onOpen)} />
        </FloatTip>
      )}
      {boxTip && <FloatTip x={boxTip.x} y={boxTip.y} width={width} height={height}>{boxTip.body}</FloatTip>}
    </div>
  );
}

function BoxRow({ s, cy, x, colour, onHover }: { s: Stats; cy: number; x: (h: number) => number; colour: string; onHover: (body: ReactNode | null) => void }) {
  if (s.min === null || s.max === null || s.q1 === null || s.q3 === null || s.median === null) return null;
  const tip = (
    <div className="space-y-0.5">
      <p className="text-[13px] font-semibold text-text">{s.label}</p>
      <p className="text-text-muted">{s.withHours} with hours of {s.tractors}</p>
      <p>Lowest {hoursText(s.min)} · highest {hoursText(s.max)}</p>
      <p>Middle half {hoursText(s.q1)} – {hoursText(s.q3)}</p>
      <p>Median {hoursText(s.median)} · average {hoursText(s.mean)}</p>
    </div>
  );
  const boxW = Math.max(3, x(s.q3) - x(s.q1));
  return (
    <g onMouseEnter={() => onHover(tip)} onMouseLeave={() => onHover(null)}>
      <rect x={x(s.min) - 6} y={cy - 16} width={x(s.max) - x(s.min) + 12} height={32} fill="transparent" />
      <line x1={x(s.min)} x2={x(s.max)} y1={cy} y2={cy} stroke={colour} strokeWidth={2} />
      <line x1={x(s.min)} x2={x(s.min)} y1={cy - 6} y2={cy + 6} stroke={colour} strokeWidth={2} />
      <line x1={x(s.max)} x2={x(s.max)} y1={cy - 6} y2={cy + 6} stroke={colour} strokeWidth={2} />
      <rect x={x(s.q1)} y={cy - 9} width={boxW} height={18} rx={4} fill={colour} fillOpacity={0.22} stroke={colour} strokeWidth={2} />
      <line x1={x(s.median)} x2={x(s.median)} y1={cy - 11} y2={cy + 11} stroke="var(--color-text)" strokeWidth={2.5} />
    </g>
  );
}
