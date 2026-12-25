"use client";

import { useEffect, useState } from "react";
import { BarList } from "@/components/charts";
import { ActivityFeed, Band, CtaBand, Faq, PageFooter, SectionHeader, Steps, useAudit } from "@/components/sections";
import { AgentLabel, Badge, Card, PageHeader, RiskBadge } from "@/components/ui";
import { api, type Metrics, type PolicyInfo } from "@/lib/api";
import { ACTION_LABEL, cents, humanize } from "@/lib/format";

function Setting({ label, value, env, good }: { label: string; value: string; env: string; good?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="text-[13px] text-muted">{label}</div>
      <div className={`mt-1 font-display text-2xl font-semibold tracking-tight ${good === false ? "text-crit" : ""}`}>{value}</div>
      <code className="mt-1 block text-[11px] text-muted">{env}</code>
    </div>
  );
}

export default function PolicyPage() {
  const [p, setP] = useState<PolicyInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [m, setM] = useState<Metrics | null>(null);
  const audit = useAudit();
  useEffect(() => {
    api.policy().then(setP).catch((e: Error) => setError(e.message));
    api.metrics().then(setM).catch(() => {});
  }, []);

  return (
    <div className="h-full overflow-y-auto">
      <div className="bg-wash">
      <div className="mx-auto max-w-6xl px-6 py-12">
        <PageHeader
          eyebrow={<AgentLabel number="03" name="Policy Guard" />}
          title="Guardrails that"
          accent="never guess"
          sub="The guard is deterministic code, not a prompt. It re-reads Stripe and the CRM and runs at proposal time and again when you click approve. These values come from the server's environment."
        />
        {error && <p className="mb-4 text-sm text-crit">API unavailable: {error}</p>}
        {p && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
              <Setting label="Write actions" value={p.policy.writeActionsEnabled ? "Enabled" : "Kill switch ON"} env="WRITE_ACTIONS_ENABLED" good={p.policy.writeActionsEnabled} />
              <Setting label="Auto-execute LOW risk" value={p.policy.autoExecuteLowRisk ? "On" : "Off"} env="AUTO_EXECUTE_LOW_RISK" />
              <Setting label="Refund cap" value={cents(p.policy.refundMaxCents)} env="REFUND_MAX_CENTS" />
              <Setting label="Outage threshold" value={`${p.policy.outageMinDowntimeMinutes} min`} env="OUTAGE_MIN_DOWNTIME_MINUTES" />
              <Setting label="Password resets" value={`${p.policy.maxPasswordResetsPerHour}/hour`} env="MAX_PASSWORD_RESETS_PER_HOUR" />
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <Card title="Action risk levels" className="lg:col-span-1">
                <ul className="space-y-2">
                  {Object.entries(p.risk).map(([action, risk]) => (
                    <li key={action} className="flex items-center justify-between text-sm">
                      <span>{ACTION_LABEL[action] ?? action}</span>
                      <RiskBadge risk={risk} />
                    </li>
                  ))}
                </ul>
                <p className="mt-4 text-xs text-muted">HIGH always needs a human. LOW may run automatically unless the ticket shows prompt-injection signals. Customer replies are never sent without a human.</p>
              </Card>
              <Card title="Rules the guard enforces" className="lg:col-span-2" bodyClassName="p-0">
                <table className="w-full text-sm">
                  <thead className="bg-surface text-left text-xs text-muted">
                    <tr>
                      <th className="px-5 py-2 font-medium">Rule</th>
                      <th className="px-5 py-2 font-medium">Applies to</th>
                      <th className="px-5 py-2 font-medium">What it checks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.rules.map((r) => (
                      <tr key={r.rule} className="border-t border-line align-top">
                        <td className="px-5 py-2.5">
                          <code className="text-xs">{r.rule}</code>
                        </td>
                        <td className="whitespace-nowrap px-5 py-2.5 text-ink-2">{r.applies}</td>
                        <td className="px-5 py-2.5 text-ink-2">{r.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>

            <div className="grid gap-6 md:grid-cols-2">
              <Card title="Agent runtime">
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <dt className="text-muted">Diagnostic model</dt>
                  <dd>
                    <code>{p.agent.model}</code>
                  </dd>
                  <dt className="text-muted">Effort (diagnosis / specialists)</dt>
                  <dd>
                    {p.agent.effort} / {p.agent.fleet_effort}
                  </dd>
                  <dt className="text-muted">Max tool steps</dt>
                  <dd>{p.agent.max_steps}</dd>
                  <dt className="text-muted">Refusal fallbacks</dt>
                  <dd>
                    <Badge tone="good">enabled</Badge>
                  </dd>
                </dl>
              </Card>
              <Card title="Intake queue">
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <dt className="text-muted">Debounce window</dt>
                  <dd>{p.queue.debounce_ms / 1000}s · follow-ups collapse into one run</dd>
                  <dt className="text-muted">Per-ticket lock</dt>
                  <dd>{p.queue.lock_ttl_ms / 1000}s</dd>
                  <dt className="text-muted">Webhook dedupe</dt>
                  <dd>Redis SET NX on event id</dd>
                  <dt className="text-muted">PII redaction</dt>
                  <dd>before storage and before the model</dd>
                </dl>
              </Card>
            </div>
          </div>
        )}
      </div>
      </div>

      <Band>
        <SectionHeader eyebrow="In practice" title="What the guard" accent="decided" sub="Every proposal gets exactly one verdict. Blocks at execution mean the data changed between proposal and approval, and the guard caught it." />
        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Guard verdicts">
            <BarList rows={Object.entries(m?.guard.decisions ?? {}).map(([key, n]) => ({ key, n }))} format={(k) => humanize(k).toLowerCase()} />
            <p className="mt-4 text-xs text-muted">Blocked at execution: {m?.guard.blocked_at_execution ?? "—"}</p>
          </Card>
          <Card title="Approval outcomes">
            <BarList
              rows={[
                { key: "auto-executed", n: m?.approvals.auto_executed ?? 0 },
                { key: "approved by a human", n: m?.approvals.human_executed ?? 0 },
                { key: "rejected", n: m?.approvals.rejected ?? 0 },
                { key: "pending", n: m?.approvals.pending ?? 0 },
                { key: "failed", n: m?.approvals.failed ?? 0 },
              ].filter((r) => r.n > 0)}
            />
          </Card>
          <Card title="Guard & operator events">
            <ActivityFeed entries={audit} limit={6} filter={(e) => e.event.startsWith("guard.") || e.event.startsWith("operator.") || e.event.startsWith("action.")} />
          </Card>
        </div>
      </Band>

      <Band tone="surface">
        <SectionHeader eyebrow="Try it" title="Refund" accent="checker" sub="The same arithmetic the guard runs for an outage credit under SOP-REFUND-001, using this server's settings. Change the inputs to see what would pass." />
        <RefundChecker capCents={p?.policy.refundMaxCents ?? 10000} thresholdMin={p?.policy.outageMinDowntimeMinutes ?? 120} />
      </Band>

      <Band>
        <SectionHeader eyebrow="Approve & execute" title="What happens after" accent="you click" />
        <Steps
          steps={[
            { title: "Lock the approval", body: "The approval row is locked so two operators can't execute it twice. A second click gets not_pending.", meta: "row lock in a transaction" },
            { title: "Re-read live data", body: "Stripe and the CRM are read again. A refund issued elsewhere in the meantime is caught here.", meta: "fresh billing + CRM" },
            { title: "Re-run the guard", body: "Every rule runs again with your edits applied. You can lower an amount, never raise it.", meta: "guard.blocked_at_execution" },
            { title: "Execute once", body: "The write carries an idempotency key derived from the approval, so a retry can never refund twice.", meta: "idempotency key" },
            { title: "Reply and record", body: "Your reply is posted to the ticket, the ticket is resolved and every step is appended to the audit log.", meta: "action.executed" },
          ]}
        />
      </Band>

      <Band tone="wash">
        <SectionHeader eyebrow="Configuration" title="Change a setting" accent="safely" sub="Settings are environment variables on the API and worker, so a change is reviewed and deployed like code, not toggled in a UI." />
        <div className="overflow-hidden rounded-[20px] border border-line bg-white shadow-card">
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs text-muted">
              <tr>
                <th className="px-5 py-3 font-medium">Variable</th>
                <th className="px-5 py-3 font-medium">Current</th>
                <th className="px-5 py-3 font-medium">Effect</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["WRITE_ACTIONS_ENABLED", p ? String(p.policy.writeActionsEnabled) : "—", "Kill switch. false blocks every write, including approved ones."],
                ["AUTO_EXECUTE_LOW_RISK", p ? String(p.policy.autoExecuteLowRisk) : "—", "false sends LOW-risk actions to the approval queue too."],
                ["REFUND_MAX_CENTS", p ? String(p.policy.refundMaxCents) : "—", "Hard ceiling for any single refund, whatever the SOP says."],
                ["OUTAGE_MIN_DOWNTIME_MINUTES", p ? String(p.policy.outageMinDowntimeMinutes) : "—", "Outages shorter than this earn no credit."],
                ["MAX_PASSWORD_RESETS_PER_HOUR", p ? String(p.policy.maxPasswordResetsPerHour) : "—", "Rate limit per user for reset emails."],
                ["AGENT_MAX_STEPS", p ? String(p.agent.max_steps) : "—", "Upper bound on the Diagnostic Agent's tool calls."],
                ["FLEET_ENABLED / FLEET_EFFORT", p ? `… / ${p.agent.fleet_effort}` : "—", "Turn the advisory specialists off, or change their effort."],
              ].map(([k, v, d]) => (
                <tr key={k} className="border-t border-line align-top">
                  <td className="px-5 py-3">
                    <code className="text-xs">{k}</code>
                  </td>
                  <td className="px-5 py-3 tabular-nums">{v}</td>
                  <td className="px-5 py-3 text-ink-2">{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Band>

      <Band>
        <SectionHeader eyebrow="FAQ" title="Compliance" accent="questions" />
        <Faq
          items={[
            { q: "Can a prompt change a guard rule?", a: "No. The rules are TypeScript functions over structured data. The model's output is a typed proposal; the guard reads only its fields and the live systems." },
            { q: "Who can approve HIGH-risk actions?", a: "Any operator with a valid operator token. Each approval records the operator name, the final amount and reply, and the time taken to review." },
            { q: "What if the guard blocks something legitimate?", a: "The verdict explains which rule failed. Handle the ticket manually or escalate; never widen a rule to fit one ticket. If the rule is wrong, change it in code with a test." },
            { q: "Can audit entries be edited or deleted?", a: "No. action_audit_logs is append-only; a database trigger rejects updates and deletes." },
          ]}
        />
      </Band>

      <CtaBand title="Rules first," accent="then speed" sub="Review the actions waiting for you; the guard has already checked each one against live data." primary={{ href: "/inbox", label: "Review approvals" }} secondary={{ href: "/audit", label: "Open the audit log" }} />
      <PageFooter />
    </div>
  );
}

function Num({ label, value, set, suffix }: { label: string; value: number; set: (n: number) => void; suffix?: string }) {
  return (
    <label className="block text-sm">
      <span className="text-ink-2">{label}</span>
      <div className="mt-1 flex items-center rounded-lg border border-line-strong bg-white focus-within:ring-2 focus-within:ring-violet/25">
        <input type="number" min={0} value={value} onChange={(e) => set(Math.max(0, Number(e.target.value) || 0))} className="w-full rounded-lg bg-transparent px-3 py-2 tabular-nums outline-none" />
        {suffix && <span className="pr-3 text-xs text-muted">{suffix}</span>}
      </div>
    </label>
  );
}

function RefundChecker({ capCents, thresholdMin }: { capCents: number; thresholdMin: number }) {
  const [charge, setCharge] = useState(79);
  const [refunded, setRefunded] = useState(0);
  const [minutes, setMinutes] = useState(200);
  const [proposed, setProposed] = useState(23.7);
  const pctCredit = minutes < thresholdMin ? 0 : Math.min(100, Math.ceil(Math.max(0, minutes - 60) / 60) * 10);
  const entitled = Math.round(charge * 100 * pctCredit) / 100 / 100;
  const refundable = Math.max(0, charge - refunded);
  const allowed = Math.min(entitled, refundable, capCents / 100);
  const checks: { ok: boolean; rule: string; text: string }[] = [
    { ok: minutes >= thresholdMin, rule: "sop_downtime_threshold", text: `Downtime ${minutes} min vs. threshold ${thresholdMin} min` },
    { ok: refunded === 0, rule: "already_refunded", text: refunded === 0 ? "Charge not refunded before" : "Charge already partially refunded" },
    { ok: proposed <= entitled + 1e-9, rule: "exceeds_sop_entitlement", text: `SOP allows ${pctCredit}% = $${entitled.toFixed(2)}` },
    { ok: proposed <= refundable + 1e-9, rule: "exceeds_refundable", text: `Refundable $${refundable.toFixed(2)}` },
    { ok: proposed * 100 <= capCents, rule: "exceeds_refund_cap", text: `Cap ${cents(capCents)}` },
  ];
  const pass = checks.every((c) => c.ok) && proposed > 0;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
      <div className="grid grid-cols-2 gap-4 rounded-[20px] border border-line bg-white p-6 shadow-card">
        <Num label="Charge amount" value={charge} set={setCharge} suffix="USD" />
        <Num label="Already refunded" value={refunded} set={setRefunded} suffix="USD" />
        <Num label="Outage duration" value={minutes} set={setMinutes} suffix="min" />
        <Num label="Proposed refund" value={proposed} set={setProposed} suffix="USD" />
        <button onClick={() => setProposed(Number(allowed.toFixed(2)))} className="col-span-2 rounded-lg bg-sunken px-3 py-2 text-sm font-medium text-ink-2 hover:bg-line">
          Use the maximum allowed (${allowed.toFixed(2)})
        </button>
      </div>
      <div className={`rounded-[20px] border p-6 shadow-lift ${pass ? "border-good/30 bg-good-soft" : "border-crit/30 bg-crit-soft"}`}>
        <div className="flex items-center justify-between">
          <AgentLabel number="03" name="Guard verdict" size="sm" />
          <Badge tone={pass ? "warn" : "crit"}>{pass ? "passes · needs approval (HIGH risk)" : "blocked"}</Badge>
        </div>
        <div className="mt-4 font-display text-4xl font-semibold tabular-nums">${proposed.toFixed(2)}</div>
        <ul className="mt-5 space-y-2">
          {checks.map((c) => (
            <li key={c.rule} className="flex items-start gap-2.5 text-sm">
              <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${c.ok ? "bg-white text-good" : "bg-white text-crit"}`} aria-hidden>
                {c.ok ? "✓" : "✕"}
              </span>
              <span className="text-ink-2">
                {c.text} <code className="ml-1 text-[11px] text-muted">{c.rule}</code>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-muted">The real guard also checks that the charge belongs to the requester and that the incident affected their account.</p>
      </div>
    </div>
  );
}
