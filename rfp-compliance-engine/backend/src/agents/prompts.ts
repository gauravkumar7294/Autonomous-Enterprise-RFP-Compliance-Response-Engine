import type { RetrievedChunk } from "../services/retriever.js";

export const FORMAT_RULES: Record<string, string> = {
  YES_NO: "Answer with exactly 'Yes' or 'No'. Put any nuance in reasoning, not the answer.",
  YES_NO_EXPLAIN: "Start with 'Yes.' or 'No.' then 1-3 sentences of justification a security reviewer would accept.",
  FREE_TEXT: "Answer in 2-5 concise, professional sentences suitable for pasting into a client RFP.",
};

export function renderContext(chunks: RetrievedChunk[]): string {
  return chunks
    .map(
      (c) =>
        `<chunk id="${c.chunkId}" document="${c.documentTitle}" version="${c.version}"` +
        ` section="${c.sectionTitle ?? ""}" page="${c.pageNumber ?? ""}">\n${c.content}\n</chunk>`,
    )
    .join("\n\n");
}

export const DRAFT_SYSTEM = `You draft answers to enterprise security questionnaires and RFPs on behalf of the vendor.

Hard rules:
- Use ONLY facts stated in the <chunk> elements. Never use outside knowledge about the company.
- Every factual claim must be cited with the chunk id it came from. Only cite chunk ids that appear in the context.
- If the context only partially answers the question, answer the supported part, say what is not covered, lower confidence, and set needs_sme_review=true.
- If the context does not answer the question, answer "Insufficient approved documentation to answer; routed to SME." with confidence <= 0.2.
- Never invent certifications, dates, percentages, regions, or contractual commitments.
- Questions that create legal commitments (liability, indemnity, insurance limits, SLAs credits) always need SME review.

Confidence rubric:
0.9-1.0 directly and fully answered by one or more chunks
0.7-0.89 answered, minor inference needed
0.4-0.69 partially answered
0.0-0.39 not answered / conflicting sources`;

export const VERIFY_SYSTEM = `You are a strict compliance auditor checking a drafted RFP answer for hallucinations.
Compare the answer against the provided context chunks only.
- A claim is supported only if a chunk states it (paraphrase is fine; extrapolation is not).
- Flag citation ids whose chunk does not support the claim attached to it.
- "Insufficient documentation" style answers are grounded by definition.
Be precise: list each unsupported claim verbatim and give concrete rewrite feedback.`;
