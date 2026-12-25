import type pg from "pg";
import { pool, query, queryOne, readQuery, type Queryable } from "../core/database.js";

export type TicketSource = "zendesk" | "intercom" | "mock";
export type TicketStatus = "OPEN" | "DIAGNOSING" | "DIAGNOSED" | "AWAITING_APPROVAL" | "RESOLVED" | "ESCALATED" | "FAILED";
export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED" | "EXECUTED" | "FAILED" | "SUPERSEDED";

export type TicketRow = {
  id: string;
  source: TicketSource;
  external_ticket_id: string;
  customer_id: string | null;
  requester_email: string;
  subject: string;
  latest_message: string;
  messages: { at: string; body: string }[];
  status: TicketStatus;
  created_at: string;
  updated_at: string;
};

export type RunRow = {
  id: string;
  ticket_id: string;
  model: string;
  root_cause_summary: string;
  category: string;
  confidence: number;
  diagnostic_trace: unknown;
  proposed_action: unknown;
  guard_verdict: unknown;
  draft_reply: string;
  internal_note: string;
  flags: { observedIds?: string[]; injectionSignals?: string[]; [k: string]: unknown };
  steps: number;
  stop_reason: string;
  usage: unknown;
  latency_ms: number;
  created_at: string;
};

export type ApprovalRow = {
  id: string;
  run_id: string;
  ticket_id: string;
  action_type: string;
  action_payload: Record<string, unknown>;
  risk_level: "LOW" | "HIGH";
  status: ApprovalStatus;
  guard_verdict: unknown;
  reply_draft: string;
  final_reply: string | null;
  idempotency_key: string;
  execution_result: unknown;
  reviewed_by: string | null;
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  executed_at: string | null;
};

/** Records an inbound message (already redacted) and returns the ticket. */
export async function upsertTicketMessage(input: {
  source: TicketSource;
  externalId: string;
  requesterEmail: string;
  subject: string;
  body: string;
}): Promise<TicketRow> {
  const msg = JSON.stringify([{ at: new Date().toISOString(), body: input.body }]);
  const row = await queryOne<TicketRow>(
    `INSERT INTO tickets (source, external_ticket_id, requester_email, subject, latest_message, messages)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (source, external_ticket_id) DO UPDATE
       SET latest_message = EXCLUDED.latest_message,
           messages = tickets.messages || EXCLUDED.messages,
           subject = EXCLUDED.subject,
           status = CASE WHEN tickets.status IN ('RESOLVED', 'ESCALATED', 'FAILED') THEN 'OPEN' ELSE tickets.status END,
           updated_at = now()
     RETURNING *`,
    [input.source, input.externalId, input.requesterEmail.toLowerCase(), input.subject, input.body, msg],
  );
  return row!;
}

export const getTicket = (id: string, db: Queryable = pool) => queryOne<TicketRow>("SELECT * FROM tickets WHERE id = $1", [id], db);

export async function setTicketStatus(id: string, status: TicketStatus, db: Queryable = pool, customerId?: string | null) {
  await query(
    `UPDATE tickets SET status = $2, updated_at = now(), customer_id = COALESCE($3, customer_id) WHERE id = $1`,
    [id, status, customerId ?? null],
    db,
  );
}

