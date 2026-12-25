"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RunStatusBadge } from "@/components/Badges";
import { DECIDED_EVENT, SparkIcon, useCopilot } from "@/components/Copilot";
import { DecisionPanel } from "@/components/DecisionPanel";
import { DiscrepancyList } from "@/components/DiscrepancyList";
import { PdfBoxOverlay } from "@/components/PdfBoxOverlay";
import { ThreeWayTable, type RowFocus } from "@/components/ThreeWayTable";
import { ArrowRight, CardHeading, ChevronLeft, EmptyState, Segmented, Skeleton } from "@/components/ui";
import { api, apiUrl, type DocumentDetail, type RunDetail } from "@/lib/api";
import { fieldAt, money, signedMoney, when } from "@/lib/format";

type DocTab = "INVOICE" | "BOL";

const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties;

/**
 * Split-screen audit view. Left: the source documents with every extracted field boxed where it was
 * read. Right: the 3-way match, the findings and the decision. Hovering a finding or a table row
 * highlights its evidence on the document, so the analyst checks the agent against the page.
 */
export default function AuditPage() {
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<DocTab>("INVOICE");
  const [showAll, setShowAll] = useState(true);
  const [activeDiscrepancy, setActiveDiscrepancy] = useState<number | null>(null);
  const [rowFocus, setRowFocus] = useState<RowFocus>(null);
  const [hoverField, setHoverField] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const copilot = useCopilot();

  const load = useCallback(async () => {
    try {
      setDetail(await api.run(id));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // A decision confirmed from the copilot drawer: wait for the workflow to close the run.
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<{ runId: string }>).detail?.runId === id) setWaiting(true);
    };
    window.addEventListener(DECIDED_EVENT, on);
    return () => window.removeEventListener(DECIDED_EVENT, on);
  }, [id]);

  // After a decision, poll until the workflow has closed the run.
  useEffect(() => {
    if (!waiting) return;
    if (detail && detail.run.status !== "EXCEPTION") {
      setWaiting(false);
      return;
    }
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [waiting, detail, load]);

  const highlight = useMemo(() => {
    const out: Record<DocTab, string[]> = { INVOICE: [], BOL: [] };
    if (activeDiscrepancy !== null && detail) {
      for (const e of detail.run.match_result.discrepancies[activeDiscrepancy]?.evidence ?? []) {
        if (e.doc === "INVOICE" || e.doc === "BOL") out[e.doc].push(e.field);
      }
    }
    if (rowFocus) {
      if (rowFocus.invoiceLineIndex !== null) out.INVOICE.push(`line_items[${rowFocus.invoiceLineIndex}]`);
      if (rowFocus.bolLineIndex !== null) out.BOL.push(`line_items[${rowFocus.bolLineIndex}]`);
    }
    return out;
  }, [activeDiscrepancy, rowFocus, detail]);

  // Follow the evidence: if only the other document has highlighted fields, switch to it.
  useEffect(() => {
    if (highlight[tab].length === 0) {
      const other: DocTab = tab === "INVOICE" ? "BOL" : "INVOICE";
      if (highlight[other].length > 0 && (other === "INVOICE" || detail?.bol)) setTab(other);
    }
  }, [highlight, tab, detail]);

  if (error) {
    return (
      <div className="card mx-auto max-w-xl">
        <EmptyState
          tone="crit"
          title="Could not load this reconciliation"
          body={
            <>
              {error}.{" "}
              <Link href="/" className="font-medium text-brand-ink underline-offset-2 hover:underline">
                Back to the queue
              </Link>
            </>
          }
        />
      </div>
    );
  }
  if (!detail) return <AuditSkeleton />;

  const { run, purchaseOrder: po, invoice, bol, auditTrail, workflow } = detail;
  const match = run.match_result;
  const cur = match.totals.currency;
  const doc: DocumentDetail | null = tab === "INVOICE" ? invoice : bol;
  const hovered = hoverField && doc?.raw_extraction ? fieldAt(doc.raw_extraction.data, hoverField) : null;
  const phase = workflow ? Object.values(workflow.invoices).find((p) => p.runId === run.id)?.phase : undefined;
  const variance = Number(match.totals.variance);
  const bolNumber = bol ? String(fieldAt(bol.raw_extraction?.data, "bol_number")?.value ?? bol.original_filename) : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="enter">
        <Link href="/" className="group inline-flex items-center gap-1 text-[13px] text-muted transition-colors hover:text-ink">
          <ChevronLeft className="transition-transform duration-300 group-hover:-translate-x-0.5" />
          Reconciliation queue
        </Link>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-[34px] leading-tight text-deep sm:text-[44px]">
                {po?.vendorName ?? run.vendor_id ?? "Unknown vendor"}{" "}
                <span className="rounded-sm bg-brand-soft px-2 py-0.5 align-middle font-mono text-[0.45em] font-medium text-brand-ink">{run.invoice_number ?? "no invoice #"}</span>
              </h1>
              <RunStatusBadge status={run.status} resolution={run.resolution} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="pill">
                PO <span className="font-mono text-ink">{run.po_number}</span>
              </span>
              <span className="pill">{bol ? <>BOL <span className="font-mono text-ink">{bolNumber}</span></> : "No bill of lading"}</span>
              <span className="pill">Received {when(run.created_at)}</span>
              <button
                onClick={() =>
                  copilot.open({
                    runId: run.id,
                    prompt: run.status === "EXCEPTION" ? "Explain this exception and what I should decide." : "Summarize this reconciliation and how it was settled.",
                  })
                }
                className="pill border-brand bg-brand-soft font-semibold text-brand-ink transition-colors hover:bg-brand hover:text-deep"
              >
                <SparkIcon className="h-3.5 w-3.5" />
                {run.status === "EXCEPTION" ? "Explain with Copilot" : "Summarize with Copilot"}
              </button>
              {phase && (
                <span className="pill text-info">
                  <span className="live-dot" />
                  Workflow: {phase.toLowerCase().replace(/_/g, " ")}
                </span>
              )}
            </div>
          </div>
          <div className="card flex divide-x divide-line overflow-hidden">
            <Figure label="Invoice total" value={money(run.invoice_total, cur)} />
            <Figure label="Recommended payable" value={money(run.recommended_payable, cur)} strong />
            <Figure label="Variance" value={signedMoney(match.totals.variance, cur)} tone={variance < 0 ? "text-crit" : variance > 0 ? "text-warn" : "text-good"} />
          </div>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)]">
        {/* Left: documents */}
        <section
          className="card enter relative overflow-hidden lg:sticky lg:top-[5.5rem] lg:flex lg:max-h-[calc(100vh-7rem)] lg:flex-col"
          style={stagger(1)}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
            <Segmented<DocTab>
              label="Document"
              value={tab}
              onChange={setTab}
              options={[
                { key: "INVOICE", label: "Invoice", badge: tab !== "INVOICE" && highlight.INVOICE.length > 0 ? <Dot /> : undefined },
                { key: "BOL", label: "Bill of lading", disabled: !bol, badge: tab !== "BOL" && highlight.BOL.length > 0 ? <Dot /> : undefined },
              ]}
            />
            <div className="flex items-center gap-4 text-[12.5px] text-ink-2">
              <Toggle checked={showAll} onChange={setShowAll} label="All fields" />
              {doc && (
                <a href={apiUrl(doc.fileUrl)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium transition-colors hover:text-brand-ink">
                  Original <ArrowRight className="-rotate-45" />
                </a>
              )}
            </div>
          </div>
          {doc && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-surface px-4 py-2 text-[11.5px] text-muted">
              <span className="max-w-[220px] truncate font-medium text-ink-2">{doc.original_filename}</span>
              <span>· {doc.extractor ?? "—"}</span>
              {doc.extraction_confidence && <span>· {(Number(doc.extraction_confidence) * 100).toFixed(0)}% confidence</span>}
              {doc.handwriting_detected && <span className="rounded-full bg-sky-50 px-2 py-0.5 font-medium text-sky-700">Handwriting</span>}
              <span className="ml-auto flex items-center gap-3">
                <Legend className="ring-1 ring-info/60" label="Text layer" />
                <Legend className="ring-1 ring-dashed ring-info/60" label="Vision" />
                <Legend className="ring-1 ring-warn" label="Low confidence" />
              </span>
            </div>
          )}
          <div className="scroll-thin max-h-[70vh] min-h-0 flex-1 overflow-y-auto bg-sunken p-4 lg:max-h-none">
            {doc ? (
              <PdfBoxOverlay doc={doc} highlight={highlight[tab]} showAll={showAll} onHoverField={setHoverField} />
            ) : (
              <EmptyState title={tab === "BOL" ? "No bill of lading yet" : "Document unavailable"} body={tab === "BOL" ? "The workflow is waiting for the bill of lading for this PO." : undefined} />
            )}
          </div>
          <div
            className={`pointer-events-none absolute bottom-4 left-4 right-4 rounded-xl bg-deep/95 px-3.5 py-2.5 text-xs text-white shadow-[0_18px_40px_-16px_rgb(4_37_47/0.6)] backdrop-blur transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              hoverField ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0"
            }`}
          >
            {hoverField && (
              <>
                <span className="font-mono text-white/70">{hoverField}</span> <span className="text-white/40">=</span> <span className="font-semibold">{String(hovered?.value ?? "—")}</span>
                {hovered?.confidence !== undefined && <span className="text-brand"> · {(hovered.confidence * 100).toFixed(0)}% confidence</span>}
              </>
            )}
          </div>
        </section>

        {/* Right: match, findings, decision */}
        <div className="space-y-6">
          <div className="card enter relative overflow-hidden p-5" style={stagger(2)}>
            <div className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-brand via-brand-ink to-deep" />
            <div className="eyebrow text-brand-ink">Agent summary</div>
            <p className="mt-2 text-[14.5px] leading-relaxed text-ink-2">{match.summary}</p>
          </div>

          <section className="card enter overflow-hidden" style={stagger(3)}>
            <CardHeading index="01" eyebrow="3-way match" title="Ordered · Received · Billed" subtitle="PO ↔ bill of lading ↔ invoice, per SKU. Hover a row to see it on the page." />
            <ThreeWayTable match={match} onFocusRow={setRowFocus} />
          </section>

          <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_340px]">
            <section className="card enter overflow-hidden" style={stagger(4)}>
              <CardHeading
                index="02"
                tone="info"
                eyebrow="Findings"
                title={match.discrepancies.length ? `${match.discrepancies.length} ${match.discrepancies.length === 1 ? "finding" : "findings"}` : "No findings"}
                subtitle="Hover one to see its evidence on the document"
              />
              <DiscrepancyList items={match.discrepancies} currency={cur} active={activeDiscrepancy} onFocus={setActiveDiscrepancy} />
            </section>

            <div className="enter space-y-4" style={stagger(5)}>
              {run.status === "EXCEPTION" ? (
                waiting ? (
                  <div className="card p-5 text-sm">
                    <div className="flex items-center gap-2 font-medium text-ink">
                      <span className="live-dot text-info" />
                      Applying your decision…
                    </div>
                    <p className="mt-1 text-muted">The workflow is posting to the ERP and closing the run.</p>
                  </div>
                ) : (
                  <DecisionPanel run={run} onSubmitted={() => setWaiting(true)} />
                )
              ) : (
                <Outcome detail={detail} />
              )}
              {run.ticket_url && (
                <a href={run.ticket_url} target="_blank" rel="noreferrer" className="card card-hover flex items-center justify-between px-5 py-4 text-sm font-medium text-ink">
                  Exception ticket
                  <ArrowRight className="-rotate-45 text-brand-ink" />
                </a>
              )}
            </div>
          </div>

          {po && (
            <section className="card enter overflow-hidden" style={stagger(6)}>
              <CardHeading
                index="03"
                tone="deep"
                eyebrow="Purchase order"
                title={<span className="font-mono text-[16px]">{po.poNumber}</span>}
                subtitle={`${po.vendorName} · ${po.currency} · freight allowance ${money(po.freightAllowance, po.currency)} · ${po.status.toLowerCase()}`}
              />
              <table className="w-full text-sm">
                <thead className="border-y border-line bg-surface">
                  <tr>
                    <th className="th pl-5 pr-2">#</th>
                    <th className="th px-2">SKU</th>
                    <th className="th px-2">Description</th>
                    <th className="th px-2 text-right">Ordered</th>
                    <th className="th pl-2 pr-5 text-right">Unit price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {po.lines.map((l) => (
                    <tr key={l.lineNo} className="row">
                      <td className="py-2.5 pl-5 pr-2 text-muted">{l.lineNo}</td>
                      <td className="px-2 py-2.5 font-mono text-[12.5px]">{l.sku}</td>
                      <td className="px-2 py-2.5 text-ink-2">{l.description}</td>
                      <td className="num px-2 py-2.5 text-right">{Number(l.orderedQty).toLocaleString()}</td>
                      <td className="num py-2.5 pl-2 pr-5 text-right">{money(l.unitPrice, po.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="card enter overflow-hidden" style={stagger(7)}>
            <CardHeading index="04" tone="deep" eyebrow="Audit trail" title="Everything that happened" subtitle="Append-only: every step the agent and analysts took" />
            <ol className="relative px-5 pb-5">
              <span className="absolute bottom-6 left-[27px] top-2 w-px bg-line" aria-hidden />
              {auditTrail.map((a, i) => (
                <li key={a.id} className="relative flex gap-4 py-2.5 text-sm">
                  <span className={`relative z-10 mt-1 h-[9px] w-[9px] shrink-0 rounded-full ring-4 ring-white ${i === auditTrail.length - 1 ? "bg-brand-ink" : "bg-line-strong"}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-mono text-[12px] font-medium text-ink">{a.action}</span>
                      <span className="text-[11.5px] text-muted">
                        {new Date(a.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[13px] text-ink-2">
                      <span className="text-muted">{a.actor}</span>
                      {a.notes ? <span className="ml-2">{a.notes}</span> : null}
                    </div>
                  </div>
                </li>
              ))}
              {auditTrail.length === 0 && <li className="py-3 text-sm text-muted">No entries.</li>}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}

function Outcome({ detail }: { detail: RunDetail }) {
  const { run } = detail;
  const cur = run.currency ?? "USD";
  const decided = [...detail.auditTrail].reverse().find((a) => a.action === run.resolution || a.action === "DECISION_SUBMITTED");
  const rejected = run.resolution === "REJECTED";
  return (
    <div className="card overflow-hidden">
      <div className={`px-5 pb-4 pt-5 ${rejected ? "bg-gradient-to-br from-crit-soft to-white" : "bg-gradient-to-br from-good-soft to-white"}`}>
        <span className={`eyebrow ${rejected ? "text-crit" : "text-good"}`}>Outcome</span>
        <div className="mt-2 font-display text-[19px] font-semibold text-ink">
          {run.resolution === "AUTO_APPROVED"
            ? "Auto-approved by the agent"
            : run.resolution === "APPROVED_SHORT_PAY"
              ? "Short-paid"
              : run.resolution === "APPROVED_FULL"
                ? "Approved in full"
                : rejected
                  ? "Rejected"
                  : "Resolved"}
        </div>
      </div>
      <dl className="space-y-2 px-5 py-4 text-sm text-ink-2">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-muted">{rejected ? "Paid" : "Payable"}</dt>
          <dd className="num font-display text-[18px] font-semibold text-ink">
            {rejected ? money(0, cur) : money(run.resolution === "APPROVED_FULL" || run.resolution === "AUTO_APPROVED" ? run.invoice_total : run.recommended_payable, cur)}
          </dd>
        </div>
        {run.erp_payment_id && (
          <div className="flex justify-between gap-2">
            <dt className="text-muted">ERP payment</dt>
            <dd className="font-mono text-xs">{run.erp_payment_id}</dd>
          </div>
        )}
        {run.resolved_by && (
          <div className="flex justify-between gap-2">
            <dt className="text-muted">By</dt>
            <dd>{run.resolved_by}</dd>
          </div>
        )}
        {decided?.notes && <p className="rounded-lg bg-sunken px-3 py-2 text-xs text-ink-2">{decided.notes}</p>}
      </dl>
    </div>
  );
}

const Figure = ({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: string }) => (
  <div className={`px-5 py-3.5 text-right ${strong ? "bg-brand-soft/60" : ""}`}>
    <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">{label}</div>
    <div className={`num mt-1 font-display text-[21px] leading-none ${strong ? "font-semibold text-ink" : "font-medium"} ${tone ?? ""}`}>{value}</div>
  </div>
);

const Legend = ({ className, label }: { className: string; label: string }) => (
  <span className="flex items-center gap-1.5">
    <span className={`inline-block h-2.5 w-3.5 rounded-[3px] ${className}`} />
    {label}
  </span>
);

const Dot = () => <span className="h-1.5 w-1.5 rounded-full bg-crit" />;

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="inline-flex items-center gap-2">
      <span className={`relative inline-block h-[18px] w-8 shrink-0 rounded-full transition-colors duration-300 ${checked ? "bg-deep" : "bg-line-strong"}`}>
        <span
          className={`absolute left-0 top-[2px] block h-[14px] w-[14px] rounded-full bg-white shadow transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            checked ? "translate-x-[16px]" : "translate-x-[2px]"
          }`}
        />
      </span>
      {label}
    </button>
  );
}

function AuditSkeleton() {
  return (
    <div className="space-y-6">
      <div>
        <Skeleton className="h-3.5 w-36" />
        <Skeleton className="mt-4 h-9 w-96 max-w-full" />
        <div className="mt-3 flex gap-2">
          <Skeleton className="h-6 w-28 rounded-full" />
          <Skeleton className="h-6 w-28 rounded-full" />
          <Skeleton className="h-6 w-36 rounded-full" />
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)]">
        <div className="card p-4">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="mt-4 aspect-[8.5/11] w-full" />
        </div>
        <div className="space-y-6">
          <div className="card p-5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="mt-3 h-4 w-full" />
            <Skeleton className="mt-2 h-4 w-3/4" />
          </div>
          <div className="card space-y-3 p-5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-4 w-full" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
