/**
 * Graph nodes. Each takes the state, mutates it, and returns the next node.
 *
 *   investigator  -> model turn (read tools + submit tool only; write tools do not exist here)
 *   tool_executor -> runs read tools in parallel, returns all results in ONE user message
 *   proposer      -> validates submit_action_proposal; one corrective retry, then fallback
 */
import type { ActionProposal } from "../schemas/diagnostics.js";
import { parseProposal } from "../schemas/diagnostics.js";
import { READ_TOOL_DEFINITIONS, SUBMIT_TOOL_DEFINITION, SUBMIT_TOOL_NAME } from "../schemas/tools.js";
import { isReadTool, runReadTool, type ToolContext } from "../tools/readTools.js";
import type { AgentModel } from "./model.js";
import { SYSTEM_PROMPT } from "./prompts.js";
import type { GraphNode, TicketAgentState } from "./state.js";

export type NodeDeps = { model: AgentModel; toolCtx: ToolContext; maxSteps: number; signal?: AbortSignal };

const MAX_TOOL_OUTPUT_CHARS = 12_000;

export function fallbackProposal(reason: string): ActionProposal {
  return {
    root_cause_summary: `Automated diagnosis did not complete: ${reason}`,
    category: "other",
    confidence: 0,
    evidence: [],
    action: { type: "escalate_to_human", team: "tier3", reason: `Copilot could not finish: ${reason}` },
    customer_reply_draft:
      "Thanks for reaching out, and sorry for the trouble. A member of our support team is looking into this now and will follow up with you shortly.",
    internal_note: `Fallback proposal (${reason}). Investigate manually.`,
  };
}

function toolResultMessage(results: { id: string; content: string; isError: boolean }[]) {
  return {
    role: "user" as const,
    content: results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.content, is_error: r.isError })),
  };
}

/** Adds text to the trailing user turn (after tool results) or starts a new user turn. */
function appendUserText(state: TicketAgentState, text: string) {
  const last = state.messages.at(-1);
  if (last?.role === "user" && Array.isArray(last.content)) last.content.push({ type: "text", text });
  else state.messages.push({ role: "user", content: [{ type: "text", text }] });
}

export async function investigatorNode(state: TicketAgentState, deps: NodeDeps): Promise<GraphNode> {
  const budgetLeft = state.steps < deps.maxSteps;
  if (state.correctionPending) {
    state.correctionPending = false; // one corrective turn is allowed even past the budget
  } else if (!budgetLeft && !state.circuitBreakerTripped) {
    // Circuit breaker: no more read tools. The model gets one turn with only the submit tool.
    state.circuitBreakerTripped = true;
    appendUserText(
      state,
      "Step budget exhausted. Do not call any more investigation tools. Submit your proposal now with submit_action_proposal, based on the evidence so far (escalate if it is insufficient).",
    );
  } else if (!budgetLeft) {
    state.proposal = fallbackProposal("step budget exhausted without a proposal");
    state.fallbackProposal = true;
    return "end";
  }

  const tools = state.circuitBreakerTripped ? [SUBMIT_TOOL_DEFINITION] : [...READ_TOOL_DEFINITIONS, SUBMIT_TOOL_DEFINITION];
  const turn = await deps.model.respond({ system: SYSTEM_PROMPT, messages: state.messages, tools }, deps.signal);
  state.steps++;
  state.model = turn.model;
  state.stopReason = turn.stopReason;
  state.usage.inputTokens += turn.usage.inputTokens;
  state.usage.outputTokens += turn.usage.outputTokens;
  state.usage.cacheReadTokens += turn.usage.cacheReadTokens;
  state.messages.push({ role: "assistant", content: turn.assistantContent });

  if (turn.stopReason === "refusal") {
    state.proposal = fallbackProposal("the model declined this request");
    state.fallbackProposal = true;
    return "end";
  }

  state.pending = turn.toolCalls;
  if (turn.toolCalls.some((c) => c.name === SUBMIT_TOOL_NAME)) return "proposer";
  if (turn.toolCalls.length) return "tool_executor";

  if (state.nudges < 1) {
    state.nudges++;
    appendUserText(state, "Finish by calling submit_action_proposal with exactly one action.");
    state.correctionPending = true;
    return "investigator";
  }
  state.proposal = fallbackProposal("the model ended without submitting a proposal");
  state.fallbackProposal = true;
  return "end";
}

export async function toolExecutorNode(state: TicketAgentState, deps: NodeDeps): Promise<GraphNode> {
  const results = await Promise.all(
    state.pending.map(async (call) => {
      const startedAt = new Date().toISOString();
      const t0 = performance.now();
      if (!isReadTool(call.name)) {
        // e.g. a hallucinated "issue_refund": write tools are not available to the agent at all.
        state.refusedToolCalls.push({ name: call.name, input: call.input });
        const error = `Tool "${call.name}" is not available. You can only investigate with read-only tools and propose actions through ${SUBMIT_TOOL_NAME}.`;
        state.trace.push({ step: state.steps, tool: call.name, input: call.input, output: null, ok: false, error, latencyMs: 0, startedAt });
        return { id: call.id, content: error, isError: true };
      }
      const r = await runReadTool(call.name, call.input, deps.toolCtx);
      const latencyMs = Math.round(performance.now() - t0);
      state.trace.push({
        step: state.steps,
        tool: call.name,
        input: call.input,
        output: r.ok ? r.output : null,
        ok: r.ok,
        ...(r.ok ? {} : { error: r.error }),
        latencyMs,
        startedAt,
      });
      let content = r.ok ? JSON.stringify(r.output) : r.error;
      if (content.length > MAX_TOOL_OUTPUT_CHARS) content = content.slice(0, MAX_TOOL_OUTPUT_CHARS) + " …[truncated]";
      return { id: call.id, content, isError: !r.ok };
    }),
  );
  state.pending = [];
  state.messages.push(toolResultMessage(results));
  return "investigator";
}

export async function proposerNode(state: TicketAgentState, _deps: NodeDeps): Promise<GraphNode> {
  const submit = state.pending.find((c) => c.name === SUBMIT_TOOL_NAME)!;
  const parsed = parseProposal(submit.input);
  if (parsed.ok) {
    state.proposal = parsed.proposal;
    state.pending = [];
    return "end";
  }
  if (state.proposalRetries < 1) {
    state.proposalRetries++;
    // Every tool_use in the turn needs a result; only the submit call gets the validation error.
    const results = state.pending.map((c) => ({
      id: c.id,
      content: c.id === submit.id ? `Invalid proposal, fix and resubmit: ${parsed.error}` : "Not executed: submit_action_proposal must be the only call in its turn.",
      isError: true,
    }));
    state.pending = [];
    state.messages.push(toolResultMessage(results));
    state.correctionPending = true;
    return "investigator";
  }
  state.proposal = fallbackProposal(`invalid proposal: ${parsed.error.slice(0, 200)}`);
  state.fallbackProposal = true;
  return "end";
}
