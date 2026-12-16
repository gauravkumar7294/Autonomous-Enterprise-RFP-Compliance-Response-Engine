import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RetrievedChunk } from "../services/retriever.js";

/** Exercises graph routing, the self-correction loop, and confidence gating with mocked retrieval + LLM. */

const chunk = (id: string, content: string): RetrievedChunk => ({
  chunkId: id,
  docId: "d1",
  documentTitle: "Information Security Policy",
  docType: "POLICY",
  version: "4.0",
  sectionTitle: "Encryption",
  pageNumber: 2,
  content,
  score: 0.03,
});

const state = vi.hoisted(() => ({ chunks: [] as RetrievedChunk[], llm: [] as unknown[], calls: 0 }));

vi.mock("../services/retriever.js", () => ({
  retrieve: vi.fn(async () => state.chunks),
  rerank: vi.fn(async (_q: string, c: RetrievedChunk[]) => c.slice(0, 4)),
}));

vi.mock("../core/ai/provider.js", () => ({
  structured: vi.fn(async () => {
    state.calls++;
    const data = state.llm.shift() ?? null;
    return { data, model: "mock", usage: { inputTokens: 0, outputTokens: 0 } };
  }),
}));

const { draftAnswer } = await import("./graph.js");

const draft = (over: Record<string, unknown> = {}) => ({
  answer_text: "Yes. Customer data is encrypted at rest with AES-256.",
  citations: [{ chunk_id: "c1", document: "Information Security Policy", section: "Encryption", page: 2, quote: "AES-256" }],
  confidence_score: 0.95,
  needs_sme_review: false,
  reasoning: "Directly stated.",
  ...over,
});
const grounded = { is_grounded: true, unsupported_claims: [], invalid_citation_ids: [], feedback: "" };
const ungrounded = { is_grounded: false, unsupported_claims: ["FIPS 140-3 validated"], invalid_citation_ids: [], feedback: "Remove FIPS claim" };

beforeEach(() => {
  state.chunks = [chunk("c1", "All customer data is encrypted at rest using AES-256 via AWS KMS.")];
  state.llm = [];
  state.calls = 0;
});

describe("drafting graph", () => {
  it("auto-approves a grounded, high-confidence answer", async () => {
    state.llm = [draft(), grounded];
    const r = await draftAnswer({ question: "Is data encrypted at rest?", answerFormat: "YES_NO_EXPLAIN" });
    expect(r.reviewStatus).toBe("AUTO_APPROVED");
    expect(r.confidence).toBe(0.95);
    expect(r.citations).toHaveLength(1);
    expect(r.attempts).toBe(1);
  });

  it("loops back to redraft once when the guardrail finds a hallucination, then succeeds", async () => {
    state.llm = [draft({ answer_text: "Yes. AES-256, FIPS 140-3 validated." }), ungrounded, draft(), grounded];
    const r = await draftAnswer({ question: "Is data encrypted at rest?" });
    expect(r.attempts).toBe(2);
    expect(state.calls).toBe(4);
    expect(r.answer).not.toContain("FIPS");
    expect(r.reviewStatus).toBe("AUTO_APPROVED");
  });

  it("caps confidence and routes to SME when still ungrounded after max attempts", async () => {
    state.llm = [draft(), ungrounded, draft(), ungrounded];
    const r = await draftAnswer({ question: "Is data encrypted at rest?" });
    expect(r.attempts).toBe(2);
    expect(r.confidence).toBeLessThanOrEqual(0.4);
    expect(r.reviewStatus).toBe("PENDING_SME");
    expect(r.guardrailNotes).toContain("FIPS");
  });

  it("treats fabricated citation ids as ungrounded and strips them", async () => {
    const fake = draft({ citations: [{ chunk_id: "made-up", document: "X", section: null, page: null, quote: "q" }] });
    state.llm = [fake, grounded, fake, grounded];
    const r = await draftAnswer({ question: "Is data encrypted at rest?" });
    expect(r.citations).toHaveLength(0);
    expect(r.reviewStatus).toBe("PENDING_SME");
  });

  it("routes low-confidence answers to SME even when grounded", async () => {
    state.llm = [draft({ confidence_score: 0.6, needs_sme_review: true }), grounded];
    const r = await draftAnswer({ question: "Will you accept unlimited liability?" });
    expect(r.reviewStatus).toBe("PENDING_SME");
  });

  it("skips the LLM entirely when no current documents match", async () => {
    state.chunks = [];
    const r = await draftAnswer({ question: "Have you implemented post-quantum cryptography?" });
    expect(state.calls).toBe(0);
    expect(r.confidence).toBe(0);
    expect(r.reviewStatus).toBe("PENDING_SME");
    expect(r.answer).toMatch(/Insufficient approved documentation/);
  });
});
