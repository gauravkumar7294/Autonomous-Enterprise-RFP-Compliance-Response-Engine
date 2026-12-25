"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Band, CtaBand, Faq, MetricTile, PageFooter, SectionHeader } from "@/components/sections";
import { AgentLabel, Badge, PageHeader, StatPill, Toggle } from "@/components/ui";
import { api, type Agent, type ChurnOutput, type KnowledgeGapOutput, type RecentInsight, type ReplyQaOutput, type SummaryOutput, type TriageOutput } from "@/lib/api";
import { ago } from "@/lib/format";

const STAGES: { id: Agent["stage"]; label: string; hint: string }[] = [
  { id: "intake", label: "Intake", hint: "webhook → redact → triage" },
  { id: "diagnosis", label: "Diagnosis", hint: "read-only tools, ≤ 6 steps" },
  { id: "guardrail", label: "Guardrail", hint: "deterministic checks" },
  { id: "review", label: "Review", hint: "human + QA before anything ships" },
  { id: "insight", label: "Insight", hint: "churn, gaps, incidents" },
];

const KIND: Record<Agent["kind"], { label: string; tone: "accent" | "neutral" | "peach" }> = {
  llm: { label: "LLM agent", tone: "accent" },
  hybrid: { label: "LLM + rules fallback", tone: "peach" },
  deterministic: { label: "Deterministic", tone: "neutral" },
};

