/**
 * Worker-side processing of one ticket: diagnose, persist the run and guard verdict, then either
 * auto-execute (LOW risk, guard says AUTO_EXECUTE) or queue an approval card for the operator.
 *
 * AI-written replies are never sent without a human: an auto-executed action is followed by a
 * "send reply" card.
 */
import { pool, withTransaction } from "../core/database.js";
import { publish } from "../core/redisClient.js";
import * as repo from "../db/repo.js";
import type { KnowledgeBase } from "../knowledge/knowledgeBase.js";
import type { Providers } from "../providers/index.js";
import type { AgentModel } from "../agents/model.js";
import { buildFleetContext, runFleet } from "../agents/fleet/index.js";
import type { ClaudeSpecialists } from "../agents/fleet/claude.js";
import * as fleetRepo from "../db/fleetRepo.js";
import { config } from "../core/config.js";
import { executeAction } from "./actionExecutor.js";
import { diagnoseTicket } from "./pipeline.js";
import { recordRun, specialistRuns } from "../core/metrics.js";

export type ProcessorDeps = {
  providers: Providers;
  kb: KnowledgeBase;
  model: AgentModel;
  /** Claude-backed specialists; null runs the deterministic versions. */
  specialists?: ClaudeSpecialists | null;
  log?: (msg: string, extra?: unknown) => void;
};

export async function processTicket(ticketId: string, deps: ProcessorDeps): Promise<void> {
  const ticket = await repo.getTicket(ticketId);
  if (!ticket) return;
  await repo.setTicketStatus(ticket.id, "DIAGNOSING");
  await publish({ type: "run.started", ticketId: ticket.id });

  // The agent sees the whole (redacted) thread, so follow-ups collapsed by the debounce are included.
  const body =
    ticket.messages.length > 1
      ? ticket.messages.map((m, i) => (i === 0 ? m.body : `--- Follow-up (${m.at}) ---\n${m.body}`)).join("\n\n")
      : ticket.latest_message;

  let result;
  try {
    result = await diagnoseTicket(
      { externalTicketId: ticket.external_ticket_id, subject: ticket.subject, body, requesterEmail: ticket.requester_email },
      deps,
    );
  } catch (err) {
    await repo.setTicketStatus(ticket.id, "FAILED");
    await repo.audit(pool, {
      ticketId: ticket.id,
      actor: "system",
      event: "agent.failed",
      payload: { error: err instanceof Error ? err.message : String(err) },
    });
    await publish({ type: "ticket.updated", ticketId: ticket.id, status: "FAILED" });
    throw err;
  }

  const { report, verdict, graph, scope, customer, redactedSubject, redactedBody } = result;
  recordRun({ model: report.model, decision: verdict.decision, action: report.proposal.action.type, steps: report.steps, usage: report.usage, flags: report.flags });
  const p = report.proposal;
  const actor = `agent:${report.model}`;

  const { runId, approval } = await withTransaction(async (db) => {
    const runId = await repo.insertRun(db, {
      ticket_id: ticket.id,
      model: report.model,
      root_cause_summary: p.root_cause_summary,
      category: p.category,
      confidence: p.confidence,
      diagnostic_trace: report.trace,
      proposed_action: p.action,
      guard_verdict: verdict,
      draft_reply: p.customer_reply_draft,
      internal_note: p.internal_note,
      flags: { ...report.flags, refusedToolCalls: report.refusedToolCalls, evidence: p.evidence, observedIds: graph ? [...graph.observedIds] : [] },
      steps: report.steps,
      stop_reason: report.stopReason,
      usage: report.usage,
      latency_ms: report.latencyMs,
    });
    const superseded = await repo.supersedePending(db, ticket.id);
    await repo.audit(db, {
      ticketId: ticket.id,
      runId,
      actor,
      event: "agent.proposed",
      payload: { action: p.action, category: p.category, confidence: p.confidence, steps: report.steps, superseded, refusedToolCalls: report.refusedToolCalls },
    });
    await repo.audit(db, { ticketId: ticket.id, runId, actor: "system:policy_guard", event: `guard.${verdict.decision.toLowerCase()}`, payload: verdict });

    const auto = verdict.decision === "AUTO_EXECUTE";
    const approval = await repo.insertApproval(db, {
      runId,
      ticketId: ticket.id,
      actionType: p.action.type,
      payload: p.action,
      risk: verdict.risk,
      status: auto ? "APPROVED" : "PENDING",
      verdict,
      replyDraft: p.customer_reply_draft,
      idempotencyKey: `approval:${runId}`,
      reviewedBy: auto ? "system:auto" : undefined,
    });
    await repo.setTicketStatus(ticket.id, auto ? "DIAGNOSED" : "AWAITING_APPROVAL", db, scope?.customerId ?? null);
    return { runId, approval };
  });

  if (approval.status === "APPROVED" && scope) {
    const outcome = await executeAction({
      action: p.action,
      scope,
      providers: deps.providers,
      externalTicketId: ticket.external_ticket_id,
      idempotencyKey: approval.idempotency_key,
      reply: null,
    });
    await withTransaction(async (db) => {
      await db.query(`UPDATE approval_queue SET status = $2, execution_result = $3, executed_at = now() WHERE id = $1`, [
        approval.id,
        outcome.ok ? "EXECUTED" : "FAILED",
        JSON.stringify(outcome),
      ]);
      await repo.audit(db, { ticketId: ticket.id, runId, approvalId: approval.id, actor: "system:auto", event: outcome.ok ? "action.auto_executed" : "action.failed", payload: outcome });
      // The reply still needs a human: queue a reply-only card.
      await repo.insertApproval(db, {
        runId,
        ticketId: ticket.id,
        actionType: "no_action",
        payload: { type: "no_action", follows: approval.id },
        risk: "LOW",
        status: "PENDING",
        verdict: { decision: "NO_ACTION", risk: "LOW", violations: [], warnings: outcome.ok ? [] : ["The auto-executed action failed; check before replying."], computed: {} },
        replyDraft: p.customer_reply_draft,
        idempotencyKey: `approval:${runId}:reply`,
      });
      await repo.setTicketStatus(ticket.id, "AWAITING_APPROVAL", db);
    });
  }

  await publish({ type: "run.completed", ticketId: ticket.id, runId, decision: verdict.decision });

  // Specialist fleet: advisory, read-only, isolated. Never blocks or changes the action above.
  if (config.FLEET_ENABLED) {
    try {
      const enabled = await fleetRepo.enabledAgents();
      const ctx = buildFleetContext({
        subject: redactedSubject,
        body: redactedBody,
        customer,
        report,
        verdict,
        priorTickets30d: await fleetRepo.priorTickets30d(ticket.requester_email, ticket.id),
      });
      const results = await runFleet(ctx, { enabled, claude: deps.specialists ?? null });
      await fleetRepo.insertInsights(pool, ticket.id, runId, results);
      for (const r of results) {
        specialistRuns.inc({ agent: r.agent, outcome: r.error ? "fallback" : "ok" });
        if (r.error) deps.log?.("specialist fell back to heuristic", { agent: r.agent, error: r.error });
      }
      await publish({ type: "insights.updated", ticketId: ticket.id, runId });
    } catch (err) {
      deps.log?.("specialist fleet failed", { ticketId: ticket.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  deps.log?.("ticket processed", { ticketId: ticket.id, action: p.action.type, decision: verdict.decision, steps: report.steps });
}
