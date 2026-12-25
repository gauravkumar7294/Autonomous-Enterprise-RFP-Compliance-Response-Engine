/**
 * Operator decisions on approval cards.
 *
 * approve(): re-resolves the tenant, re-reads ground truth and re-runs the policy guard on the
 * (optionally edited) action; flips PENDING -> APPROVED under a row lock so exactly one click wins;
 * executes with the approval's idempotency key; records EXECUTED/FAILED and an audit entry.
 */
import { withTransaction } from "../core/database.js";
import { publish } from "../core/redisClient.js";
import type { TenantScope } from "../core/security.js";
import * as repo from "../db/repo.js";
import type { Providers } from "../providers/index.js";
import { ProposedAction } from "../schemas/diagnostics.js";
import { executeAction, type ExecutionOutcome } from "./actionExecutor.js";
import { policyFromConfig } from "./pipeline.js";
import { evaluate, gatherFacts, type GuardVerdict } from "./policyGuard.js";

export class ApprovalError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export type ApproveEdits = { reply?: string; amountCents?: number };

async function resolveScope(providers: Providers, email: string): Promise<TenantScope> {
  const c = await providers.internal.lookupCustomerByEmail(email);
  if (!c) throw new ApprovalError(409, "customer_not_found", "Requester no longer maps to a customer account");
  return { customerId: c.id, email: c.email, stripeCustomerId: c.stripeCustomerId, crmAccountId: c.crmAccountId };
}

export async function approve(
  approvalId: string,
  operator: string,
  edits: ApproveEdits,
  deps: { providers: Providers; now?: () => Date },
): Promise<{ approval: repo.ApprovalRow; outcome: ExecutionOutcome; verdict: GuardVerdict }> {
  const pre = await repo.getApproval(approvalId);
  if (!pre) throw new ApprovalError(404, "not_found", "Approval not found");
  if (pre.status !== "PENDING") throw new ApprovalError(409, "not_pending", `Approval is ${pre.status}`);
  const ticket = (await repo.getTicket(pre.ticket_id))!;
  const run = (await repo.getRun(pre.run_id))!;

  // Build the action to execute; operators may lower a refund amount, nothing else.
  const original = ProposedAction.parse({ ...pre.action_payload, follows: undefined });
  let action: ProposedAction = original;
  if (edits.amountCents !== undefined) {
    if (original.type !== "issue_prorated_refund") throw new ApprovalError(400, "invalid_edit", "Only refund amounts can be edited");
    if (!Number.isInteger(edits.amountCents) || edits.amountCents <= 0 || edits.amountCents > original.amount_cents) {
      throw new ApprovalError(400, "invalid_edit", "Edited amount must be a positive integer no larger than the proposed amount");
    }
    action = { ...original, amount_cents: edits.amountCents };
  }
  const reply = (edits.reply ?? pre.reply_draft).trim();
  if (!reply) throw new ApprovalError(400, "invalid_edit", "Reply cannot be empty");

  // Fresh facts, guard re-run (TOCTOU: the world may have changed since the proposal).
  const scope = await resolveScope(deps.providers, ticket.requester_email);
  const facts = await gatherFacts(scope, deps.providers, (deps.now ?? (() => new Date()))());
  const verdict = evaluate(
    action,
    facts,
    { observedIds: new Set(run.flags.observedIds ?? []), injectionSignals: run.flags.injectionSignals ?? [] },
    policyFromConfig(),
  );

  const approved = await withTransaction(async (db) => {
    const row = await repo.lockApproval(db, approvalId);
    if (!row || row.status !== "PENDING") throw new ApprovalError(409, "not_pending", `Approval is ${row?.status ?? "missing"}`);
    if (verdict.decision === "BLOCKED") {
      await repo.audit(db, { ticketId: ticket.id, runId: run.id, approvalId, actor: `operator:${operator}`, event: "guard.blocked_at_execution", payload: verdict });
      return null;
    }
    const updated = await db.query<repo.ApprovalRow>(
      `UPDATE approval_queue SET status = 'APPROVED', reviewed_by = $2, reviewed_at = now(), final_reply = $3, action_payload = $4, guard_verdict = $5
        WHERE id = $1 RETURNING *`,
      [approvalId, operator, reply, JSON.stringify(action), JSON.stringify(verdict)],
    );
    await repo.audit(db, {
      ticketId: ticket.id,
      runId: run.id,
      approvalId,
      actor: `operator:${operator}`,
      event: "operator.approved",
      payload: { action, edited: { reply: edits.reply !== undefined && edits.reply !== pre.reply_draft, amount: edits.amountCents !== undefined } },
    });
    return updated.rows[0]!;
  });
  if (!approved) throw new ApprovalError(409, "guard_blocked", "Policy guard blocked this action with current data", verdict);

  const outcome = await executeAction({
    action,
    scope,
    providers: deps.providers,
    externalTicketId: ticket.external_ticket_id,
    idempotencyKey: approved.idempotency_key,
    reply,
  });

  const finalRow = await withTransaction(async (db) => {
    const res = await db.query<repo.ApprovalRow>(
      `UPDATE approval_queue SET status = $2, execution_result = $3, executed_at = now() WHERE id = $1 RETURNING *`,
      [approvalId, outcome.ok ? "EXECUTED" : "FAILED", JSON.stringify(outcome)],
    );
    const escalated = action.type === "escalate_to_engineering" || action.type === "escalate_to_human";
    await repo.setTicketStatus(ticket.id, !outcome.ok ? "FAILED" : escalated ? "ESCALATED" : "RESOLVED", db);
    await repo.audit(db, {
      ticketId: ticket.id,
      runId: run.id,
      approvalId,
      actor: "system:executor",
      event: outcome.ok ? "action.executed" : "action.failed",
      payload: outcome,
    });
    return res.rows[0]!;
  });

  await publish({ type: "approval.updated", ticketId: ticket.id, approvalId, status: finalRow.status });
  return { approval: finalRow, outcome, verdict };
}

export async function reject(approvalId: string, operator: string, note: string | undefined): Promise<repo.ApprovalRow> {
  const row = await withTransaction(async (db) => {
    const a = await repo.lockApproval(db, approvalId);
    if (!a) throw new ApprovalError(404, "not_found", "Approval not found");
    if (a.status !== "PENDING") throw new ApprovalError(409, "not_pending", `Approval is ${a.status}`);
    const res = await db.query<repo.ApprovalRow>(
      `UPDATE approval_queue SET status = 'REJECTED', reviewed_by = $2, reviewed_at = now(), review_note = $3 WHERE id = $1 RETURNING *`,
      [approvalId, operator, note ?? null],
    );
    await repo.setTicketStatus(a.ticket_id, "OPEN", db);
    await repo.audit(db, { ticketId: a.ticket_id, runId: a.run_id, approvalId, actor: `operator:${operator}`, event: "operator.rejected", payload: { note: note ?? null } });
    return res.rows[0]!;
  });
  await publish({ type: "approval.updated", ticketId: row.ticket_id, approvalId, status: "REJECTED" });
  return row;
}