export default function AgentsPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentInsight[] | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, r] = await Promise.all([api.agents(), api.recentInsights(100)]);
      setAgents(a.agents);
      setRecent(r);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(a: Agent, enabled: boolean) {
    setBusy(a.id);
    setAgents((xs) => xs.map((x) => (x.id === a.id ? { ...x, enabled } : x)));
    try {
      await api.toggleAgent(a.id, enabled);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      void load();
    }
  }

  const totalRuns = agents.reduce((s, a) => s + a.stats.runs, 0);

  return (
    <div className="h-full overflow-y-auto">
      <div className="bg-wash">
      <div className="mx-auto max-w-6xl px-6 py-12">
        <PageHeader
          eyebrow={
            <div className="flex gap-2">
              <StatPill value={agents.filter((a) => a.enabled).length} label="agents online" />
              <StatPill value={totalRuns} label="agent runs" />
            </div>
          }
          title="Meet the"
          accent="agent fleet"
          sub="Each agent has one job. Only the Diagnostic Agent can propose an action, only the Policy Guard can let it through, and only a human can approve money, plan or credential changes. Specialists are advisory and read-only."
        />
        {error && <p className="mb-4 text-sm text-crit">{error}</p>}

        {/* pipeline */}
        <div className="mb-10 grid grid-cols-1 gap-3 md:grid-cols-5">
          {STAGES.map((s, i) => (
            <div key={s.id} className="relative rounded-[20px] border border-line bg-white/90 p-4 shadow-card">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                Stage {i + 1} · {s.label}
              </div>
              <div className="mb-3 text-xs text-ink-2">{s.hint}</div>
              <div className="space-y-1.5">
                {agents
                  .filter((a) => a.stage === s.id)
                  .map((a) => (
                    <div key={a.id} className={a.enabled ? "" : "opacity-40"}>
                      <AgentLabel number={a.number} name={a.name.replace(/ Agent$/, "")} size="sm" />
                    </div>
                  ))}
              </div>
              {i < STAGES.length - 1 && (
                <span aria-hidden className="absolute -right-2.5 top-1/2 z-10 hidden -translate-y-1/2 text-muted md:block">
                  →
                </span>
              )}
            </div>
          ))}
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {agents.map((a, i) => (
            <article
              key={a.id}
              className={`animate-fade-up rounded-[20px] border border-line p-7 shadow-lift ${i % 2 === 0 ? "bg-peach-card" : "bg-violet-card"} ${a.enabled ? "" : "grayscale-[60%]"}`}
              style={{ animationDelay: `${i * 40}ms` }}
            >
              <div className="flex items-center gap-3">
                <AgentLabel number={a.number} name={a.name} />
                <div className="ml-auto flex items-center gap-2">
                  {a.core ? (
                    <Badge tone="neutral" title="Part of the safety path">
                      🔒 core · always on
                    </Badge>
                  ) : (
                    <>
                      <span className="text-xs text-muted">{a.enabled ? "On" : "Off"}</span>
                      <Toggle checked={a.enabled} disabled={busy === a.id} onChange={(v) => toggle(a, v)} label={`Enable ${a.name}`} />
                    </>
                  )}
                </div>
              </div>
              <h2 className="mt-5 font-display text-[26px] font-medium leading-tight tracking-tight">{a.tagline}</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{a.description}</p>
              <div className="mt-4 flex flex-wrap gap-1.5">
                <Badge tone={KIND[a.kind].tone}>{KIND[a.kind].label}</Badge>
                {a.outputs.map((o) => (
                  <Badge key={o}>{o}</Badge>
                ))}
              </div>
              <div className="mt-6 grid grid-cols-3 gap-3 rounded-xl border border-line bg-white/80 p-3 text-sm">
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted">Runs</div>
                  <div className="font-display text-lg font-semibold tabular-nums">{a.stats.runs}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted">{a.id === "policy_guard" ? "Blocked" : "Avg latency"}</div>
                  <div className="font-display text-lg font-semibold tabular-nums">
                    {a.id === "policy_guard" ? (a.stats.blocked ?? 0) : a.kind === "deterministic" ? "—" : `${a.stats.avg_latency_ms} ms`}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted">Last run</div>
                  <div className="font-display text-lg font-semibold">{a.stats.last_run_at ? ago(a.stats.last_run_at) : "never"}</div>
                </div>
              </div>
              <p className="mt-3 text-xs text-muted">
                Model: <code>{a.model}</code>
                {a.id === "incident_radar" && " · runs on demand when you open Incidents"}
              </p>
            </article>
          ))}
        </div>
      </div>
      </div>

      <Band>
        <SectionHeader eyebrow="Scorecard" title="What the specialists" accent="found lately" sub="Computed from the last 100 specialist outputs stored in agent_insights." />
        <Scorecard recent={recent} />
      </Band>

      <Band tone="surface">
        <SectionHeader eyebrow="Live output" title="Watch the fleet" accent="think out loud">
          <Link href="/inbox" className="text-sm font-medium text-violet-ink hover:underline">
            Open a ticket →
          </Link>
        </SectionHeader>
        <RecentOutput recent={recent} agents={agents} />
      </Band>

      <Band>
        <SectionHeader eyebrow="Boundaries" title="Who can do" accent="what" sub="Capabilities are enforced in code, not in prompts. Specialists receive the redacted ticket and the diagnostic result; they have no tools at all." />
        <CapabilityMatrix agents={agents} />
      </Band>

      <Band tone="wash">
        <SectionHeader eyebrow="FAQ" title="Running the" accent="fleet" />
        <Faq
          items={[
            { q: "What happens when I switch a specialist off?", a: "New tickets skip it immediately; insights already stored stay visible. The switch is written to the audit log with your operator name. The Diagnostic Agent and Policy Guard can't be switched off because they're the safety path." },
            { q: "Why are some outputs labelled heuristic?", a: "When no Claude credentials are configured, or a call fails, times out (60 s) or is refused, each specialist falls back to a deterministic heuristic with the same output schema. The model name on each insight tells you which one produced it." },
            { q: "Can a specialist trigger a refund or a reply?", a: "No. Specialists have no tools and their output is never read by the executor. Reply QA can suggest a rewrite, but only you can apply it, and only you can approve the send." },
            { q: "How much do specialists cost?", a: "They run in parallel after each diagnostic run with structured outputs at FLEET_EFFORT (default low), a few thousand tokens each. Switch off the ones you don't use, or set FLEET_ENABLED=false." },
            { q: "How is the Incident Radar different?", a: "It's deterministic: it groups tickets by the status-page incident, known bug or root-cause category the Diagnostic Agent found, and raises a spike at three tickets within an hour. It runs when you open the Incidents page." },
          ]}
        />
      </Band>

      <CtaBand title="See the fleet on a" accent="real ticket" sub="Send a simulated ticket from the header and every enabled agent will work it within seconds." primary={{ href: "/inbox", label: "Open the inbox" }} secondary={{ href: "/policy", label: "Review the guard" }} />
      <PageFooter />
    </div>
  );
}

