"use client";

import type { MatchResult, ThreeWayLine } from "@/lib/api";
import { money, qty, signedMoney } from "@/lib/format";

export type RowFocus = { invoiceLineIndex: number | null; bolLineIndex: number | null } | null;

/** Side-by-side PO / BOL / invoice per SKU, with the amount the agent recommends paying. */
export function ThreeWayTable({ match, onFocusRow }: { match: MatchResult; onFocusRow?: (f: RowFocus) => void }) {
  const cur = match.totals.currency;
  const tol = match.policy.priceTolerancePct;
  const variance = Number(match.totals.variance);
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="w-full min-w-[600px] text-sm">
        <thead className="border-y border-line bg-surface">
          <tr>
            <th className="th pl-5 pr-2">SKU</th>
            <th className="th px-2 text-right">Ordered</th>
            <th className="th px-2 text-right">Received</th>
            <th className="th px-2 text-right">Unit price</th>
            <th className="th px-2 text-right">Billed</th>
            <th className="th px-2 text-right">Payable</th>
            <th className="th pl-2 pr-5 text-right">Variance</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line-soft">
          {match.lines.map((l, i) => (
            <Row key={`${l.sku}-${i}`} line={l} cur={cur} tol={tol} onFocusRow={onFocusRow} />
          ))}
        </tbody>
        <tfoot className="border-t border-line bg-surface">
          <tr>
            <td colSpan={4} className="py-3 pl-5 text-right text-[13px] text-muted">
              Invoice total{match.totals.computedInvoiceTotal && match.totals.computedInvoiceTotal !== match.totals.invoiceTotal ? ` (computed ${money(match.totals.computedInvoiceTotal, cur)})` : ""}
            </td>
            <td className="num whitespace-nowrap px-2 py-3 text-right font-medium">{money(match.totals.invoiceTotal, cur)}</td>
            <td className="num whitespace-nowrap px-2 py-3 text-right font-display text-[15px] font-semibold">{money(match.totals.recommendedPayable, cur)}</td>
            <td className={`num whitespace-nowrap py-3 pl-2 pr-5 text-right font-display text-[15px] font-semibold ${variance < 0 ? "text-crit" : variance > 0 ? "text-warn" : "text-good"}`}>
              {signedMoney(match.totals.variance, cur)}
            </td>
          </tr>
          <tr>
            <td colSpan={7} className="pb-3 pl-5 pr-5 text-[12px] text-muted">
              Payable includes tax prorated on payable goods and freight up to the PO allowance. Price tolerance ±{(tol * 100).toFixed(1)}%.
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function Row({ line: l, cur, tol, onFocusRow }: { line: ThreeWayLine; cur: string; tol: number; onFocusRow?: (f: RowFocus) => void }) {
  const billed = Number(l.billedQty ?? 0);
  const received = l.receivedQty === null ? null : Number(l.receivedQty);
  const ordered = l.orderedQty === null ? null : Number(l.orderedQty);
  const overReceived = received !== null && billed > received;
  const overOrdered = ordered !== null && billed > ordered;
  const pct = l.pricePctDiff === null ? null : Number(l.pricePctDiff); // percent, e.g. "2.10"
  const priceBad = pct !== null && pct > tol * 100 + 1e-9;
  const variance = Number(l.payableAmount) - Number(l.billedAmount ?? 0);
  return (
    <tr
      className={`row cursor-default ${l.status === "VARIANCE" ? "bg-crit-soft/40" : ""}`}
      onMouseEnter={() => onFocusRow?.({ invoiceLineIndex: l.invoiceLineIndex, bolLineIndex: l.bolLineIndex })}
      onMouseLeave={() => onFocusRow?.(null)}
    >
      <td className="py-3 pl-5 pr-2">
        <div className="flex items-center gap-2">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${l.status === "VARIANCE" ? "bg-crit" : "bg-good"}`} />
          <span className="font-mono text-[12.5px] font-medium text-ink">{l.sku}</span>
        </div>
        <div className="max-w-[180px] truncate pl-3.5 text-[12px] text-muted">{l.description}</div>
      </td>
      <td className="num whitespace-nowrap px-2 py-3 text-right text-ink-2">{ordered === null ? <Missing label="not on PO" /> : qty(ordered)}</td>
      <td className={`num whitespace-nowrap px-2 py-3 text-right ${overReceived ? "font-semibold text-crit" : "text-ink-2"}`}>
        {l.bolLineIndex === null && received === null ? <Missing label="not on BOL" /> : qty(received)}
      </td>
      <td className={`num whitespace-nowrap px-2 py-3 text-right ${priceBad ? "font-semibold text-crit" : "text-ink"}`}>
        {money(l.invoiceUnitPrice, cur)}
        <div className="flex items-center justify-end gap-1 text-[11px] font-normal text-muted">
          PO {money(l.poUnitPrice, cur)}
          {pct !== null && Math.abs(pct) >= 0.005 && (
            <span className={`rounded px-1 py-px text-[10.5px] font-medium ${priceBad ? "bg-crit-soft text-crit" : "bg-chip text-muted"}`}>
              {pct > 0 ? "+" : ""}
              {pct.toFixed(1)}%
            </span>
          )}
        </div>
      </td>
      <td className="num whitespace-nowrap px-2 py-3 text-right text-ink-2">
        {l.billedQty === null ? <Missing label="not billed" /> : money(l.billedAmount, cur)}
        {l.billedQty !== null && <div className={`text-[11px] ${overReceived || overOrdered ? "font-semibold text-crit" : "text-muted"}`}>{qty(billed)} units</div>}
      </td>
      <td className="num whitespace-nowrap px-2 py-3 text-right font-semibold text-ink">
        {money(l.payableAmount, cur)}
        <div className="text-[11px] font-normal text-muted">{qty(l.payableQty)} units</div>
      </td>
      <td className={`num whitespace-nowrap py-3 pl-2 pr-5 text-right font-medium ${variance < -0.005 ? "text-crit" : variance > 0.005 ? "text-warn" : "text-good"}`}>
        {Math.abs(variance) < 0.005 ? (
          <span className="inline-grid h-5 w-5 place-items-center rounded-full bg-good-soft text-[11px]">✓</span>
        ) : (
          signedMoney(variance, cur)
        )}
      </td>
    </tr>
  );
}

const Missing = ({ label }: { label: string }) => <span className="rounded bg-crit-soft px-1.5 py-0.5 text-[11px] font-medium text-crit">{label}</span>;
