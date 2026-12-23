/**
 * Specialist agents that run after the diagnostic agent. They are advisory: each gets the redacted
 * ticket and the diagnosis, has no tools, and returns one structured object for the operator.
 * Nothing they return can execute a write; the policy guard and the approval flow are unchanged.
 */
import { z } from "zod";
import type { GuardVerdict } from "../../services/policyGuard.js";
import type { ActionProposal } from "../../schemas/diagnostics.js";

export const TriageOutput = z.object({
  priority: z.enum(["P1", "P2", "P3", "P4"]),
  sentiment: z.enum(["angry", "frustrated", "neutral", "positive"]),
  urgency: z.enum(["critical", "high", "medium", "low"]),
  language: z.string(),
  intents: z.array(z.string()),
  reasoning: z.string(),
});
export type TriageOutput = z.infer<typeof TriageOutput>;

export const ReplyQaOutput = z.object({
  score: z.number().int(),
  verdict: z.enum(["send", "revise", "block"]),
  issues: z.array(z.object({ severity: z.enum(["info", "warn", "critical"]), message: z.string() })),
  suggested_reply: z.string().nullable(),
});
export type ReplyQaOutput = z.infer<typeof ReplyQaOutput>;

export const ChurnOutput = z.object({
  risk: z.enum(["low", "medium", "high"]),
  score: z.number().int(),
  drivers: z.array(z.string()),
  retention_play: z.string(),
});
export type ChurnOutput = z.infer<typeof ChurnOutput>;

export const SummaryOutput = z.object({
  tldr: z.string(),
  key_facts: z.array(z.string()),
  next_steps: z.array(z.string()),
});
export type SummaryOutput = z.infer<typeof SummaryOutput>;

export const KnowledgeGapOutput = z.object({
  gap_found: z.boolean(),
  title: z.string().nullable(),
  outline: z.array(z.string()),
  rationale: z.string(),
});
export type KnowledgeGapOutput = z.infer<typeof KnowledgeGapOutput>;

export const SPECIALISTS = {
  triage: TriageOutput,
  reply_qa: ReplyQaOutput,
  churn_risk: ChurnOutput,
  handoff_summary: SummaryOutput,
  knowledge_gap: KnowledgeGapOutput,
} as const;
export type SpecialistId = keyof typeof SPECIALISTS;
export const SPECIALIST_IDS = Object.keys(SPECIALISTS) as SpecialistId[];
export type SpecialistOutput<K extends SpecialistId> = z.infer<(typeof SPECIALISTS)[K]>;

/** Everything a specialist may see. Text is already redacted; no ids that would enable a write. */
export type FleetContext = {
  subject: string;
  body: string;
  customer: { name: string; company: string } | null;
  plan: string | null;
  priorTickets30d: number;
  proposal: ActionProposal;
  verdict: GuardVerdict;
  /** Tool names called, and whether SOP / known-bug retrieval found anything relevant. */
  toolsUsed: string[];
  sopHits: { id: string; score: number }[];
  bugHits: { id: string; score: number }[];
  injectionSignals: string[];
};

export type FleetResult = {
  agent: SpecialistId;
  model: string;
  output: unknown;
  latencyMs: number;
  error?: string;
};

/** Clamps model output into the ranges the UI expects (the schema can't carry numeric bounds). */
export function normalize<K extends SpecialistId>(agent: K, out: SpecialistOutput<K>): SpecialistOutput<K> {
  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  switch (agent) {
    case "triage": {
      const o = out as TriageOutput;
      return { ...o, intents: o.intents.slice(0, 5) } as SpecialistOutput<K>;
    }
    case "reply_qa": {
      const o = out as ReplyQaOutput;
      return { ...o, score: clamp(o.score), issues: o.issues.slice(0, 8) } as SpecialistOutput<K>;
    }
    case "churn_risk": {
      const o = out as ChurnOutput;
      return { ...o, score: clamp(o.score), drivers: o.drivers.slice(0, 6) } as SpecialistOutput<K>;
    }
    case "handoff_summary": {
      const o = out as SummaryOutput;
      return { ...o, key_facts: o.key_facts.slice(0, 6), next_steps: o.next_steps.slice(0, 5) } as SpecialistOutput<K>;
    }
    default:
      return out;
  }
}