const AGENT_NAME: Record<string, string> = { triage: "Triage", reply_qa: "Reply QA", churn_risk: "Churn Risk", handoff_summary: "Handoff Summary", knowledge_gap: "Knowledge Gap" };

function summarize(r: RecentInsight): string {
  const o = r.output as Record<string, unknown>;
  switch (r.agent) {
    case "triage": {
      const t = o as TriageOutput;
      return `${t.priority} · ${t.sentiment} · ${t.urgency} urgency${t.intents?.length ? ` · ${t.intents.slice(0, 2).join(", ")}` : ""}`;
    }
    case "reply_qa": {
      const q = o as ReplyQaOutput;
      return `Score ${q.score}/100 · ${q.verdict}${q.issues?.[0] ? ` · ${q.issues[0].message}` : ""}`;
    }
    case "churn_risk": {
      const c = o as ChurnOutput;
      return `${c.risk} risk (${c.score}) · ${c.retention_play}`;
    }
    case "handoff_summary":
      return (o as SummaryOutput).tldr;
    case "knowledge_gap": {
      const k = o as KnowledgeGapOutput;
      return k.gap_found ? `Gap: ${k.title}` : "Knowledge base covered this ticket";
    }
  }
  return "";
}

function Scorecard({ recent }: { recent: RecentInsight[] | null }) {
  const of = <T,>(agent: string) => (recent ?? []).filter((r) => r.agent === agent).map((r) => r.output as T);
  const qa = of<ReplyQaOutput>("reply_qa");
  const churn = of<ChurnOutput>("churn_risk");
  const gaps = of<KnowledgeGapOutput>("knowledge_gap");
  const triage = of<TriageOutput>("triage");
  const avg = qa.length ? Math.round(qa.reduce((s, q) => s + q.score, 0) / qa.length) : null;
  const fallbacks = (recent ?? []).filter((r) => r.model.startsWith("heuristic")).length;
  const latency = recent?.length ? Math.round(recent.reduce((s, r) => s + r.latency_ms, 0) / recent.length) : null;
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <MetricTile tone="peach" label="Urgent tickets flagged" value={triage.filter((t) => t.priority === "P1").length} hint={`of ${triage.length} triaged`} />
      <MetricTile tone="violet" label="Avg. reply QA score" value={avg ?? "—"} hint={(() => { const k = qa.filter((q) => q.verdict !== "send").length; return `${k} ${k === 1 ? "draft needed" : "drafts needed"} changes`; })()} />
      <MetricTile label="Accounts at risk" value={churn.filter((c) => c.risk !== "low").length} hint={`${churn.filter((c) => c.risk === "high").length} high risk`} />
      <MetricTile label="Knowledge gaps" value={gaps.filter((g) => g.gap_found).length} hint={
        <Link href="/knowledge" className="text-violet-ink hover:underline">
          see suggested articles →
        </Link>
      } />
      <MetricTile label="Specialist outputs" value={recent?.length ?? "—"} hint="in this sample" />
      <MetricTile label="Avg. specialist latency" value={latency === null ? "—" : latency < 1 ? "<1 ms" : `${latency} ms`} hint="per agent, run in parallel" />
      <MetricTile label="Heuristic fallbacks" value={fallbacks} hint={recent?.length ? `${Math.round((fallbacks / recent.length) * 100)}% of outputs` : undefined} />
      <MetricTile label="Writes by specialists" value="0" hint="by construction: no tools" />
    </div>
  );
}

