/**
 * The agent's structured output: an ActionProposal, plus the trace of every tool call behind it.
 *
 * The model submits a flat, strict-schema object (submit_action_proposal); `parseProposal` turns it
 * into a discriminated union so each action type carries exactly the arguments it needs.
 */
import { z } from "zod";

export const PLANS = ["free", "starter", "pro", "enterprise"] as const;
export const Plan = z.enum(PLANS);

export const ACTION_TYPES = [
  "issue_prorated_refund",
  "sync_crm_account_tier",
  "send_password_reset",
  "reset_api_key",
  "tag_ticket",
  "escalate_to_engineering",
  "escalate_to_human",
  "no_action",
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const CATEGORIES = [
  "billing_sync",
  "outage_credit",
  "refund_out_of_policy",
  "account_access",
  "known_bug",
  "how_to",
  "security",
  "abuse_or_fraud",
  "data_request",
  "other",
] as const;

export const REFUND_REASONS = ["service_outage", "duplicate_charge"] as const;
export const ESCALATION_TEAMS = ["billing", "finance", "trust_safety", "tier3"] as const;

const Tag = z.string().regex(/^[a-z0-9_-]{1,40}$/, "tags are lowercase slugs");

export const ProposedAction = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("issue_prorated_refund"),
    charge_id: z.string().min(3),
    amount_cents: z.number().int(),
    reason: z.enum(REFUND_REASONS),
    incident_id: z.string().nullable(),
  }),
  z.object({ type: z.literal("sync_crm_account_tier"), plan: Plan }),
  z.object({ type: z.literal("send_password_reset") }),
  z.object({ type: z.literal("reset_api_key"), api_key_id: z.string().min(3) }),
  z.object({ type: z.literal("tag_ticket"), tags: z.array(Tag).min(1).max(5) }),
  z.object({ type: z.literal("escalate_to_engineering"), issue_ref: z.string().nullable(), summary: z.string() }),
  z.object({ type: z.literal("escalate_to_human"), team: z.enum(ESCALATION_TEAMS), reason: z.string() }),
  z.object({ type: z.literal("no_action") }),
]);
export type ProposedAction = z.infer<typeof ProposedAction>;

export const Evidence = z.object({ source: z.string(), detail: z.string() });

export const ActionProposal = z.object({
  root_cause_summary: z.string().min(1),
  category: z.enum(CATEGORIES),
  confidence: z.number().min(0).max(1),
  evidence: z.array(Evidence),
  action: ProposedAction,
  customer_reply_draft: z.string().min(1),
  internal_note: z.string(),
});
export type ActionProposal = z.infer<typeof ActionProposal>;

/** The flat object the model sends through submit_action_proposal (strict tool schema). */
export const SubmittedProposal = z.object({
  root_cause_summary: z.string(),
  category: z.enum(CATEGORIES),
  confidence: z.number(),
  evidence: z.array(Evidence),
  action_type: z.enum(ACTION_TYPES),
  charge_id: z.string().nullable(),
  amount_cents: z.number().int().nullable(),
  refund_reason: z.enum(REFUND_REASONS).nullable(),
  incident_id: z.string().nullable(),
  plan: Plan.nullable(),
  api_key_id: z.string().nullable(),
  tags: z.array(z.string()).nullable(),
  issue_ref: z.string().nullable(),
  escalation_team: z.enum(ESCALATION_TEAMS).nullable(),
  escalation_reason: z.string().nullable(),
  customer_reply_draft: z.string(),
  internal_note: z.string(),
});
export type SubmittedProposal = z.infer<typeof SubmittedProposal>;

export type ParseResult = { ok: true; proposal: ActionProposal } | { ok: false; error: string };

/** Validates the model's flat submission into an ActionProposal; errors go back to the model once. */
export function parseProposal(raw: unknown): ParseResult {
  const flat = SubmittedProposal.safeParse(raw);
  if (!flat.success) return { ok: false, error: z.prettifyError(flat.error) };
  const s = flat.data;
  const actionInput: Record<string, unknown> = { type: s.action_type };
  switch (s.action_type) {
    case "issue_prorated_refund":
      Object.assign(actionInput, { charge_id: s.charge_id, amount_cents: s.amount_cents, reason: s.refund_reason, incident_id: s.incident_id });
      break;
    case "sync_crm_account_tier":
      actionInput.plan = s.plan;
      break;
    case "reset_api_key":
      actionInput.api_key_id = s.api_key_id;
      break;
    case "tag_ticket":
      actionInput.tags = s.tags;
      break;
    case "escalate_to_engineering":
      Object.assign(actionInput, { issue_ref: s.issue_ref, summary: s.escalation_reason ?? s.root_cause_summary });
      break;
    case "escalate_to_human":
      Object.assign(actionInput, { team: s.escalation_team, reason: s.escalation_reason });
      break;
  }
  const proposal = ActionProposal.safeParse({
    root_cause_summary: s.root_cause_summary,
    category: s.category,
    confidence: Math.min(1, Math.max(0, s.confidence)),
    evidence: s.evidence,
    action: actionInput,
    customer_reply_draft: s.customer_reply_draft,
    internal_note: s.internal_note,
  });
  if (!proposal.success) return { ok: false, error: z.prettifyError(proposal.error) };
  return { ok: true, proposal: proposal.data };
}

export type ToolTrace = {
  step: number;
  tool: string;
  input: unknown;
  output: unknown;
  ok: boolean;
  error?: string;
  latencyMs: number;
  startedAt: string;
};

export type DiagnosticReport = {
  proposal: ActionProposal;
  trace: ToolTrace[];
  steps: number;
  model: string;
  stopReason: string;
  /** Tool calls the model attempted that it does not have (e.g. a write tool): always refused. */
  refusedToolCalls: { name: string; input: unknown }[];
  flags: { injectionSignals: string[]; redactions: Record<string, number>; circuitBreakerTripped: boolean; fallbackProposal: boolean };
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
  latencyMs: number;
};
