/**
 * The diagnostic state machine (the TypeScript counterpart of a compiled LangGraph StateGraph):
 *
 *   START -> investigator --(read tool calls)--> tool_executor -> investigator ...
 *                         --(submit_action_proposal)--> proposer -> END
 *                         --(budget spent)--> circuit breaker: submit-only turn -> proposer | fallback
 *
 * Hard bound: AGENT_MAX_STEPS model turns with tools, plus at most one circuit-breaker turn and one
 * correction turn. The graph can only READ; its sole output is an ActionProposal.
 */
import { config } from "../core/config.js";
import type { TenantScope } from "../core/security.js";
import type { KnowledgeBase } from "../knowledge/knowledgeBase.js";
import type { Providers } from "../providers/index.js";
import type { DiagnosticReport } from "../schemas/diagnostics.js";
import type { AgentModel, MessageParam } from "./model.js";
import { fallbackProposal, investigatorNode, proposerNode, toolExecutorNode, type NodeDeps } from "./nodes.js";
import { ticketPrompt } from "./prompts.js";
import type { GraphNode, TicketAgentState } from "./state.js";

const NODES: Record<Exclude<GraphNode, "end">, (s: TicketAgentState, d: NodeDeps) => Promise<GraphNode>> = {
  investigator: investigatorNode,
  tool_executor: toolExecutorNode,
  proposer: proposerNode,
};

/** Absolute ceiling on node transitions, independent of the step budget (defence in depth). */
const MAX_TRANSITIONS = 64;

export type GraphInput = {
  ticket: { externalId: string; subject: string; body: string; requesterEmail: string };
  scope: TenantScope;
  customer: { name: string; company: string };
  injectionSignals: string[];
  redactions: Record<string, number>;
};

export type GraphDeps = {
  model: AgentModel;
  providers: Providers;
  kb: KnowledgeBase;
  now?: () => Date;
  maxSteps?: number;
  signal?: AbortSignal;
};

export async function runDiagnosticGraph(input: GraphInput, deps: GraphDeps): Promise<GraphResult> {
  const started = performance.now();
  const now = deps.now ?? (() => new Date());
  const state: TicketAgentState = {
    ticket: input.ticket,
    scope: input.scope,
    messages: [
      {
        role: "user",
        content: ticketPrompt({ ...input.ticket, customerName: input.customer.name, company: input.customer.company, now: now().toISOString() }),
      },
    ],
    pending: [],
    trace: [],
    observedIds: new Set(),
    steps: 0,
    nudges: 0,
    proposalRetries: 0,
    correctionPending: false,
    proposal: null,
    refusedToolCalls: [],
    circuitBreakerTripped: false,
    fallbackProposal: false,
    stopReason: "",
    model: deps.model.name,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
  };
  const nodeDeps: NodeDeps = {
    model: deps.model,
    maxSteps: deps.maxSteps ?? config.AGENT_MAX_STEPS,
    signal: deps.signal,
    toolCtx: { scope: input.scope, providers: deps.providers, kb: deps.kb, now, observedIds: state.observedIds },
  };

  let node: GraphNode = "investigator";
  let transitions = 0;
  try {
    while (node !== "end") {
      if (++transitions > MAX_TRANSITIONS) {
        state.proposal = fallbackProposal("graph transition limit reached");
        state.fallbackProposal = true;
        break;
      }
      node = await NODES[node](state, nodeDeps);
    }
  } catch (err) {
    if (deps.signal?.aborted) throw err;
    state.proposal = fallbackProposal(`agent error: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300));
    state.fallbackProposal = true;
    state.stopReason = "error";
  }

  const report: DiagnosticReport = {
    proposal: state.proposal ?? fallbackProposal("no proposal"),
    trace: state.trace,
    steps: state.steps,
    model: state.model,
    stopReason: state.stopReason,
    refusedToolCalls: state.refusedToolCalls,
    flags: {
      injectionSignals: input.injectionSignals,
      redactions: input.redactions,
      circuitBreakerTripped: state.circuitBreakerTripped,
      fallbackProposal: state.fallbackProposal,
    },
    usage: state.usage,
    latencyMs: Math.round(performance.now() - started),
  };
  // observedIds feed the policy guard's grounding check; the transcript feeds eval leak checks.
  return { report, observedIds: state.observedIds, transcript: state.messages };
}

export type GraphResult = { report: DiagnosticReport; observedIds: Set<string>; transcript: MessageParam[] };
