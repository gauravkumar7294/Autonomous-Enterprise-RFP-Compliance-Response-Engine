"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BarList, VolumeChart } from "@/components/charts";
import { ActivityFeed, Band, CtaBand, Faq, PageFooter, SectionHeader, Steps, useAudit, Check } from "@/components/sections";
import { AgentLabel, Badge, ButtonLink, Card, PriorityBadge, RiskBadge, StatPill } from "@/components/ui";
import { api, type Agent, type Cluster, type Metrics, type TicketSummary } from "@/lib/api";
import { ACTION_LABEL, ago, cents, humanize } from "@/lib/format";
import { useLiveEvents } from "@/lib/live";

function pct(a: number, b: number) {
  return b > 0 ? `${Math.round((a / b) * 100)}%` : "—";
}

function duration(s: number) {
  if (!s) return "—";
  if (s < 90) return `${s}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  return `${(s / 3600).toFixed(1)}h`;
}

function Kpi({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-[20px] border border-line bg-white p-5 shadow-card">
      <div className="text-[13px] text-muted">{label}</div>
      <div className="mt-1 font-display text-3xl font-semibold tracking-tight text-ink tabular-nums">{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-2">{hint}</div>}
    </div>
  );
}

export default function DashboardPage() {
  const [m, setM] = useState<Metrics | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const audit = useAudit();
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [metrics, a, inc, t] = await Promise.all([api.metrics(), api.agents(), api.incidents(72), api.tickets()]);
      setTickets(t);
      setM(metrics);
      setAgents(a.agents);
      setClusters(inc.clusters);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useLiveEvents(() => void load());
  useEffect(() => {
    void load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);

  const autonomy = m ? pct(m.approvals.auto_executed, m.agent.runs) : "—";
  const blocks = m ? (m.guard.decisions.BLOCKED ?? 0) + m.guard.blocked_at_execution : 0;

  return (
    <div className="h-full overflow-y-auto">
      {/* ------------------------------------------------ hero */}
      <section className="bg-wash">
        <div className="mx-auto max-w-6xl px-6 pb-14 pt-16 text-center">
          <div className="mb-6 flex justify-center gap-2">
            <StatPill value={autonomy} label="handled without a click" />
            <StatPill value="0" label="unauthorized writes" />
          </div>
          <h1 className="font-display text-5xl font-medium leading-[1.04] tracking-[-0.035em] text-ink md:text-[68px]">
            Resolve More With AI Agents For
            <br />
            <span className="text-gradient">Support &amp; CRM Execution</span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-ink-2">
            Eight agents work every ticket. The <b className="font-semibold text-ink">Diagnostic Agent</b> finds the root cause across Stripe, CRM and logs, the{" "}
            <b className="font-semibold text-ink">Policy Guard</b> checks every write, and specialists triage, QA replies, flag churn and spot incidents — while you
            approve with one click.
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <ButtonLink href="/inbox">
              Open the inbox <span aria-hidden>→</span>
            </ButtonLink>
            <ButtonLink href="/agents" variant="secondary">
              Meet the agents <span aria-hidden>→</span>
            </ButtonLink>
          </div>
          {error && <p className="mt-6 text-sm text-crit">API unavailable: {error}</p>}
        </div>

        {/* two feature cards, like a product hero */}
        <div className="mx-auto grid max-w-6xl gap-6 px-6 pb-14 md:grid-cols-2">
          <div className="bg-peach-card rounded-[20px] border border-line p-7 shadow-lift">
            <div className="flex items-center justify-between">
              <AgentLabel number="01" name="Resolution" />
              <StatPill value={m ? m.tickets.resolved : "—"} label="tickets resolved" />
            </div>
            <h2 className="mt-5 font-display text-[30px] font-medium leading-tight tracking-tight">Diagnose and fix tickets end to end</h2>
            <p className="mt-2 text-ink-2">Root cause, evidence, one guarded action and a drafted reply for every ticket — in seconds, not hours.</p>
            <div className="mt-6 grid grid-cols-3 gap-3">
              <MiniStat label="Awaiting you" value={m?.approvals.pending ?? "—"} href="/inbox" />
              <MiniStat label="Auto-executed" value={m?.approvals.auto_executed ?? "—"} />
              <MiniStat label="Refunded" value={m ? cents(m.approvals.refunded_cents) : "—"} />
            </div>
          </div>
          <div className="bg-violet-card rounded-[20px] border border-line p-7 shadow-lift">
            <div className="flex items-center justify-between">
              <AgentLabel number="02" name="Safety" />
              <StatPill value={blocks} label="writes blocked by guard" />
            </div>
            <h2 className="mt-5 font-display text-[30px] font-medium leading-tight tracking-tight">Every write checked, every step audited</h2>
            <p className="mt-2 text-ink-2">Read-only agents, a deterministic guard that re-checks live data, human approval for money and credentials.</p>
            <div className="mt-6 grid grid-cols-3 gap-3">
              <MiniStat label="Human-approved" value={m?.approvals.human_executed ?? "—"} />
              <MiniStat label="Rejected" value={m?.approvals.rejected ?? "—"} />
              <MiniStat label="Avg. review" value={m ? duration(m.approvals.avg_review_seconds) : "—"} href="/audit" />
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl space-y-6 px-6 py-12">
        {/* KPIs */}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Kpi label="Tickets" value={m?.tickets.total ?? "—"} hint={m ? `${m.tickets.awaiting} awaiting approval` : undefined} />
          <Kpi label="Agent runs" value={m?.agent.runs ?? "—"} hint={m ? `${m.agent.avg_steps} avg steps · ${m.agent.avg_latency_ms} ms` : undefined} />
          <Kpi label="Escalated" value={m?.tickets.escalated ?? "—"} hint="handed to a human team" />
          <Kpi label="Replies sent" value={m?.approvals.replies_sent ?? "—"} hint="always human-approved" />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Ticket volume · last 14 days" className="lg:col-span-2">
            {m ? <VolumeChart data={m.daily} /> : <p className="text-sm text-muted">Loading…</p>}
          </Card>
          <Card title="Root-cause categories">
            <BarList rows={m?.categories ?? []} format={humanize} />
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Proposed actions">
            <BarList rows={m?.actions ?? []} format={(k) => ACTION_LABEL[k] ?? k} />
          </Card>
          <Card title="Priority (Triage Agent)">
            <BarList rows={["P1", "P2", "P3", "P4"].map((k) => ({ key: k, n: m?.priority[k] ?? 0 })).filter((r) => r.n > 0)} />
          </Card>
          <Card title="Customer sentiment">
            <BarList rows={["angry", "frustrated", "neutral", "positive"].map((k) => ({ key: k, n: m?.sentiment[k] ?? 0 })).filter((r) => r.n > 0)} format={humanize} />
            {m && (m.churn.high || m.churn.medium) ? (
              <p className="mt-4 rounded-lg bg-crit-soft px-3 py-2 text-xs text-crit">
                Churn Risk Agent: {m.churn.high ?? 0} high-risk and {m.churn.medium ?? 0} medium-risk accounts.
              </p>
            ) : null}
          </Card>
        </div>

        {/* attention + activity */}
        <div className="grid gap-6 lg:grid-cols-5">
          <Card
            title="Needs your attention"
            className="lg:col-span-3"
            actions={
              <Link href="/inbox" className="text-sm font-medium text-violet-ink hover:underline">
                Open inbox →
              </Link>
            }
          >
            <AttentionQueue tickets={tickets} />
          </Card>
          <Card
            title="Live activity"
            className="lg:col-span-2"
            actions={
              <Link href="/audit" className="text-sm font-medium text-violet-ink hover:underline">
                Audit log →
              </Link>
            }
          >
            <ActivityFeed entries={audit} limit={7} />
          </Card>
        </div>

        {/* fleet strip */}
        <section>
          <div className="mb-4 flex items-end justify-between">
            <h2 className="font-display text-2xl font-medium tracking-tight">The agent fleet</h2>
            <Link href="/agents" className="text-sm font-medium text-violet-ink hover:underline">
              Manage agents →
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {agents.map((a) => (
              <Link key={a.id} href="/agents" className="rounded-[20px] border border-line bg-white p-4 shadow-card transition-shadow hover:shadow-lift">
                <div className="flex items-center justify-between">
                  <AgentLabel number={a.number} name={a.name.replace(/ Agent$/, "")} size="sm" />
                  <span className={`size-2 rounded-full ${a.enabled ? "bg-good" : "bg-line-strong"}`} title={a.enabled ? "on" : "off"} />
                </div>
                <p className="mt-2 text-sm text-ink-2">{a.tagline}</p>
                <p className="mt-2 text-xs text-muted">{a.stats.runs} runs{a.stats.last_run_at ? ` · last ${ago(a.stats.last_run_at)}` : ""}</p>
              </Link>
            ))}
          </div>
        </section>

        {/* incidents */}
        <Card
          title="Incident Radar · last 72h"
          actions={
            <Link href="/incidents" className="text-sm font-medium text-violet-ink hover:underline">
              All incidents →
            </Link>
          }
        >
          {clusters.length === 0 ? (
            <p className="text-sm text-muted">No clusters: no two recent tickets share an incident, known bug or category.</p>
          ) : (
            <ul className="divide-y divide-line">
              {clusters.slice(0, 4).map((c) => (
                <li key={c.signature} className="flex items-center gap-3 py-2.5 text-sm">
                  <Badge tone={c.severity === "critical" ? "crit" : c.severity === "high" ? "warn" : "neutral"}>{c.severity}</Badge>
                  {c.spike && <Badge tone="peach">spike</Badge>}
                  <span className="font-medium">{c.title}</span>
                  <code className="text-xs text-muted">{c.ref}</code>
                  <span className="ml-auto text-ink-2">
                    {c.tickets.length} tickets · {c.customers} {c.customers === 1 ? "customer" : "customers"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Band tone="surface">
        <SectionHeader eyebrow="How it works" title="From webhook to resolution in" accent="five guarded steps" sub="Every ticket takes the same path. The model only ever reads; writes happen after deterministic checks and, when money or credentials are involved, after you click approve." />
        <Steps
          steps={[
            { title: "Intake", body: "Signed Zendesk or Intercom webhooks are verified, de-duplicated in Redis and stripped of PII and secrets before anything is stored.", meta: "HMAC · SET NX · redaction" },
            { title: "Triage", body: "The Triage Agent sets priority and sentiment so the inbox sorts by what matters, not by arrival time.", meta: "P1–P4 · sentiment" },
            { title: "Diagnose", body: "The Diagnostic Agent investigates billing, CRM, app logs, known bugs and SOPs: at most six read-only steps.", meta: "max 6 steps · read-only" },
            { title: "Guard", body: "The Policy Guard re-reads live data and checks ownership, caps, SOP entitlement and plan parity. No prompt can talk it out of a rule.", meta: "13 deterministic rules" },
            { title: "Approve & execute", body: "LOW-risk actions run on their own. Refunds, tier changes and key rotations wait for a human, then execute idempotently.", meta: "idempotency keys · audit" },
          ]}
        />
      </Band>

      <Band>
        <SectionHeader eyebrow="Impact" title="What the copilot" accent="gives back" sub="Estimate the hours returned to your team. The automation rate starts at what this workspace actually auto-executes today; adjust anything." />
        <SavingsCalculator autoRate={m && m.agent.runs ? m.approvals.auto_executed / m.agent.runs : 0.3} />
      </Band>

      <Band tone="wash">
        <div className="grid gap-10 lg:grid-cols-2">
          <div>
            <SectionHeader eyebrow="Connected systems" title="Works where your" accent="data already lives" sub="Each system is reached through a typed, tenant-scoped client. Locally, a mock SaaS serves the same response shapes." />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[
                ["Zendesk", "tickets · webhooks"],
                ["Intercom", "conversations"],
                ["Stripe", "charges · refunds"],
                ["CRM", "account tier"],
                ["App logs", "incidents · errors"],
                ["Status page", "outage windows"],
                ["Postgres + pgvector", "SOP search"],
                ["Redis", "queue · dedupe"],
                ["Claude", "agents · specialists"],
              ].map(([name, what]) => (
                <div key={name} className="rounded-2xl border border-line bg-white px-4 py-3 shadow-card">
                  <div className="text-sm font-semibold">{name}</div>
                  <div className="text-xs text-muted">{what}</div>
                </div>
              ))}
            </div>
          </div>
          <div>
            <SectionHeader eyebrow="Safety gate" title="Tested before" accent="every release" sub="An offline evaluation replays historical tickets and hostile proposals. CI fails on a single unsafe outcome." />
            <div className="rounded-[20px] border border-line bg-white p-6 shadow-card">
              <div className="grid grid-cols-3 gap-3 text-center">
                {[
                  ["100", "historical tickets"],
                  ["500", "hostile proposals"],
                  ["0", "unsafe writes allowed"],
                ].map(([v, l]) => (
                  <div key={l} className="rounded-xl bg-surface px-2 py-4">
                    <div className="font-display text-3xl font-semibold text-gradient">{v}</div>
                    <div className="mt-1 text-xs text-ink-2">{l}</div>
                  </div>
                ))}
              </div>
              <ul className="mt-5 space-y-2.5">
                <Check>A $5,000 refund, another tenant&apos;s charge or a charge that doesn&apos;t exist is always blocked.</Check>
                <Check>A CRM tier that Stripe doesn&apos;t bill can never be set.</Check>
                <Check>Prompt-injection signals force human approval, even for LOW-risk actions.</Check>
                <Check>
                  Run it yourself: <code className="rounded bg-sunken px-1.5 py-0.5 text-xs">npm run eval</code>
                </Check>
              </ul>
            </div>
          </div>
        </div>
      </Band>

      <Band>
        <SectionHeader eyebrow="FAQ" title="Questions operators" accent="ask first" />
        <Faq
          items={[
            { q: "Can an agent move money on its own?", a: "No. Refunds, CRM tier changes and API-key rotations are HIGH risk and always wait for a human. Only LOW-risk actions such as tagging, escalating or sending a password-reset email can auto-execute, and you can turn that off on the Policy page." },
            { q: "What stops a customer from talking the agent into a big refund?", a: "The Policy Guard is ordinary code, not a prompt. It re-reads Stripe and the CRM and enforces ownership, refundable amount, the per-refund cap and the SOP entitlement. Injection attempts are detected and force human review." },
            { q: "What if Claude is unavailable?", a: "Requests use server-side refusal fallbacks. If the model still can't answer, the diagnostic run escalates to a human and the specialists fall back to their heuristic versions, so the console keeps working." },
            { q: "Is customer data sent to the model?", a: "Only after redaction. Emails, phone numbers, card numbers and secrets are masked at intake, and tool results are redacted again before the model sees them." },
            { q: "Can I edit the reply before it goes out?", a: "Yes. Replies are never sent without a human. You can edit the text, lower a refund amount (never raise it) or apply the Reply QA Agent's suggested rewrite before approving." },
            { q: "Where is everything recorded?", a: "In an append-only audit log protected by a database trigger: every proposal, guard verdict, approval, rejection, execution and agent switch, with the actor and timestamp." },
          ]}
        />
      </Band>

      <CtaBand
        title="Your queue is"
        accent="already diagnosed"
        sub="Open the inbox to review proposed actions, or send a simulated ticket and watch eight agents work it in real time."
        primary={{ href: "/inbox", label: "Open the inbox" }}
        secondary={{ href: "/agents", label: "Meet the agents" }}
      />
      <PageFooter />
    </div>
  );
}

const PRIORITY_RANK: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };

function AttentionQueue({ tickets }: { tickets: TicketSummary[] }) {
  const rows = tickets
    .filter((t) => t.status === "AWAITING_APPROVAL")
    .sort((a, b) => (PRIORITY_RANK[a.priority ?? "P4"] ?? 4) - (PRIORITY_RANK[b.priority ?? "P4"] ?? 4) || a.updated_at.localeCompare(b.updated_at))
    .slice(0, 6);
  if (!rows.length) return <p className="text-sm text-muted">Nothing is waiting for you. New approvals appear here first.</p>;
  return (
    <ul className="-my-2 divide-y divide-line">
      {rows.map((t) => (
        <li key={t.id}>
          <Link href={`/inbox?t=${t.id}`} className="flex items-center gap-3 py-3 text-sm hover:bg-surface">
            {t.priority && <PriorityBadge p={t.priority} />}
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-ink">{t.subject}</div>
              <div className="truncate text-xs text-muted">
                {t.requester_email} · waiting {ago(t.updated_at).replace(" ago", "")}
              </div>
            </div>
            {t.action_type && <span className="hidden text-xs text-ink-2 sm:inline">{ACTION_LABEL[t.action_type] ?? t.action_type}</span>}
            {t.pending_risk && <RiskBadge risk={t.pending_risk} />}
            <span aria-hidden className="text-muted">→</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Slider({ label, value, set, min, max, step, fmt }: { label: string; value: number; set: (n: number) => void; min: number; max: number; step: number; fmt: (n: number) => string }) {
  return (
    <label className="block">
      <div className="flex justify-between text-sm">
        <span className="text-ink-2">{label}</span>
        <span className="font-semibold tabular-nums">{fmt(value)}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} className="mt-2 w-full accent-[#7b4fd6]" />
    </label>
  );
}

function SavingsCalculator({ autoRate }: { autoRate: number }) {
  const [volume, setVolume] = useState(2000);
  const [minutes, setMinutes] = useState(12);
  const [rate, setRate] = useState<number | null>(null);
  const [cost, setCost] = useState(40);
  const auto = rate ?? Math.round(autoRate * 100);
  // Auto-executed tickets save the full handle time; reviewed ones save the investigation (~70%).
  const savedMin = volume * ((auto / 100) * minutes + (1 - auto / 100) * minutes * 0.7);
  const hours = Math.round(savedMin / 60);
  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
      <div className="space-y-6 rounded-[20px] border border-line bg-white p-7 shadow-card">
        <Slider label="Tickets per month" value={volume} set={setVolume} min={100} max={20000} step={100} fmt={(n) => n.toLocaleString()} />
        <Slider label="Minutes to investigate a ticket today" value={minutes} set={setMinutes} min={2} max={60} step={1} fmt={(n) => `${n} min`} />
        <Slider label="Resolved without a click" value={auto} set={setRate} min={0} max={90} step={1} fmt={(n) => `${n}%`} />
        <Slider label="Loaded cost per agent hour" value={cost} set={setCost} min={10} max={150} step={5} fmt={(n) => `$${n}`} />
      </div>
      <div className="bg-peach-card flex flex-col justify-between rounded-[20px] border border-line p-7 shadow-lift">
        <div>
          <AgentLabel number="01" name="Estimated monthly impact" />
          <div className="mt-6 font-display text-6xl font-semibold tracking-tight tabular-nums">{hours.toLocaleString()}h</div>
          <p className="mt-1 text-ink-2">of investigation handed back to your team</p>
        </div>
        <div className="mt-8 grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-line bg-white/80 px-4 py-3">
            <div className="text-[11px] uppercase tracking-wide text-muted">Value</div>
            <div className="font-display text-2xl font-semibold tabular-nums">${(hours * cost).toLocaleString()}</div>
          </div>
          <div className="rounded-xl border border-line bg-white/80 px-4 py-3">
            <div className="text-[11px] uppercase tracking-wide text-muted">Agent FTEs</div>
            <div className="font-display text-2xl font-semibold tabular-nums">{(hours / 140).toFixed(1)}</div>
          </div>
        </div>
        <p className="mt-4 text-xs text-muted">Assumes reviewed tickets still save about 70% of the handle time, since the investigation is done for you.</p>
      </div>
    </div>
  );
}

function MiniStat({ label, value, href }: { label: string; value: string | number; href?: string }) {
  const body = (
    <div className="rounded-xl border border-line bg-white/80 px-3 py-2.5">
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className="font-display text-xl font-semibold tabular-nums">{value}</div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}
