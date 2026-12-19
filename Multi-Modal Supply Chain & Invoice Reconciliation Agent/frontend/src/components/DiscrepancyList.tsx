"use client";

import type { Discrepancy } from "@/lib/api";
import { humanCode, signedMoney } from "@/lib/format";
import { SeverityBadge } from "./Badges";

const RAIL = { BLOCKING: "bg-crit", WARNING: "bg-warn", INFO: "bg-line-strong" } as const;

/** The reconciler's findings, blocking first. Hovering one highlights its evidence on the document. */
export function DiscrepancyList({
  items,
  currency,
  active,
  onFocus,
}: {
  items: Discrepancy[];
  currency: string;
  active: number | null;
  onFocus: (index: number | null) => void;
}) {
  if (!items.length) {
    return (
      <div className="mx-5 mb-5 flex items-center gap-3 rounded-xl bg-good-soft px-4 py-3 text-[13px] text-good">
        <span className="grid h-6 w-6 place-items-center rounded-full bg-white text-[12px] shadow-sm">✓</span>
        All three documents agree within policy.
      </div>
    );
  }
  return (
    <ul className="space-y-2 px-3 pb-3">
      {items.map((d, i) => (
        <li
          key={`${d.code}-${i}`}
          onMouseEnter={() => onFocus(i)}
          onMouseLeave={() => onFocus(null)}
          className={`relative flex cursor-default gap-3 overflow-hidden rounded-xl border px-4 py-3 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            active === i ? "border-brand bg-brand-soft/60 shadow-[0_10px_24px_-18px_rgb(3_212_204/0.55)]" : "border-transparent hover:bg-surface"
          }`}
        >
          <span className={`absolute inset-y-3 left-0 w-[3px] rounded-r-full ${RAIL[d.severity]}`} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <SeverityBadge severity={d.severity} />
                <span className="truncate text-[13.5px] font-semibold text-ink">{humanCode(d.code)}</span>
              </div>
              {d.varianceAmount !== null && Number(d.varianceAmount) !== 0 && (
                <span className={`num shrink-0 font-display text-[14px] font-semibold ${Number(d.varianceAmount) < 0 ? "text-crit" : "text-warn"}`}>
                  {signedMoney(d.varianceAmount, currency)}
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] leading-snug text-ink-2">{d.message}</p>
            {d.evidence.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {d.evidence.slice(0, 6).map((e, j) => (
                  <span key={j} className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[10.5px] text-muted ring-1 ring-inset ring-line">
                    {e.doc}:{e.field}
                  </span>
                ))}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