export async function insertRun(db: Queryable, r: Omit<RunRow, "id" | "created_at">): Promise<string> {
  const row = await queryOne<{ id: string }>(
    `INSERT INTO agent_runs (ticket_id, model, root_cause_summary, category, confidence, diagnostic_trace, proposed_action,
                             guard_verdict, draft_reply, internal_note, flags, steps, stop_reason, usage, latency_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [
      r.ticket_id, r.model, r.root_cause_summary, r.category, r.confidence, JSON.stringify(r.diagnostic_trace),
      JSON.stringify(r.proposed_action), JSON.stringify(r.guard_verdict), r.draft_reply, r.internal_note,
      JSON.stringify(r.flags), r.steps, r.stop_reason, JSON.stringify(r.usage), r.latency_ms,
    ],
    db,
  );
  return row!.id;
}

export async function supersedePending(db: Queryable, ticketId: string): Promise<string[]> {
  const rows = await query<{ id: string }>(
    `UPDATE approval_queue SET status = 'SUPERSEDED', reviewed_at = now() WHERE ticket_id = $1 AND status = 'PENDING' RETURNING id`,
    [ticketId],
    db,
  );
  return rows.map((r) => r.id);
}

export async function insertApproval(
  db: Queryable,
  a: { runId: string; ticketId: string; actionType: string; payload: unknown; risk: "LOW" | "HIGH"; status: ApprovalStatus; verdict: unknown; replyDraft: string; idempotencyKey: string; reviewedBy?: string },
): Promise<ApprovalRow> {
  const row = await queryOne<ApprovalRow>(
    `INSERT INTO approval_queue (run_id, ticket_id, action_type, action_payload, risk_level, status, guard_verdict, reply_draft, idempotency_key, reviewed_by, reviewed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, CASE WHEN $10::text IS NULL THEN NULL ELSE now() END) RETURNING *`,
    [a.runId, a.ticketId, a.actionType, JSON.stringify(a.payload), a.risk, a.status, JSON.stringify(a.verdict), a.replyDraft, a.idempotencyKey, a.reviewedBy ?? null],
    db,
  );
  return row!;
}

export const lockApproval = (db: pg.PoolClient, id: string) =>
  queryOne<ApprovalRow>("SELECT * FROM approval_queue WHERE id = $1 FOR UPDATE", [id], db);

export const getApproval = (id: string) => queryOne<ApprovalRow>("SELECT * FROM approval_queue WHERE id = $1", [id]);
export const getRun = (id: string) => queryOne<RunRow>("SELECT * FROM agent_runs WHERE id = $1", [id]);

export async function audit(
  db: Queryable,
  e: { ticketId: string | null; runId?: string | null; approvalId?: string | null; actor: string; event: string; payload?: unknown },
) {
  await query(
    `INSERT INTO action_audit_logs (ticket_id, run_id, approval_id, actor, event, payload) VALUES ($1,$2,$3,$4,$5,$6)`,
    [e.ticketId, e.runId ?? null, e.approvalId ?? null, e.actor, e.event, JSON.stringify(e.payload ?? {})],
    db,
  );
}

export async function listTickets(limit = 50) {
  return query(
    `SELECT t.id, t.source, t.external_ticket_id, t.requester_email, t.subject, t.status, t.updated_at, t.created_at,
            r.category, r.confidence, r.proposed_action->>'type' AS action_type,
            a.id AS pending_approval_id, a.risk_level AS pending_risk,
            tri.output->>'priority' AS priority, tri.output->>'sentiment' AS sentiment,
            ch.output->>'risk' AS churn_risk
       FROM tickets t
       LEFT JOIN LATERAL (SELECT * FROM agent_runs WHERE ticket_id = t.id ORDER BY created_at DESC LIMIT 1) r ON true
       LEFT JOIN LATERAL (SELECT output FROM agent_insights WHERE ticket_id = t.id AND agent = 'triage' ORDER BY created_at DESC LIMIT 1) tri ON true
       LEFT JOIN LATERAL (SELECT output FROM agent_insights WHERE ticket_id = t.id AND agent = 'churn_risk' ORDER BY created_at DESC LIMIT 1) ch ON true
       LEFT JOIN approval_queue a ON a.ticket_id = t.id AND a.status = 'PENDING'
      ORDER BY t.updated_at DESC
      LIMIT $1`,
    [limit],
  );
}

export async function ticketDetail(id: string) {
  const ticket = await getTicket(id);
  if (!ticket) return null;
  const [runs, approvals, auditLog, insights] = await Promise.all([
    query<RunRow>("SELECT * FROM agent_runs WHERE ticket_id = $1 ORDER BY created_at DESC LIMIT 5", [id]),
    query<ApprovalRow>("SELECT * FROM approval_queue WHERE ticket_id = $1 ORDER BY created_at DESC", [id]),
    query("SELECT * FROM action_audit_logs WHERE ticket_id = $1 ORDER BY id DESC LIMIT 100", [id]),
    // Latest output of each specialist agent for this ticket.
    query("SELECT DISTINCT ON (agent) id, run_id, agent, model, output, latency_ms, created_at FROM agent_insights WHERE ticket_id = $1 ORDER BY agent, created_at DESC", [id]),
  ]);
  // observedIds are an internal guard input, not UI material.
  return { ticket, runs: runs.map(({ flags: { observedIds: _o, ...flags }, ...r }) => ({ ...r, flags })), approvals, audit: auditLog, insights };
}

export async function listAudit(limit = 100, beforeId?: string) {
  return readQuery(
    `SELECT l.*, t.external_ticket_id, t.requester_email
       FROM action_audit_logs l LEFT JOIN tickets t ON t.id = l.ticket_id
      WHERE ($2::bigint IS NULL OR l.id < $2::bigint)
      ORDER BY l.id DESC LIMIT $1`,
    [limit, beforeId ?? null],
  );
}
