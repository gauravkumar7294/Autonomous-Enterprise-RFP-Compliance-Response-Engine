"use client";

import { useState } from "react";
import type { Run, ToolTrace } from "@/lib/api";
import { humanize, json } from "@/lib/format";
import { Badge, Card, DecisionBadge } from "./ui";

const TOOL_LABEL: Record<string, string> = {
  get_billing_state: "Billing state (Stripe)",
  get_crm_account: "CRM account",
  query_app_logs: "Application logs",
  search_known_bugs: "Known bugs & incidents",
  fetch_sop_policy: "SOP policy lookup",
};

/** Short, human summary of what a tool call found, so the timeline reads without expanding JSON. */
function summarize(t: ToolTrace): string {
  if (!t.ok) return t.error ?? "failed";
  const o = (t.output ?? {}) as Record<string, unknown>;
  switch (t.tool) {
    case "get_billing_state": {
      const sub = o.subscription as { plan?: string; status?: string } | null | undefined;
      const charges = (o.recent_charges as unknown[] | undefined) ?? [];
      const unpaid = (o.unpaid_invoices as unknown[] | undefined) ?? [];
      return `${sub ? `Stripe plan: ${sub.plan ?? "?"} (${sub.status ?? "?"})` : "no active subscription"} · ${charges.length} charge(s)${unpaid.length ? ` · ${unpaid.length} unpaid invoice(s)` : ""}`;
    }
    case "get_crm_account": {
      const keys = (o.api_keys as unknown[] | undefined) ?? [];
      return `CRM plan: ${String((o.account as { plan?: string } | undefined)?.plan ?? "unknown")} · ${keys.length} API key(s)`;
    }
    case "query_app_logs": {
      const counts = o.counts_by_event as Record<string, number> | undefined;
      const incidents = (o.incidents_affecting_customer as { id: string; duration_minutes?: number }[] | undefined) ?? [];
      const c = counts ? Object.entries(counts).slice(0, 3).map(([k, v]) => `${k}×${v}`).join(", ") : "";
      const i = incidents.map((x) => `${x.id} (${x.duration_minutes ?? "?"} min)`).join(", ");
      return [c, i && `incidents: ${i}`].filter(Boolean).join(" · ") || "no matching log lines";
    }
    case "search_known_bugs":
    case "fetch_sop_policy": {
      const hits = ((o.results ?? o.policies) as { id: string; title?: string }[] | undefined) ?? [];
      return hits.length ? hits.slice(0, 3).map((h) => h.id).join(", ") : "no matches";
    }
    default:
      return "";
  }
}

function Step({ t, last }: { t: ToolTrace; last: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="relative pl-8">
      {!last && <span aria-hidden className="absolute left-[11px] top-6 h-[calc(100%-12px)] w-px bg-line" />}
      <span
        aria-hidden
        className={`absolute left-0 top-0.5 grid size-6 place-items-center rounded-full text-[11px] font-semibold ring-1 ring-inset ${
          t.ok ? "bg-accent-soft text-accent-strong ring-accent/20" : "bg-crit-soft text-crit ring-crit/20"
        }`}
      >
        {t.step}
      </span>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="group w-full pb-4 text-left">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium">{TOOL_LABEL[t.tool] ?? t.tool}</span>
          <code className="text-xs text-muted">{t.tool}</code>
          <span className="ml-auto text-xs text-muted">{t.latencyMs} ms</span>
          <span className="text-xs text-muted group-hover:text-ink">{open ? "▾" : "▸"}</span>
        </div>
        <p className={`mt-0.5 text-xs ${t.ok ? "text-ink-2" : "text-crit"}`}>{summarize(t)}</p>
      </button>
      {open && (
        <div className="mb-4 grid gap-2 text-xs">
          <div>
            <div className="mb-1 font-medium text-muted">Input</div>
            <pre className="max-h-40 overflow-auto rounded-md bg-sunken p-2 font-mono">{json(t.input)}</pre>
          </div>
          <div>
            <div className="mb-1 font-medium text-muted">Output (redacted, tenant-scoped)</div>
            <pre className="max-h-72 overflow-auto rounded-md bg-sunken p-2 font-mono">{json(t.output ?? t.error)}</pre>
          </div>
        </div>
      )}
    </li>
  );
}

export function DiagnosticTimeline({ run }: { run: Run }) {
  const f = run.flags ?? {};
  const trace = Array.isArray(run.diagnostic_trace) ? run.diagnostic_trace : [];
  const redactions = Object.entries(f.redactions ?? {}).filter(([, n]) => n > 0);

  return (
    <Card
      title="Diagnosis"
      actions={
        <>
          <Badge>{humanize(run.category)}</Badge>
          <Badge tone={run.confidence >= 0.8 ? "good" : run.confidence >= 0.5 ? "warn" : "crit"}>{Math.round(run.confidence * 100)}% confident</Badge>
          <DecisionBadge decision={run.guard_verdict.decision} />
        </>
      }
    >
      <p className="text-sm leading-relaxed">{run.root_cause_summary}</p>

      {(f.injectionSignals?.length || f.refusedToolCalls?.length || f.circuitBreakerTripped || f.fallbackProposal || redactions.length) ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {f.injectionSignals?.length ? <Badge tone="crit" title={f.injectionSignals.join(", ")}>prompt-injection signals: {f.injectionSignals.length}</Badge> : null}
          {f.refusedToolCalls?.length ? <Badge tone="crit" title={f.refusedToolCalls.map((c) => c.name).join(", ")}>refused tool calls: {f.refusedToolCalls.length}</Badge> : null}
          {f.circuitBreakerTripped && <Badge tone="warn">step limit reached</Badge>}
          {f.fallbackProposal && <Badge tone="warn">fallback proposal</Badge>}
          {redactions.map(([k, n]) => (
            <Badge key={k} tone="info">redacted {humanize(k)} ×{n}</Badge>
          ))}
        </div>
      ) : null}

      {f.evidence?.length ? (
        <div className="mt-4">
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Evidence</h3>
          <ul className="space-y-1 text-sm">
            {f.evidence.map((e, i) => (
              <li key={i} className="flex gap-2">
                <code className="shrink-0 rounded bg-sunken px-1.5 py-0.5 text-xs">{e.source}</code>
                <span className="text-ink-2">{e.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-4">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
          Tool calls · {trace.length} of max 6 steps
        </h3>
        {trace.length ? (
          <ol>
            {trace.map((t, i) => (
              <Step key={`${t.step}-${t.tool}-${i}`} t={t} last={i === trace.length - 1} />
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted">No tools were called (e.g. unknown requester: nothing to look up).</p>
        )}
      </div>

      {run.internal_note && (
        <div className="mt-2 rounded-lg bg-sunken p-3 text-xs text-ink-2">
          <span className="font-semibold">Internal note: </span>
          {run.internal_note}
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        {run.model} · {run.steps} steps · {run.latency_ms} ms · stop: {run.stop_reason}
        {run.usage && run.usage.inputTokens > 0 && ` · ${run.usage.inputTokens + run.usage.outputTokens} tokens (${run.usage.cacheReadTokens} cached)`}
      </p>
    </Card>
  );
}
