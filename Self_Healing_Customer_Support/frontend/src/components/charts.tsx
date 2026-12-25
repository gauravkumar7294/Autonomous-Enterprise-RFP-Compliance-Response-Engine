"use client";

import { useState } from "react";

/*
 * Two chart forms, both light-mode only (the console has no dark theme):
 *  - VolumeChart: grouped columns, two series (validated pair: #E8703A / #7B4FD6), legend + hover
 *    tooltip per day + a table view.
 *  - BarList: one series of horizontal bars (magnitude), values as direct labels in text ink.
 */

type Day = { day: string; created: number; resolved: number };

const SERIES = [
  { key: "created" as const, label: "Tickets received", color: "var(--series-1)" },
  { key: "resolved" as const, label: "Resolved", color: "var(--series-2)" },
];

function niceMax(v: number) {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  const m = v / pow;
  return (m <= 2 ? 2 : m <= 5 ? 5 : 10) * pow;
}

export function VolumeChart({ data }: { data: Day[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = niceMax(Math.max(1, ...data.flatMap((d) => [d.created, d.resolved])));
  const W = 640;
  const H = 200;
  const padL = 28;
  const padB = 22;
  const plotW = W - padL;
  const plotH = H - padB;
  const slot = plotW / Math.max(1, data.length);
  const barW = Math.min(14, (slot - 10) / 2);
  const ticks = [0, max / 2, max];
  const label = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const h = hover !== null ? data[hover] : null;

  return (
    <div>
      <div className="mb-3 flex items-center gap-4 text-xs text-ink-2">
        {SERIES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px]" style={{ background: s.color }} aria-hidden />
            {s.label}
          </span>
        ))}
        <button onClick={() => setTable((v) => !v)} className="ml-auto text-muted underline-offset-2 hover:text-ink hover:underline">
          {table ? "Show chart" : "Show table"}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1 font-medium">Day</th>
              <th className="py-1 text-right font-medium">Received</th>
              <th className="py-1 text-right font-medium">Resolved</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.day} className="border-t border-line">
                <td className="py-1">{label(d.day)}</td>
                <td className="py-1 text-right tabular-nums">{d.created}</td>
                <td className="py-1 text-right tabular-nums">{d.resolved}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative">
          <svg viewBox={`0 -10 ${W} ${H + 10}`} className="h-auto w-full" role="img" aria-label="Tickets received and resolved per day, last 14 days" onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => {
              const y = plotH - (t / max) * plotH;
              return (
                <g key={t}>
                  <line x1={padL} x2={W} y1={y} y2={y} stroke="var(--color-line)" strokeWidth={1} />
                  <text x={padL - 6} y={y + 3} textAnchor="end" fontSize={10} fill="var(--color-muted)">
                    {t}
                  </text>
                </g>
              );
            })}
            {data.map((d, i) => {
              const cx = padL + slot * i + slot / 2;
              return (
                <g key={d.day}>
                  {hover === i && <rect x={cx - slot / 2} y={0} width={slot} height={plotH} fill="var(--color-sunken)" />}
                  {SERIES.map((s, j) => {
                    const v = d[s.key];
                    const bh = (v / max) * plotH;
                    const x = cx - barW - 1 + j * (barW + 2);
                    const r = Math.min(4, bh / 2, barW / 2);
                    // Rounded data-end, square baseline.
                    const path = bh <= 0 ? "" : `M${x},${plotH} V${plotH - bh + r} Q${x},${plotH - bh} ${x + r},${plotH - bh} H${x + barW - r} Q${x + barW},${plotH - bh} ${x + barW},${plotH - bh + r} V${plotH} Z`;
                    return path ? <path key={s.key} d={path} fill={s.color} /> : null;
                  })}
                  {(i % 2 === 0 || data.length <= 8) && (
                    <text x={cx} y={H - 6} textAnchor="middle" fontSize={10} fill="var(--color-muted)">
                      {label(d.day)}
                    </text>
                  )}
                  {/* hit target wider than the marks */}
                  <rect x={cx - slot / 2} y={0} width={slot} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
                </g>
              );
            })}
            <line x1={padL} x2={W} y1={plotH} y2={plotH} stroke="var(--color-line-strong)" strokeWidth={1} />
          </svg>
          {h && hover !== null && (
            <div
              className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-lift"
              style={{ left: `${((padL + slot * hover + slot / 2) / W) * 100}%` }}
            >
              <div className="mb-1 font-semibold text-ink">{label(h.day)}</div>
              {SERIES.map((s) => (
                <div key={s.key} className="flex items-center gap-2 text-ink-2">
                  <span className="size-2 rounded-[2px]" style={{ background: s.color }} aria-hidden />
                  {s.label}
                  <span className="ml-auto pl-3 font-semibold tabular-nums text-ink">{h[s.key]}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function BarList({ rows, format = (k) => k, empty = "No data yet." }: { rows: { key: string; n: number }[]; format?: (k: string) => string; empty?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  if (!rows.length) return <p className="text-sm text-muted">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.n));
  const total = rows.reduce((a, r) => a + r.n, 0);
  return (
    <ul className="space-y-2.5" role="list">
      {rows.map((r) => (
        <li key={r.key} onMouseEnter={() => setHover(r.key)} onMouseLeave={() => setHover(null)} className="group">
          <div className="mb-1 flex items-baseline justify-between text-[13px]">
            <span className="text-ink-2">{format(r.key)}</span>
            <span className="font-semibold tabular-nums text-ink">
              {r.n}
              {hover === r.key && <span className="ml-1.5 font-normal text-muted">({Math.round((r.n / total) * 100)}%)</span>}
            </span>
          </div>
          <div className="h-2 w-full rounded-[4px] bg-sunken">
            <div className="h-2 rounded-[4px] bg-[var(--series-2)] transition-[width] group-hover:opacity-85" style={{ width: `${Math.max(2, (r.n / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
