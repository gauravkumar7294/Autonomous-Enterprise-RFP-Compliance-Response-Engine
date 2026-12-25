"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Band, Check, CtaBand, Faq, MetricTile, PageFooter, SectionHeader, Steps } from "@/components/sections";
import { AgentLabel, Badge, Card, PageHeader, StatPill } from "@/components/ui";
import { api, type KbDoc, type KnowledgeResult, type Metrics } from "@/lib/api";
import { ago, humanize } from "@/lib/format";

function Doc({ d, open, onToggle }: { d: KbDoc; open: boolean; onToggle: () => void }) {
  return (
    <li className="rounded-xl border border-line bg-white">
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-3 text-left">
        <code className="shrink-0 rounded bg-sunken px-1.5 py-0.5 text-xs">{d.id}</code>
        <span className="truncate text-sm font-medium">{d.title}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {d.status && <Badge tone={d.status === "open" ? "warn" : "good"}>{d.status}</Badge>}
          {d.category && <Badge>{humanize(d.category)}</Badge>}
          {d.score != null && (
            <Badge tone="accent" title="Hybrid score: 0.6 × vector + 0.4 × keyword">
              {d.score.toFixed(2)}
            </Badge>
          )}
          <span className="text-xs text-muted">{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && (
        <div className="border-t border-line px-4 py-3 text-sm leading-relaxed text-ink-2">
          <p className="whitespace-pre-wrap">{d.content}</p>
          {d.workaround && (
            <p className="mt-2 rounded-lg bg-peach-soft px-3 py-2 text-ink">
              <b>Workaround:</b> {d.workaround}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export default function KnowledgePage() {
  const [q, setQ] = useState("");
  const [data, setData] = useState<KnowledgeResult | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [all, setAll] = useState<KnowledgeResult | null>(null);

  useEffect(() => {
    api.metrics().then(setMetrics).catch(() => {});
    api.knowledge("").then(setAll).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .knowledge(q.trim())
        .then((r) => {
          setData(r);
          setError(null);
        })
        .catch((e: Error) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="bg-wash">
      <div className="mx-auto max-w-6xl px-6 py-12">
        <PageHeader
          eyebrow={
            <div className="flex gap-2">
              <StatPill value={data?.sops.length ?? "—"} label="SOPs & articles" />
              <StatPill value={data?.known_issues.length ?? "—"} label="known issues" />
            </div>
          }
          title="One source of truth for"
          accent="every answer"
          sub="The Diagnostic Agent retrieves from these SOPs and known issues with hybrid search (pgvector similarity + full-text). Search below to see exactly what it would find."
        />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search SOPs and known issues… e.g. “refund outage credit”, “SSO login”, “webhook timeout”"
          className="w-full rounded-xl border border-line-strong bg-white px-5 py-4 text-[15px] shadow-card outline-none focus:ring-2 focus:ring-violet/30"
        />
        <div className="mb-8 mt-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 text-muted">Try:</span>
          {["refund outage credit", "duplicate charge", "plan not upgraded", "SSO login", "leaked API key", "webhook timeout", "invoice PDF"].map((s) => (
            <button key={s} onClick={() => setQ(s)} className="rounded-full bg-white px-3 py-1 text-ink-2 ring-1 ring-line hover:bg-sunken">
              {s}
            </button>
          ))}
          {q && (
            <button onClick={() => setQ("")} className="ml-1 text-violet-ink hover:underline">
              Clear
            </button>
          )}
        </div>
        {error && <p className="mb-4 text-sm text-crit">API unavailable: {error}</p>}

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <Card title={q ? "Matching SOPs & help articles" : "SOPs & help articles"}>
              <ul className="space-y-2">
                {data?.sops.map((d) => <Doc key={d.id} d={d} open={open === d.id} onToggle={() => setOpen(open === d.id ? null : d.id)} />)}
                {data && !data.sops.length && <li className="text-sm text-muted">No matches.</li>}
              </ul>
            </Card>
            <Card title={q ? "Matching known issues" : "Known issues, postmortems & resolved tickets"}>
              <ul className="space-y-2">
                {data?.known_issues.map((d) => <Doc key={d.id} d={d} open={open === d.id} onToggle={() => setOpen(open === d.id ? null : d.id)} />)}
                {data && !data.known_issues.length && <li className="text-sm text-muted">No matches.</li>}
              </ul>
            </Card>
          </div>
          <div>
            <Card className="bg-violet-card" title={<AgentLabel number="07" name="Suggested articles" size="sm" />}>
              <p className="mb-4 text-sm text-ink-2">Tickets the knowledge base couldn’t answer well, with a drafted article outline from the Knowledge Gap Agent.</p>
              {!data?.suggestions.length ? (
                <p className="text-sm text-muted">No gaps found yet.</p>
              ) : (
                <ul className="space-y-3">
                  {data.suggestions.map((s) => (
                    <li key={s.ticket_id} className="rounded-xl border border-line bg-white p-4">
                      <div className="font-display text-[15px] font-semibold">{s.output.title}</div>
                      <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-xs text-ink-2">
                        {s.output.outline.map((o) => (
                          <li key={o}>{o}</li>
                        ))}
                      </ol>
                      <p className="mt-2 text-xs text-muted">{s.output.rationale}</p>
                      <Link href={`/inbox?t=${s.ticket_id}`} className="mt-2 inline-block text-xs font-medium text-violet-ink hover:underline">
                        From #{s.external_ticket_id} · {ago(s.created_at)} →
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      </div>
      </div>

      <Band>
        <SectionHeader eyebrow="Health" title="Knowledge base" accent="at a glance" />
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <MetricTile tone="peach" label="SOPs" value={all ? all.sops.filter((d) => d.id.startsWith("SOP")).length : "—"} hint="policies the guard enforces" />
          <MetricTile tone="violet" label="Help-center articles" value={all ? all.sops.filter((d) => !d.id.startsWith("SOP")).length : "—"} />
          <MetricTile label="Open known issues" value={all ? all.known_issues.filter((d) => d.status === "open").length : "—"} hint={all ? `of ${all.known_issues.length} issues and postmortems` : undefined} />
          <MetricTile label="Gaps flagged" value={all?.suggestions.length ?? "—"} hint="by the Knowledge Gap Agent" />
        </div>
      </Band>

      <Band tone="surface">
        <SectionHeader eyebrow="Coverage" title="Does every kind of ticket have" accent="a playbook?" sub="Root-cause categories the Diagnostic Agent assigned, with the documents it can lean on for each. Categories without a playbook are where escalations come from." />
        <Coverage metrics={metrics} docs={all} onSearch={setQ} />
      </Band>

      <Band>
        <SectionHeader eyebrow="Retrieval" title="How the agent" accent="finds the answer" />
        <Steps
          columns={3}
          steps={[
            { title: "Embed the question", body: "The ticket's redacted text becomes a 1536-dimension vector. Documents were embedded the same way when they were seeded.", meta: "fetch_sop_policy · search_known_bugs" },
            { title: "Hybrid search", body: "Postgres ranks every document by 0.6 × vector similarity (pgvector cosine) + 0.4 × full-text match, so exact terms like error codes still win.", meta: "pgvector + tsvector" },
            { title: "Cite, don't invent", body: "The top matches go back to the agent as a tool result. A proposal may only use ids and amounts that appeared in a tool result; the guard checks that.", meta: "ungrounded_id rule" },
          ]}
        />
      </Band>

      <Band tone="wash">
        <div className="grid gap-10 lg:grid-cols-2">
          <div>
            <SectionHeader eyebrow="Authoring" title="Write SOPs the agents" accent="can use" sub="Agents follow documents literally. These habits make the difference between a confident proposal and an escalation." />
            <ul className="space-y-3">
              <Check>State the eligibility rule as numbers: thresholds, caps and windows (e.g. 10% per started hour beyond the first, max $100).</Check>
              <Check>Name the action the agent should propose, using the same words as the action list on the Policy page.</Check>
              <Check>Say when to escalate and to which team, so the agent doesn&apos;t guess.</Check>
              <Check>Include the customer-facing wording you want, so drafted replies match your tone.</Check>
              <Check>Keep one topic per document; split long pages so search returns the right section.</Check>
            </ul>
          </div>
          <div>
            <SectionHeader eyebrow="FAQ" title="Knowledge" accent="questions" />
            <Faq
              items={[
                { q: "Can the agent change a refund amount the SOP allows?", a: "It proposes the SOP amount, and the guard recomputes the entitlement from live data. You may lower the amount at approval, never raise it." },
                { q: "How do I add a document?", a: "Add it to backend/src/knowledge/corpus.ts and run make seed-mock-saas, which embeds every SOP and known issue into pgvector." },
                { q: "What does a suggested article contain?", a: "A title, an outline and the reason the Knowledge Gap Agent flagged the ticket. It's a starting point for a writer, not published automatically." },
                { q: "Why do scores look low?", a: "Scores are relative. 0.3–0.5 is a solid match for short queries; compare documents against each other rather than to 1.0." },
              ]}
            />
          </div>
        </div>
      </Band>

      <CtaBand title="Close the gaps," accent="cut escalations" sub="Every suggested article comes from a real ticket the knowledge base couldn't answer well." primary={{ href: "/agents", label: "See the Knowledge Gap Agent" }} secondary={{ href: "/inbox", label: "Open the inbox" }} />
      <PageFooter />
    </div>
  );
}

const PLAYBOOKS: Record<string, string[]> = {
  outage_credit: ["SOP-REFUND-001"],
  refund_out_of_policy: ["SOP-REFUND-001", "SOP-ESC-005"],
  billing_sync: ["SOP-BILLING-002"],
  account_access: ["SOP-ACCESS-003"],
  security: ["SOP-SEC-004"],
  abuse_or_fraud: ["SOP-SAFE-006", "SOP-ESC-005"],
  known_bug: ["GH-482", "GH-517", "GH-530", "GH-544", "GH-561"],
  how_to: ["HC-101", "HC-102", "HC-103", "HC-104"],
  data_request: ["SOP-ESC-005"],
  other: [],
};

function Coverage({ metrics, docs, onSearch }: { metrics: Metrics | null; docs: KnowledgeResult | null; onSearch: (q: string) => void }) {
  const known = new Set([...(docs?.sops ?? []), ...(docs?.known_issues ?? [])].map((d) => d.id));
  const counts = new Map((metrics?.categories ?? []).map((c) => [c.key, c.n]));
  const rows = Object.keys(PLAYBOOKS).map((k) => ({ key: k, n: counts.get(k) ?? 0, ids: PLAYBOOKS[k].filter((id) => known.has(id)) })).sort((a, b) => b.n - a.n);
  return (
    <div className="overflow-hidden rounded-[20px] border border-line bg-white shadow-card">
      <table className="w-full text-sm">
        <thead className="bg-surface text-left text-xs text-muted">
          <tr>
            <th className="px-5 py-3 font-medium">Category</th>
            <th className="px-3 py-3 text-right font-medium">Tickets</th>
            <th className="px-5 py-3 font-medium">Playbooks</th>
            <th className="px-5 py-3 font-medium">Coverage</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line">
              <td className="px-5 py-3 font-medium">
                <button onClick={() => onSearch(humanize(r.key))} className="hover:text-violet-ink hover:underline">
                  {humanize(r.key)}
                </button>
              </td>
              <td className="px-3 py-3 text-right tabular-nums">{r.n}</td>
              <td className="px-5 py-3">
                <div className="flex flex-wrap gap-1">
                  {r.ids.length ? r.ids.map((id) => <code key={id} className="rounded bg-sunken px-1.5 py-0.5 text-xs">{id}</code>) : <span className="text-xs text-muted">none</span>}
                </div>
              </td>
              <td className="px-5 py-3">
                {r.ids.length ? <Badge tone="good">covered</Badge> : r.n > 0 ? <Badge tone="warn">gap · escalates</Badge> : <Badge>no tickets</Badge>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
