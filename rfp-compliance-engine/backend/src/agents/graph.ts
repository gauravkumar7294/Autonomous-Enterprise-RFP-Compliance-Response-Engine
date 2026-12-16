import { END, START, StateGraph } from "@langchain/langgraph";
import { config } from "../core/config.js";
import { draftNode, finalizeNode, noContextNode, rerankNode, retrieveNode, verifyNode } from "./nodes.js";
import { RowState, type RowStateT } from "./state.js";

/**
 *   START -> retrieve_docs -> rerank_docs --(no chunks)--> no_context -> finalize -> END
 *                                  \
 *                                   -> draft_answer -> verify_answer --(grounded | max attempts)--> finalize
 *                                          ^               |
 *                                          '---------------'  (ungrounded: retry with stricter grounding)
 *
 * Node names must not collide with state keys (LangGraph treats both as channels).
 */

const routeAfterRerank = (s: RowStateT) => (s.context.length === 0 ? "no_context" : "draft_answer");

const routeAfterVerify = (s: RowStateT) =>
  s.verdict?.is_grounded || s.attempts >= config.MAX_DRAFT_ATTEMPTS ? "finalize" : "draft_answer";

export const rowGraph = new StateGraph(RowState)
  .addNode("retrieve_docs", retrieveNode)
  .addNode("rerank_docs", rerankNode)
  .addNode("draft_answer", draftNode)
  .addNode("verify_answer", verifyNode)
  .addNode("no_context", noContextNode)
  .addNode("finalize", finalizeNode)
  .addEdge(START, "retrieve_docs")
  .addEdge("retrieve_docs", "rerank_docs")
  .addConditionalEdges("rerank_docs", routeAfterRerank, ["draft_answer", "no_context"])
  .addEdge("draft_answer", "verify_answer")
  .addConditionalEdges("verify_answer", routeAfterVerify, ["draft_answer", "finalize"])
  .addEdge("no_context", "finalize")
  .addEdge("finalize", END)
  .compile();

export interface DraftInput {
  question: string;
  contextText?: string;
  category?: string;
  answerFormat?: "YES_NO" | "YES_NO_EXPLAIN" | "FREE_TEXT";
  asOf?: string;
}

export async function draftAnswer(input: DraftInput) {
  const out = await rowGraph.invoke(
    {
      question: input.question,
      contextText: input.contextText ?? "",
      category: input.category ?? "General",
      answerFormat: input.answerFormat ?? "FREE_TEXT",
      asOf: input.asOf,
    },
    { recursionLimit: 20 },
  );
  return {
    answer: out.draft?.answer_text ?? "",
    citations: out.draft?.citations ?? [],
    confidence: out.confidence,
    reviewStatus: out.reviewStatus,
    guardrailNotes: out.guardrailNotes,
    attempts: out.attempts,
    retrievedChunkIds: out.retrieved.map((c) => c.chunkId),
    contextChunkIds: out.context.map((c) => c.chunkId),
  };
}
