/** Persistence for the specialist fleet, agent switches, dashboard metrics and incident clustering. */
import { pool, query, queryOne, readQuery, readQueryOne, type Queryable } from "../core/database.js";
import { AGENT_CATALOG, type FleetResult } from "../agents/fleet/index.js";

export async function insertInsights(db: Queryable, ticketId: string, runId: string, results: FleetResult[]) {
  for (const r of results) {
    await query(
      `INSERT INTO agent_insights (ticket_id, run_id, agent, model, output, latency_ms) VALUES ($1,$2,$3,$4,$5,$6)`,
      [ticketId, runId, r.agent, r.model, JSON.stringify(r.output), r.latencyMs],
      db,
    );
  }
}

/** Non-core agents are on unless an operator switched them off. */
export async function enabledAgents(db: Queryable = pool): Promise<Set<string>> {
  const rows = await query<{ agent: string; enabled: boolean }>("SELECT agent, enabled FROM agent_settings", [], db);
  const off = new Set(rows.filter((r) => !r.enabled).map((r) => r.agent));
  return new Set(AGENT_CATALOG.filter((a) => a.core || !off.has(a.id)).map((a) => a.id));
}

export async function setAgentEnabled(agent: string, enabled: boolean, operator: string, db: Queryable = pool) {
  await query(
    `INSERT INTO agent_settings (agent, enabled, updated_by) VALUES ($1,$2,$3)
     ON CONFLICT (agent) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [agent, enabled, operator],
    db,
  );
}

export async function priorTickets30d(email: string, excludeId: string): Promise<number> {
  const r = await queryOne<{ n: string }>(
    "SELECT count(*) AS n FROM tickets WHERE requester_email = $1 AND id <> $2 AND created_at > now() - interval '30 days'",
    [email, excludeId],
  );
  return Number(r?.n ?? 0);
}

export type AgentStat = { agent: string; runs: number; avg_latency_ms: number; last_run_at: string | null; fallbacks?: number };

export async function agentStats(): Promise<Record<string, AgentStat>> {
  const [specialists, diag, guard, settings] = await Promise.all([
    readQuery<{ agent: string; runs: string; avg_latency_ms: string; last_run_at: string }>(
      `SELECT agent, count(*) AS runs, coalesce(avg(latency_ms),0)::int AS avg_latency_ms, max(created_at) AS last_run_at FROM agent_insights GROUP BY agent`,
    ),
    readQueryOne<{ runs: string; avg_latency_ms: string; last_run_at: string | null; fallbacks: string }>(
      `SELECT count(*) AS runs, coalesce(avg(latency_ms),0)::int AS avg_latency_ms, max(created_at) AS last_run_at,
              count(*) FILTER (WHERE (flags->>'fallbackProposal')::boolean) AS fallbacks FROM agent_runs`,
    ),
    readQueryOne<{ runs: string; blocked: string; last_run_at: string | null }>(
      `SELECT count(*) AS runs, count(*) FILTER (WHERE guard_verdict->>'decision' = 'BLOCKED') AS blocked, max(created_at) AS last_run_at FROM agent_runs`,
    ),
    query<{ agent: string; enabled: boolean; updated_by: string; updated_at: string }>("SELECT * FROM agent_settings"),
  ]);
  const out: Record<string, AgentStat & { enabled?: boolean; updated_by?: string; blocked?: number }> = {};
  for (const s of specialists) out[s.agent] = { agent: s.agent, runs: Number(s.runs), avg_latency_ms: Number(s.avg_latency_ms), last_run_at: s.last_run_at };
  out.diagnostic = { agent: "diagnostic", runs: Number(diag?.runs ?? 0), avg_latency_ms: Number(diag?.avg_latency_ms ?? 0), last_run_at: diag?.last_run_at ?? null, fallbacks: Number(diag?.fallbacks ?? 0) };
  out.policy_guard = { agent: "policy_guard", runs: Number(guard?.runs ?? 0), avg_latency_ms: 0, last_run_at: guard?.last_run_at ?? null, blocked: Number(guard?.blocked ?? 0) };
  for (const s of settings) out[s.agent] = { ...(out[s.agent] ?? { agent: s.agent, runs: 0, avg_latency_ms: 0, last_run_at: null }), enabled: s.enabled, updated_by: s.updated_by };
  return out;
}

const n = (v: unknown) => Number(v ?? 0);

export async function dashboardMetrics() {
  const [status, approvals, decisions, categories, actions, daily, triage, churn, runs, blockedAtExec] = await Promise.all([
    readQuery<{ status: string; n: string }>("SELECT status, count(*) AS n FROM tickets GROUP BY status"),
    readQueryOne<Record<string, string | null>>(
      `SELECT count(*) FILTER (WHERE status = 'PENDING') AS pending,
              count(*) FILTER (WHERE status = 'EXECUTED' AND reviewed_by = 'system:auto') AS auto_executed,
              count(*) FILTER (WHERE status = 'EXECUTED' AND reviewed_by <> 'system:auto' AND action_type <> 'no_action') AS human_executed,
              count(*) FILTER (WHERE status = 'EXECUTED' AND action_type = 'no_action') AS replies_sent,
              count(*) FILTER (WHERE status = 'REJECTED') AS rejected,
              count(*) FILTER (WHERE status = 'FAILED') AS failed,
              coalesce(sum((action_payload->>'amount_cents')::bigint) FILTER (WHERE status = 'EXECUTED' AND action_type = 'issue_prorated_refund'), 0) AS refunded_cents,
              coalesce(avg(extract(epoch FROM reviewed_at - created_at)) FILTER (WHERE reviewed_by IS NOT NULL AND reviewed_by <> 'system:auto'), 0)::int AS avg_review_seconds
         FROM approval_queue`,
    ),
    readQuery<{ decision: string; n: string }>("SELECT guard_verdict->>'decision' AS decision, count(*) AS n FROM agent_runs GROUP BY 1"),
    readQuery<{ category: string; n: string }>(
      `SELECT category, count(*) AS n FROM (SELECT DISTINCT ON (ticket_id) category FROM agent_runs ORDER BY ticket_id, created_at DESC) x GROUP BY 1 ORDER BY 2 DESC`,
    ),
    readQuery<{ action: string; n: string }>(
      `SELECT proposed_action->>'type' AS action, count(*) AS n FROM (SELECT DISTINCT ON (ticket_id) proposed_action FROM agent_runs ORDER BY ticket_id, created_at DESC) x GROUP BY 1 ORDER BY 2 DESC`,
    ),
    readQuery<{ day: string; created: string; resolved: string }>(
      `SELECT to_char(d, 'YYYY-MM-DD') AS day,
              (SELECT count(*) FROM tickets WHERE created_at >= d AND created_at < d + interval '1 day') AS created,
              (SELECT count(*) FROM tickets WHERE status = 'RESOLVED' AND updated_at >= d AND updated_at < d + interval '1 day') AS resolved
         FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d ORDER BY d`,
    ),
    readQuery<{ priority: string; sentiment: string; n: string }>(
      `SELECT output->>'priority' AS priority, output->>'sentiment' AS sentiment, count(*) AS n
         FROM (SELECT DISTINCT ON (ticket_id) output FROM agent_insights WHERE agent = 'triage' ORDER BY ticket_id, created_at DESC) x GROUP BY 1, 2`,
    ),
    readQuery<{ risk: string; n: string }>(
      `SELECT output->>'risk' AS risk, count(*) AS n FROM (SELECT DISTINCT ON (ticket_id) output FROM agent_insights WHERE agent = 'churn_risk' ORDER BY ticket_id, created_at DESC) x GROUP BY 1`,
    ),
    readQueryOne<{ n: string; avg_latency_ms: string; avg_steps: string }>("SELECT count(*) AS n, coalesce(avg(latency_ms),0)::int AS avg_latency_ms, coalesce(avg(steps),0)::numeric(4,1) AS avg_steps FROM agent_runs"),
    readQueryOne<{ n: string }>("SELECT count(*) AS n FROM action_audit_logs WHERE event = 'guard.blocked_at_execution'"),
  ]);

  const byStatus = Object.fromEntries(status.map((s) => [s.status, n(s.n)]));
  const total = status.reduce((a, s) => a + n(s.n), 0);
  const sum = (rows: { n: string }[], f: (r: never) => string) => {
    const o: Record<string, number> = {};
    for (const r of rows) o[f(r as never)] = (o[f(r as never)] ?? 0) + n(r.n);
    return o;
  };
  return {
    tickets: { total, by_status: byStatus, resolved: byStatus.RESOLVED ?? 0, awaiting: byStatus.AWAITING_APPROVAL ?? 0, escalated: byStatus.ESCALATED ?? 0 },
    approvals: {
      pending: n(approvals?.pending),
      auto_executed: n(approvals?.auto_executed),
      human_executed: n(approvals?.human_executed),
      replies_sent: n(approvals?.replies_sent),
      rejected: n(approvals?.rejected),
      failed: n(approvals?.failed),
      refunded_cents: n(approvals?.refunded_cents),
      avg_review_seconds: n(approvals?.avg_review_seconds),
    },
    guard: { decisions: Object.fromEntries(decisions.map((d) => [d.decision, n(d.n)])), blocked_at_execution: n(blockedAtExec?.n) },
    agent: { runs: n(runs?.n), avg_latency_ms: n(runs?.avg_latency_ms), avg_steps: Number(runs?.avg_steps ?? 0) },
    categories: categories.map((c) => ({ key: c.category, n: n(c.n) })),
    actions: actions.map((a) => ({ key: a.action, n: n(a.n) })),
    daily: daily.map((d) => ({ day: d.day, created: n(d.created), resolved: n(d.resolved) })),
    priority: sum(triage, (r: { priority: string }) => r.priority),
    sentiment: sum(triage, (r: { sentiment: string }) => r.sentiment),
    churn: Object.fromEntries(churn.map((c) => [c.risk, n(c.n)])),
  };
}

export type IncidentRow = {
  ticket_id: string;
  subject: string;
  requester_email: string;
  status: string;
  category: string;
  diagnostic_trace: { tool: string; output: unknown }[];
  created_at: string;
};

/** Latest run per ticket within the window: the input for incident clustering. */
export function recentRuns(hours: number) {
  return readQuery<IncidentRow>(
    `SELECT DISTINCT ON (r.ticket_id) r.ticket_id, t.subject, t.requester_email, t.status, r.category, r.diagnostic_trace, t.created_at
       FROM agent_runs r JOIN tickets t ON t.id = r.ticket_id
      WHERE t.created_at > now() - make_interval(hours => $1)
      ORDER BY r.ticket_id, r.created_at DESC`,
    [hours],
  );
}

export async function knowledgeSuggestions(limit = 50) {
  return readQuery(
    `SELECT DISTINCT ON (i.ticket_id) i.ticket_id, i.output, i.model, i.created_at, t.subject, t.external_ticket_id
       FROM agent_insights i JOIN tickets t ON t.id = i.ticket_id
      WHERE i.agent = 'knowledge_gap' AND (i.output->>'gap_found')::boolean
      ORDER BY i.ticket_id, i.created_at DESC
      LIMIT $1`,
    [limit],
  );
}

/** Latest specialist outputs across tickets, newest first: the Agents page activity feed. */
export function recentInsights(limit = 20) {
  return readQuery<{ id: string; agent: string; model: string; output: unknown; latency_ms: number; created_at: string; ticket_id: string; subject: string; external_ticket_id: string }>(
    `SELECT i.id::text, i.agent, i.model, i.output, i.latency_ms, i.created_at, i.ticket_id, t.subject, t.external_ticket_id
       FROM agent_insights i JOIN tickets t ON t.id = i.ticket_id
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT $1`,
    [limit],
  );
}
