import { config } from "../core/config.js";
import { structured } from "../core/ai/provider.js";
import { DraftResponse, GuardrailVerdict } from "../schemas/agentOutputs.js";
import { rerank, retrieve } from "../services/retriever.js";
import { DRAFT_SYSTEM, FORMAT_RULES, VERIFY_SYSTEM, renderContext } from "./prompts.js";
import type { RowStateT, RowUpdate } from "./state.js";

/** Node 1 — hybrid retrieval with expiry filtering. */
export async function retrieveNode(state: RowStateT): Promise<RowUpdate> {
  const q = state.contextText ? `${state.contextText}: ${state.question}` : state.question;
  const retrieved = await retrieve(q, { asOf: state.asOf });
  return { retrieved };
}

/** Node 2 — cross-encoder rerank top-K down to top-N. */
export async function rerankNode(state: RowStateT): Promise<RowUpdate> {
  const context = await rerank(state.question, state.retrieved);
  return { context };
}

/** Node 3 — grounded drafting with structured citations + confidence. */
export async function draftNode(state: RowStateT): Promise<RowUpdate> {
  const retryBlock =
    state.verdict && !state.verdict.is_grounded
      ? `\n\nYOUR PREVIOUS DRAFT FAILED GROUNDING REVIEW. Remove or fix these unsupported claims:\n- ${state.verdict.unsupported_claims.join(
          "\n- ",
        )}\nAuditor feedback: ${state.verdict.feedback}\nBe more conservative: drop anything not explicitly stated.`
      : "";

  const res = await structured({
    tier: "chat",
    feature: "draft",
    system: DRAFT_SYSTEM,
    user:
      `<context>\n${renderContext(state.context)}\n</context>\n\n` +
      `Question category: ${state.category}\n` +
      (state.contextText ? `Row context: ${state.contextText}\n` : "") +
      `Question: ${state.question}\n\nFormat: ${FORMAT_RULES[state.answerFormat]}${retryBlock}`,
    schema: DraftResponse,
    schemaName: "draft_response",
  });
  const draft = res.data;
  if (!draft) throw new Error(`Draft model returned no parsed output (${res.failure ?? "unknown"})`);
  return { draft, attempts: state.attempts + 1 };
}

/** Node 4 — guardrail: deterministic citation check + LLM faithfulness judge. */
export async function verifyNode(state: RowStateT): Promise<RowUpdate> {
  const draft = state.draft!;
  const validIds = new Set(state.context.map((c) => c.chunkId));
  const fabricated = draft.citations.filter((c) => !validIds.has(c.chunk_id)).map((c) => c.chunk_id);
  const uncited = draft.citations.length === 0 && draft.confidence_score > 0.2;

  const res = await structured({
    tier: "chat",
    feature: "verify",
    system: VERIFY_SYSTEM,
    user:
      `<context>\n${renderContext(state.context)}\n</context>\n\nQuestion: ${state.question}\n\n` +
      `Answer: ${draft.answer_text}\n\nCitations: ${JSON.stringify(draft.citations)}`,
    schema: GuardrailVerdict,
    schemaName: "guardrail_verdict",
  });
  const llm = res.data ?? {
    is_grounded: false,
    unsupported_claims: [],
    invalid_citation_ids: [],
    feedback: "Verifier returned no output",
  };

  const verdict: GuardrailVerdict = {
    ...llm,
    is_grounded: llm.is_grounded && fabricated.length === 0 && !uncited,
    invalid_citation_ids: [...new Set([...llm.invalid_citation_ids, ...fabricated])],
    unsupported_claims: uncited ? [...llm.unsupported_claims, "Answer makes claims but has no citations"] : llm.unsupported_claims,
  };
  return { verdict };
}

/** Node for the no-context path: don't call the LLM, route straight to SME. */
export async function noContextNode(_: RowStateT): Promise<RowUpdate> {
  return {
    draft: {
      answer_text: "Insufficient approved documentation to answer; routed to SME.",
      citations: [],
      confidence_score: 0,
      needs_sme_review: true,
      reasoning: "No current (non-expired) knowledge-base content matched this question.",
    },
    verdict: { is_grounded: true, unsupported_claims: [], invalid_citation_ids: [], feedback: "" },
  };
}

/** Final routing: confidence threshold + guardrail outcome -> review status. */
export async function finalizeNode(state: RowStateT): Promise<RowUpdate> {
  const draft = state.draft!;
  const grounded = state.verdict?.is_grounded ?? false;
  const validIds = new Set(state.context.map((c) => c.chunkId));

  // Strip any citation that survived but points outside the context.
  const citations = draft.citations.filter((c) => validIds.has(c.chunk_id));
  // An answer that failed grounding after all retries is never trusted.
  const confidence = grounded ? draft.confidence_score : Math.min(draft.confidence_score, 0.4);
  const autoApprove = grounded && !draft.needs_sme_review && confidence >= config.CONFIDENCE_THRESHOLD;

  const notes = grounded
    ? draft.reasoning
    : `Guardrail: ${state.verdict?.unsupported_claims.join("; ") || "ungrounded"}. ${state.verdict?.feedback ?? ""}`.trim();

  return {
    draft: { ...draft, citations },
    confidence,
    reviewStatus: autoApprove ? "AUTO_APPROVED" : "PENDING_SME",
    guardrailNotes: notes,
  };
}
