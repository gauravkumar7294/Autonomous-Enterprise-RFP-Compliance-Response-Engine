import type { TenantScope } from "../core/security.js";
import type { ActionProposal, ToolTrace } from "../schemas/diagnostics.js";
import type { MessageParam } from "./model.js";

export type GraphNode = "investigator" | "tool_executor" | "proposer" | "end";

/** Everything the diagnostic state machine carries between nodes. */
export type TicketAgentState = {
  ticket: { externalId: string; subject: string; body: string; requesterEmail: string };
  scope: TenantScope;
  messages: MessageParam[];
  /** Tool calls from the latest model turn, waiting for tool_executor / proposer. */
  pending: { id: string; name: string; input: unknown }[];
  trace: ToolTrace[];
  observedIds: Set<string>;
  steps: number;
  nudges: number;
  proposalRetries: number;
  /** The next model turn is a correction (nudge or invalid proposal) and may exceed the budget. */
  correctionPending: boolean;
  proposal: ActionProposal | null;
  refusedToolCalls: { name: string; input: unknown }[];
  circuitBreakerTripped: boolean;
  fallbackProposal: boolean;
  stopReason: string;
  model: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
};
