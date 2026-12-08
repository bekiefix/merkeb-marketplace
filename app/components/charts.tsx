// Small, dependency-free charts for the analytics pages (SVG + HTML).
// Rules followed: thin marks (2px lines, ≤24px bars with a 4px rounded end),
// hairline grid, text never in the data colour, a hover tooltip on every
// chart, a legend when there are two series, and a "Show as table" view.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

// Validated palette (blue, orange, aqua — slots 1–3 of the reference palette).
export const SERIES = ["#257de0", "#f47230", "#00b894"] as const;
const GRID = "#e5e7eb";
const AXIS_TEXT = "#64748b";

export function Card({ title, subtitle, children, actions, className = "" }: { title: string; subtitle?: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`break-inside-avoid rounded-2xl border border-brand-100 bg-white p-4 sm:p-5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-bold text-ink">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** A number with its change versus the previous period. */
export function StatTile({ label, value, delta, upIsGood = true, hint }: { label: string; value: string; delta?: number | null; upIsGood?: boolean; hint?: string }) {
  const has = delta !== null && delta !== undefined;
  const up = has && delta! > 0;
  const flat = has && delta === 0;
  const good = flat ? null : up === upIsGood;
  return (
    <div className="break-inside-avoid rounded-2xl border border-brand-100 bg-white p-4">
      <p className="text-xs font-medium text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink">{value}</p>
      {has ? (
        <p className={`mt-1 text-xs font-semibold ${good === null ? "text-slate-500" : good ? "text-brand-700" : "text-red-700"}`}>
          <span aria-hidden="true">{flat ? "▬" : up ? "▲" : "▼"}</span> {up ? "+" : ""}{delta}% <span className="font-normal text-slate-500">vs previous period</span>
        </p>
      ) : (
        <p className="mt-1 text-xs text-slate-400">{hint ?? "No earlier data to compare"}</p>
      )}
    </div>
  );
}

/** The chart's real width in pixels, so text stays a readable size at any width. */
function useWidth(fallback = 560) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Clean tick values from 0 to a round maximum; whole numbers only for counts. */
function ticksFor(maxValue: number, integer: boolean) {
  let max = niceMax(Math.max(integer ? 1 : 0, maxValue));
  let step = niceMax(max / 4);
  if (integer) { step = Math.max(1, Math.ceil(step)); max = Math.max(max, step * Math.ceil(maxValue / step)); }
  if (max / step > 5) step = niceMax(max / 4);
  const ticks: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return { max: ticks[ticks.length - 1] || 1, ticks };
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

function TableView({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="mt-3 text-xs print:hidden">
      <summary className="cursor-pointer font-semibold text-brand-700">Show as table</summary>
      <div className="mt-2 max-h-72 overflow-auto rounded-xl border border-brand-50">
        <table className="w-full">
          <thead className="sticky top-0 bg-cream"><tr>{head.map((h) => <th key={h} className="px-2 py-1 text-start font-semibold text-slate-600">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-brand-50">{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="px-2 py-1 text-ink">{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

/** Line over time. Optional dashed "previous period" line for comparison. */
export function LineChart({ points, format, label, prevLabel = "Previous period", height = 220, integer = false }: {
  points: { x: string; y: number; prev?: number | null }[];
  format: (n: number) => string;
  label: string;
  prevLabel?: string;
  height?: number;
  integer?: boolean;
}) {
  const id = useId();
  const [box, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const H = height, L = 64, R = 12, T = 12, B = 26;
  const hasPrev = points.some((p) => p.prev !== null && p.prev !== undefined);
  const { max, ticks } = ticksFor(Math.max(0, ...points.map((p) => Math.max(p.y, p.prev ?? 0))), integer);
  const x = (i: number) => L + (points.length <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const path = (vals: (number | null | undefined)[]) =>
    vals.map((v, i) => (v === null || v === undefined ? "" : `${i === 0 || vals[i - 1] == null ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join("");
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(W / 80))));
  const last = points.length - 1;

  function move(e: React.PointerEvent) {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || points.length === 0) return;
    const px = e.clientX - rect.left;
    const i = Math.round(((px - L) / (W - L - R)) * Math.max(1, points.length - 1));
    setHover(Math.max(0, Math.min(last, i)));
  }

  return (
    <div>
      {hasPrev && (
        <ul className="mb-2 flex flex-wrap gap-4 text-xs text-slate-600" aria-label="Legend">
          <li className="flex items-center gap-1.5"><svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" stroke={SERIES[0]} strokeWidth="2" /></svg>{label}</li>
          <li className="flex items-center gap-1.5"><svg width="18" height="6" aria-hidden="true"><line x1="0" y1="3" x2="18" y2="3" stroke={SERIES[1]} strokeWidth="2" strokeDasharray="4 3" /></svg>{prevLabel}</li>
        </ul>
      )}
      <div ref={box} className="relative" onPointerMove={move} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full touch-none" role="img" aria-labelledby={`${id}-t`}>
          <title id={`${id}-t`}>{`${label}: ${points.length} points, highest ${format(Math.max(0, ...points.map((p) => p.y)))}`}</title>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth="1" />
              <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill={AXIS_TEXT}>{format(v)}</text>
            </g>
          ))}
          {points.map((p, i) => (i % every === 0 || i === last) && (
            <text key={p.x} x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"} fontSize="11" fill={AXIS_TEXT}>{p.x}</text>
          ))}
          <path d={`${path(points.map((p) => p.y))}L${x(last)},${y(0)}L${x(0)},${y(0)}Z`} fill={SERIES[0]} opacity="0.08" />
          {hasPrev && <path d={path(points.map((p) => p.prev))} fill="none" stroke={SERIES[1]} strokeWidth="2" strokeDasharray="5 4" strokeLinecap="round" strokeLinejoin="round" />}
          <path d={path(points.map((p) => p.y))} fill="none" stroke={SERIES[0]} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          {last >= 0 && <circle cx={x(last)} cy={y(points[last].y)} r="4" fill={SERIES[0]} stroke="#fff" strokeWidth="2" />}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#94a3b8" strokeWidth="1" />
              <circle cx={x(hover)} cy={y(points[hover].y)} r="5" fill={SERIES[0]} stroke="#fff" strokeWidth="2" />
              {hasPrev && points[hover].prev != null && <circle cx={x(hover)} cy={y(points[hover].prev!)} r="4" fill={SERIES[1]} stroke="#fff" strokeWidth="2" />}
            </g>
          )}
        </svg>
        {hover !== null && (
          <div className="pointer-events-none absolute top-0 z-10 rounded-xl bg-ink px-3 py-2 text-xs text-white shadow-lg"
            style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > last / 2 ? "-105%" : "5%"})` }}>
            <p className="font-semibold">{points[hover].x}</p>
            <p>{label}: {format(points[hover].y)}</p>
            {hasPrev && points[hover].prev != null && <p className="opacity-80">{prevLabel}: {format(points[hover].prev!)}</p>}
          </div>
        )}
      </div>
      <TableView head={hasPrev ? ["Date", label, prevLabel] : ["Date", label]} rows={points.map((p) => (hasPrev ? [p.x, format(p.y), p.prev == null ? "—" : format(p.prev)] : [p.x, format(p.y)]))} />
    </div>
  );
}

/** Ranked horizontal bars with value and share of the total. */
export function BarList({ rows, format, colorOf, empty = "No data for this period.", showShare = true, valueLabel = "Value" }: {
  rows: { name: string; value: number; href?: string; note?: string }[];
  format: (n: number) => string;
  colorOf?: (name: string) => string;
  empty?: string;
  showShare?: boolean;
  valueLabel?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const total = rows.reduce((s, r) => s + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (rows.length === 0 || total === 0) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <div>
      <ul className="space-y-2">
        {rows.map((r, i) => {
          const s = total > 0 ? (r.value / total) * 100 : 0;
          return (
            <li key={r.name} className="relative" onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 truncate text-ink">{r.href ? <a href={r.href} className="hover:underline">{r.name}</a> : r.name}</span>
                <span className="shrink-0 tabular-nums text-ink">{format(r.value)}{showShare && <span className="ms-1.5 text-xs text-slate-500">{s.toFixed(1)}%</span>}</span>
              </div>
              <div className="mt-1 h-2.5 w-full rounded-e-[4px] bg-slate-100">
                <div className="h-full rounded-e-[4px] transition-opacity" style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, background: colorOf?.(r.name) ?? SERIES[0], opacity: hover === null || hover === i ? 1 : 0.45 }} />
              </div>
              {hover === i && r.note && <p className="mt-0.5 text-xs text-slate-500">{r.note}</p>}
            </li>
          );
        })}
      </ul>
      <TableView head={["Name", valueLabel, ...(showShare ? ["Share"] : [])]} rows={rows.map((r) => [r.name, format(r.value), ...(showShare ? [`${total ? ((r.value / total) * 100).toFixed(1) : 0}%`] : [])])} />
    </div>
  );
}

/** Vertical columns for a fixed set of buckets (hours of the day, star ratings). */
export function Columns({ rows, format, height = 160, label }: { rows: { x: string; y: number }[]; format: (n: number) => string; height?: number; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [box, W] = useWidth();
  const H = height, B = 22, T = 18;
  const max = niceMax(Math.max(1, ...rows.map((r) => r.y)));
  const band = W / Math.max(1, rows.length);
  const bw = Math.min(24, band - 2);
  const peak = rows.reduce((m, r, i) => (r.y > rows[m].y ? i : m), 0);
  return (
    <div>
      <div ref={box} className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={`${label}, highest ${rows[peak]?.x}: ${format(rows[peak]?.y ?? 0)}`}>
          <line x1="0" x2={W} y1={H - B} y2={H - B} stroke={GRID} strokeWidth="1" />
          {rows.map((r, i) => {
            const h = ((H - B - T) * r.y) / max;
            const cx = i * band + band / 2;
            return (
              <g key={r.x} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
                <rect x={i * band} y={0} width={band} height={H} fill="transparent" />
                {h > 0 && <path d={`M${cx - bw / 2},${H - B}V${H - B - h + Math.min(4, h)}q0,-${Math.min(4, h)} ${Math.min(4, bw / 2)},-${Math.min(4, h)}H${cx + bw / 2 - Math.min(4, bw / 2)}q${Math.min(4, bw / 2)},0 ${Math.min(4, bw / 2)},${Math.min(4, h)}V${H - B}Z`}
                  fill={SERIES[0]} opacity={hover === null || hover === i ? 1 : 0.45} />}
                {(i === peak || hover === i) && r.y > 0 && <text x={cx} y={H - B - h - 5} textAnchor="middle" fontSize="11" fill="#0f172a">{format(r.y)}</text>}
                {(rows.length <= 12 || i % Math.max(1, Math.ceil(rows.length / Math.floor(W / 44))) === 0) && <text x={cx} y={H - 6} textAnchor="middle" fontSize="11" fill={AXIS_TEXT}>{r.x}</text>}
              </g>
            );
          })}
        </svg>
      </div>
      <TableView head={["", label]} rows={rows.map((r) => [r.x, format(r.y)])} />
    </div>
  );
}

/** Steps from visit to purchase: each bar shows % of the first step and the drop from the step before. */
export function Funnel({ steps }: { steps: { name: string; count: number }[] }) {
  const first = Math.max(1, steps[0]?.count ?? 0);
  return (
    <div>
      <ol className="space-y-3">
        {steps.map((s, i) => {
          const ofFirst = (s.count / first) * 100;
          const prev = i > 0 ? steps[i - 1].count : null;
          const stepRate = prev ? (s.count / prev) * 100 : null;
          return (
            <li key={s.name}>
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="text-ink">{i + 1}. {s.name}</span>
                <span className="tabular-nums text-ink">{s.count.toLocaleString("en")} <span className="text-xs text-slate-500">{ofFirst.toFixed(1)}%</span></span>
              </div>
              <div className="mt-1 h-5 w-full rounded-e-[4px] bg-slate-100">
                <div className="h-full rounded-e-[4px]" style={{ width: `${Math.max(1, Math.min(100, ofFirst))}%`, background: SERIES[0] }} title={`${s.name}: ${s.count}`} />
              </div>
              {stepRate !== null && <p className="mt-0.5 text-xs text-slate-500">{stepRate.toFixed(1)}% of the step before{stepRate < 100 ? ` · ${(100 - stepRate).toFixed(1)}% dropped off` : ""}</p>}
            </li>
          );
        })}
      </ol>
      <TableView head={["Step", "People", "% of visitors"]} rows={steps.map((s) => [s.name, s.count, `${((s.count / first) * 100).toFixed(1)}%`])} />
    </div>
  );
}