function RecentOutput({ recent, agents }: { recent: RecentInsight[] | null; agents: Agent[] }) {
  const [only, setOnly] = useState<string>("all");
  if (!recent) return <p className="text-sm text-muted">Loading…</p>;
  const num = (id: string) => agents.find((a) => a.id === id)?.number ?? "··";
  const rows = recent.filter((r) => only === "all" || r.agent === only).slice(0, 12);
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-1.5 text-xs">
        {["all", ...Object.keys(AGENT_NAME)].map((k) => (
          <button key={k} onClick={() => setOnly(k)} className={`rounded-full px-3 py-1 ${only === k ? "bg-navy font-medium text-white" : "bg-white text-ink-2 ring-1 ring-line hover:bg-sunken"}`}>
            {k === "all" ? "All agents" : AGENT_NAME[k]}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">No output yet. Simulate a ticket to see the specialists at work.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {rows.map((r) => (
            <li key={r.id} className="rounded-2xl border border-line bg-white p-4 shadow-card">
              <div className="flex items-center gap-2">
                <AgentLabel number={num(r.agent)} name={AGENT_NAME[r.agent] ?? r.agent} size="sm" />
                <span className="ml-auto text-xs text-muted">{ago(r.created_at)}</span>
              </div>
              <p className="mt-2 line-clamp-2 text-sm text-ink">{summarize(r)}</p>
              <div className="mt-2 flex items-center gap-2 text-xs text-muted">
                <Link href={`/inbox?t=${r.ticket_id}`} className="truncate text-violet-ink hover:underline">
                  #{r.external_ticket_id} {r.subject}
                </Link>
                <span className="ml-auto shrink-0">
                  {r.latency_ms} ms · {r.model.startsWith("heuristic") ? "heuristic" : "claude"}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const CAPS = ["Reads redacted ticket", "Calls read-only tools", "Proposes an action", "Lets a write through", "Can be switched off"] as const;
const MATRIX: Record<string, boolean[]> = {
  triage: [true, false, false, false, true],
  diagnostic: [true, true, true, false, false],
  policy_guard: [false, true, false, true, false],
  reply_qa: [true, false, false, false, true],
  churn_risk: [true, false, false, false, true],
  handoff_summary: [true, false, false, false, true],
  knowledge_gap: [true, false, false, false, true],
  incident_radar: [false, false, false, false, true],
};

function CapabilityMatrix({ agents }: { agents: Agent[] }) {
  return (
    <div className="overflow-x-auto rounded-[20px] border border-line bg-white shadow-card">
      <table className="w-full min-w-[720px] text-sm">
        <thead className="bg-surface text-left text-xs text-muted">
          <tr>
            <th className="px-5 py-3 font-medium">Agent</th>
            {CAPS.map((c) => (
              <th key={c} className="px-3 py-3 text-center font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {agents.map((a) => (
            <tr key={a.id} className="border-t border-line">
              <td className="px-5 py-3">
                <AgentLabel number={a.number} name={a.name.replace(/ Agent$/, "")} size="sm" />
              </td>
              {(MATRIX[a.id] ?? CAPS.map(() => false)).map((v, i) => (
                <td key={CAPS[i]} className="px-3 py-3 text-center">
                  {v ? <span className="font-semibold text-good">✓</span> : <span className="text-line-strong">—</span>}
                  <span className="sr-only">{v ? "yes" : "no"}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-line px-5 py-3 text-xs text-muted">
        Even the Policy Guard only lets a write through; HIGH-risk writes additionally need a human, and the guard re-runs on fresh data at approval time.
      </p>
    </div>
  );
}
