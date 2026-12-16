import { Annotation } from "@langchain/langgraph";
import type { DraftResponse, GuardrailVerdict } from "../schemas/agentOutputs.js";
import type { RetrievedChunk } from "../services/retriever.js";

/** Per-row state carried through the drafting graph. */
export const RowState = Annotation.Root({
  // inputs
  question: Annotation<string>(),
  contextText: Annotation<string>({ reducer: (_, b) => b, default: () => "" }),
  category: Annotation<string>({ reducer: (_, b) => b, default: () => "General" }),
  answerFormat: Annotation<"YES_NO" | "YES_NO_EXPLAIN" | "FREE_TEXT">({
    reducer: (_, b) => b,
    default: () => "FREE_TEXT",
  }),
  asOf: Annotation<string | undefined>({ reducer: (_, b) => b, default: () => undefined }),

  // working state
  retrieved: Annotation<RetrievedChunk[]>({ reducer: (_, b) => b, default: () => [] }),
  context: Annotation<RetrievedChunk[]>({ reducer: (_, b) => b, default: () => [] }),
  draft: Annotation<DraftResponse | null>({ reducer: (_, b) => b, default: () => null }),
  verdict: Annotation<GuardrailVerdict | null>({ reducer: (_, b) => b, default: () => null }),
  attempts: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),

  // outputs
  confidence: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  reviewStatus: Annotation<"AUTO_APPROVED" | "PENDING_SME">({
    reducer: (_, b) => b,
    default: () => "PENDING_SME",
  }),
  guardrailNotes: Annotation<string>({ reducer: (_, b) => b, default: () => "" }),
});

export type RowStateT = typeof RowState.State;
export type RowUpdate = typeof RowState.Update;
