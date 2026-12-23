/**
 * Ticket -> diagnosis -> guarded proposal. Pure with respect to our database: the worker persists
 * the result; evals call this directly against an in-memory mock SaaS.
 */
import { runDiagnosticGraph, type GraphResult } from "../agents/graph.js";
import { HeuristicModel } from "../agents/heuristicModel.js";
import { ClaudeModel, type AgentModel } from "../agents/model.js";
import { config, useClaude } from "../core/config.js";
import { detectInjection, redact, type TenantScope } from "../core/security.js";
import type { KnowledgeBase } from "../knowledge/knowledgeBase.js";
import type { Providers } from "../providers/index.js";
import type { DiagnosticReport } from "../schemas/diagnostics.js";
import { evaluate, gatherFacts, RISK, type GuardPolicy, type GuardVerdict } from "./policyGuard.js";

export type TicketInput = { externalTicketId: string; subject: string; body: string; requesterEmail: string };

export type PipelineDeps = {
  providers: Providers;
  kb: KnowledgeBase;
  model: AgentModel;
  now?: () => Date;
  policy?: GuardPolicy;
  maxSteps?: number;
  signal?: AbortSignal;
};

export type PipelineResult = {
  scope: TenantScope | null;
  customer: { name: string; company: string } | null;
  redactedSubject: string;
  redactedBody: string;
  report: DiagnosticReport;
  verdict: GuardVerdict;
  graph: GraphResult | null;
};

export const policyFromConfig = (): GuardPolicy => ({
  writeActionsEnabled: config.WRITE_ACTIONS_ENABLED,
  autoExecuteLowRisk: config.AUTO_EXECUTE_LOW_RISK,
  refundMaxCents: config.REFUND_MAX_CENTS,
  outageMinDowntimeMinutes: config.OUTAGE_MIN_DOWNTIME_MINUTES,
  maxPasswordResetsPerHour: config.MAX_PASSWORD_RESETS_PER_HOUR,
});

export const defaultModel = (): AgentModel => (useClaude() ? new ClaudeModel() : new HeuristicModel());

export async function diagnoseTicket(input: TicketInput, deps: PipelineDeps): Promise<PipelineResult> {
  const now = deps.now ?? (() => new Date());
  const policy = deps.policy ?? policyFromConfig();
  const subject = redact(input.subject);
  const body = redact(input.body);
  const redactions = { ...subject.redactions };
  for (const [k, v] of Object.entries(body.redactions)) redactions[k] = (redactions[k] ?? 0) + v;
  const injectionSignals = detectInjection(`${input.subject}\n${input.body}`);

  // Tenant scope comes from our CRM, keyed by the requester's email: never from the model.
  const customer = await deps.providers.internal.lookupCustomerByEmail(input.requesterEmail);
  if (!customer) {
    const report: DiagnosticReport = {
      proposal: {
        root_cause_summary: "Requester email does not match any customer account; no account data was accessed.",
        category: "other",
        confidence: 1,
        evidence: [],
        action: { type: "no_action" },
        customer_reply_draft:
          "Hi there,\n\nThanks for getting in touch. We couldn't find an account for this email address. Could you reply from the email you use to sign in, or tell us your workspace name?\n\nBest,\nThe Support Team",
        internal_note: "Unknown requester. Agent did not run.",
      },
      trace: [],
      steps: 0,
      model: "none",
      stopReason: "unknown_customer",
      refusedToolCalls: [],
      flags: { injectionSignals, redactions, circuitBreakerTripped: false, fallbackProposal: false },
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      latencyMs: 0,
    };
    return {
      scope: null,
      customer: null,
      redactedSubject: subject.text,
      redactedBody: body.text,
      report,
      verdict: { decision: "NO_ACTION", risk: "LOW", violations: [], warnings: [], computed: {} },
      graph: null,
    };
  }

  const scope: TenantScope = {
    customerId: customer.id,
    email: customer.email,
    stripeCustomerId: customer.stripeCustomerId,
    crmAccountId: customer.crmAccountId,
  };
  const graph = await runDiagnosticGraph(
    {
      ticket: { externalId: input.externalTicketId, subject: subject.text, body: body.text, requesterEmail: input.requesterEmail },
      scope,
      customer: { name: customer.name, company: customer.company },
      injectionSignals,
      redactions,
    },
    { model: deps.model, providers: deps.providers, kb: deps.kb, now, maxSteps: deps.maxSteps, signal: deps.signal },
  );

  let verdict: GuardVerdict;
  try {
    const facts = await gatherFacts(scope, deps.providers, now());
    verdict = evaluate(graph.report.proposal.action, facts, { observedIds: graph.observedIds, injectionSignals }, policy);
  } catch (err) {
    // Fail closed: if ground truth can't be read, nothing executes.
    verdict = {
      decision: "BLOCKED",
      risk: RISK[graph.report.proposal.action.type],
      violations: [{ rule: "facts_unavailable", message: `could not verify against providers: ${err instanceof Error ? err.message : String(err)}` }],
      warnings: [],
      computed: {},
    };
  }

  return {
    scope,
    customer: { name: customer.name, company: customer.company },
    redactedSubject: subject.text,
    redactedBody: body.text,
    report: graph.report,
    verdict,
    graph,
  };
}
