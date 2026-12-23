"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { BarList } from "@/components/charts";
import { Band, CtaBand, EVENT_META, Faq, MetricTile, PageFooter, SectionHeader } from "@/components/sections";
import { Badge, Button, Card, Empty, PageHeader } from "@/components/ui";
import { api, type AuditEntry } from "@/lib/api";
import { json, time } from "@/lib/format";

function tone(event: string): "good" | "warn" | "crit" | "info" | "neutral" | "accent" {
  if (event.includes("blocked") || event.includes("failed")) return "crit";
  if (event.includes("executed")) return "good";
  if (event.startsWith("operator.")) return "accent";
  if (event.includes("awaiting")) return "warn";
  if (event.startsWith("agent.") || event.startsWith("guard.")) return "info";
  return "neutral";
}

export default function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");

  const load = useCallback(async (before?: string) => {
    try {
      const page = await api.audit(before);
      setEntries((prev) => (before ? [...prev, ...page] : page));
      setDone(page.length < 100);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const q = query.trim().toLowerCase();
  const shown = entries
    .filter((e) => kind === "all" || e.event.startsWith(`${kind}.`))
    .filter((e) => !q || `${e.event} ${e.actor} ${e.requester_email ?? ""} ${e.external_ticket_id ?? ""}`.toLowerCase().includes(q));
  const count = (f: (e: AuditEntry) => boolean) => entries.filter(f).length;
  const tally = (key: (e: AuditEntry) => string) => [...entries.reduce((m, e) => m.set(key(e), (m.get(key(e)) ?? 0) + 1), new Map<string, number>())].map(([k, n]) => ({ key: k, n })).sort((a, b) => b.n - a.n);

  return (
    <div className="h-full overflow-y-auto">
    <div className="bg-wash">
    <div className="mx-auto max-w-6xl px-6 py-12">
      <PageHeader
        title="Every step,"
        accent="on the record"
        sub="Append-only: every proposal, guard decision, approval, agent switch and write, with who did it. The database rejects updates and deletes."
      >
        <div className="flex items-center gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by event, actor, email…" className="w-64 rounded-lg border border-line-strong bg-white px-3 py-2 text-sm" />
          <Button onClick={() => load()}>Refresh</Button>
          <Button onClick={() => exportCsv(shown)} disabled={!shown.length}>
            Export CSV
          </Button>
        </div>
      </PageHeader>
      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        <MetricTile tone="peach" label="Entries loaded" value={entries.length} hint={done ? "complete history" : "load older for more"} />
        <MetricTile tone="violet" label="Writes executed" value={count((e) => e.event === "action.executed" || e.event === "action.auto_executed")} />
        <MetricTile label="Human decisions" value={count((e) => e.event.startsWith("operator."))} hint="approvals, rejections, switches" />
        <MetricTile label="Blocks & failures" value={count((e) => e.event.includes("blocked") || e.event.includes("failed"))} />
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5 text-xs">
        {[["all", "All events"], ["agent", "Agent"], ["guard", "Guard"], ["operator", "Operator"], ["action", "Actions"]].map(([k, label]) => (
          <button key={k} onClick={() => setKind(k)} className={`rounded-full px-3 py-1 ${kind === k ? "bg-navy font-medium text-white" : "bg-white text-ink-2 ring-1 ring-line hover:bg-sunken"}`}>
            {label}
          </button>
        ))}
      </div>
      {error && <p className="mb-3 text-sm text-crit">API unavailable: {error}</p>}
      {shown.length === 0 && !error ? (
        <Empty>No audit entries yet.</Empty>
      ) : (
        <div className="overflow-hidden rounded-[20px] border border-line bg-white shadow-card">
          <table className="w-full text-sm">
            <thead className="bg-sunken text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">#</th>
                <th className="px-4 py-2 font-medium">Time</th>
                <th className="px-4 py-2 font-medium">Event</th>
                <th className="px-4 py-2 font-medium">Actor</th>
                <th className="px-4 py-2 font-medium">Ticket</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <Fragment key={e.id}>
                  <tr onClick={() => setOpen(open === e.id ? null : e.id)} className="cursor-pointer border-t border-line hover:bg-sunken/60">
                    <td className="px-4 py-2 font-mono text-xs text-muted">{e.id}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-xs">{time(e.created_at)}</td>
                    <td className="px-4 py-2">
                      <Badge tone={tone(e.event)}>{e.event}</Badge>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">{e.actor}</td>
                    <td className="px-4 py-2 text-xs text-ink-2">{e.external_ticket_id ? `#${e.external_ticket_id} · ${e.requester_email}` : "—"}</td>
                  </tr>
                  {open === e.id && (
                    <tr className="bg-sunken/50">
                      <td colSpan={5} className="px-4 py-3">
                        <pre className="max-h-80 overflow-auto font-mono text-xs">{json(e.payload)}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!done && entries.length > 0 && (
        <div className="mt-4 flex justify-center">
          <Button onClick={() => load(entries.at(-1)?.id)}>Load older</Button>
        </div>
      )}
    </div>
    </div>

    <Band>
      <SectionHeader eyebrow="Breakdown" title="Who did" accent="what" sub="Computed from the entries loaded above." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Events by type">
          <BarList rows={tally((e) => e.event)} format={(k) => EVENT_META[k]?.label ?? k} />
        </Card>
        <Card title="Events by actor">
          <BarList rows={tally((e) => e.actor)} />
        </Card>
      </div>
    </Band>

    <Band tone="surface">
      <SectionHeader eyebrow="Reference" title="Every event," accent="explained" />
      <div className="grid gap-3 md:grid-cols-2">
        {[
          ["agent.proposed", "The Diagnostic Agent finished and proposed one action: category, confidence and steps used."],
          ["guard.awaiting_approval", "The guard passed a HIGH-risk proposal and queued it for a human. guard.auto_execute, guard.blocked and guard.no_action are the other verdicts."],
          ["agent.failed", "The run crashed or the model gave no usable proposal; the ticket is escalated to a human."],
          ["action.auto_executed", "A LOW-risk action passed the guard and ran without a click."],
          ["operator.approved", "An operator approved; the payload holds the final amount and reply they sent."],
          ["operator.rejected", "An operator rejected the proposal, with an optional note. Nothing was written."],
          ["guard.blocked_at_execution", "The guard re-ran at approval time on fresh data and refused. Nothing was written."],
          ["action.executed", "The write ran with an idempotency key; the payload has the provider's response."],
          ["action.failed", "The provider returned an error; safe to retry because the key prevents duplicates."],
          ["operator.agent_toggled", "A specialist agent was switched on or off, and by whom."],
        ].map(([ev, d]) => (
          <div key={ev} className="flex gap-3 rounded-2xl border border-line bg-white p-4">
            <div className="shrink-0">
              <Badge tone={tone(ev)}>{ev}</Badge>
            </div>
            <p className="text-sm text-ink-2">{d}</p>
          </div>
        ))}
      </div>
    </Band>

    <Band>
      <SectionHeader eyebrow="FAQ" title="About the" accent="audit log" />
      <Faq
        items={[
          { q: "Can anyone edit or delete an entry?", a: "No. A database trigger on action_audit_logs rejects UPDATE and DELETE, so even the application can only append." },
          { q: "Does the log contain customer PII?", a: "Payloads carry ids, amounts, verdicts and the redacted text the agents saw. Raw emails and secrets are masked at intake." },
          { q: "How do I hand this to an auditor?", a: "Filter to what they need and use Export CSV. Each row includes the event, actor, ticket and full JSON payload." },
          { q: "How long is it kept?", a: "Indefinitely in this deployment. Apply your retention policy with a database job that archives old partitions, never with application deletes." },
        ]}
      />
    </Band>

    <CtaBand title="Nothing happens" accent="off the record" sub="Review a ticket's own audit trail from the Audit tab in the inbox sidebar." primary={{ href: "/inbox", label: "Open the inbox" }} secondary={{ href: "/policy", label: "See the guard rules" }} />
    <PageFooter />
    </div>
  );
}

function exportCsv(rows: AuditEntry[]) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["id", "created_at", "event", "actor", "ticket", "requester_email", "payload"].join(",")];
  for (const e of rows) lines.push([e.id, e.created_at, e.event, e.actor, e.external_ticket_id, e.requester_email, JSON.stringify(e.payload)].map(esc).join(","));
  const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `audit-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
