import { z } from "zod";

/**
 * LLM structured-output contracts (Pydantic/Instructor equivalent).
 * OpenAI strict mode needs every field required — optional values use .nullable().
 */

export const Citation = z.object({
  chunk_id: z.string().describe("ID of the retrieved chunk this claim comes from. Must be one of the provided chunk IDs."),
  document: z.string().describe("Document title exactly as provided in the context"),
  section: z.string().nullable().describe("Section heading, if known"),
  page: z.number().int().nullable().describe("Page number, if known"),
  quote: z.string().describe("Short verbatim excerpt (<= 30 words) that supports the answer"),
});
export type Citation = z.infer<typeof Citation>;

export const DraftResponse = z.object({
  answer_text: z
    .string()
    .describe("The answer in the requested format. For YES_NO_EXPLAIN start with 'Yes.' or 'No.' followed by a short explanation."),
  citations: z.array(Citation).describe("Every factual claim must be backed by at least one citation"),
  confidence_score: z.number().min(0).max(1).describe("0.0-1.0: how fully the provided context answers the question"),
  needs_sme_review: z.boolean().describe("true if context is partial, ambiguous, contradictory, or commits the company legally"),
  reasoning: z.string().describe("One or two sentences on why this confidence was assigned"),
});
export type DraftResponse = z.infer<typeof DraftResponse>;

export const GuardrailVerdict = z.object({
  is_grounded: z.boolean().describe("true only if every claim in the answer is supported by the context"),
  unsupported_claims: z.array(z.string()).describe("Claims in the answer not supported by the context"),
  invalid_citation_ids: z.array(z.string()).describe("Cited chunk IDs that do not support their claim"),
  feedback: z.string().describe("Concrete instructions for rewriting the answer if not grounded"),
});
export type GuardrailVerdict = z.infer<typeof GuardrailVerdict>;

export const QuestionCategory = z.enum(["Security", "Legal", "Architecture", "Privacy", "General"]);
export const AnswerFormat = z.enum(["YES_NO", "YES_NO_EXPLAIN", "FREE_TEXT"]);

export const RowTriage = z.object({
  rows: z.array(
    z.object({
      row_ref: z.string().describe("The row reference given in the input, unchanged"),
      kind: z.enum(["QUESTION", "SECTION_HEADER", "INSTRUCTION", "OTHER"]),
      category: QuestionCategory,
      answer_format: AnswerFormat,
    }),
  ),
});
export type RowTriage = z.infer<typeof RowTriage>;

// ---------------------------------------------------------------- AI assistant features

/** Knowledge-base copilot: grounded Q&A over approved documents. */
export const CopilotAnswer = z.object({
  answer: z.string().describe("Answer in 1-6 sentences, using only facts from the context. Say plainly if the context does not cover it."),
  citations: z.array(Citation).describe("Supporting chunks for each factual claim"),
  confidence_score: z.number().min(0).max(1),
  follow_up_questions: z.array(z.string()).describe("Up to 3 short follow-up questions a security reviewer might ask next"),
});
export type CopilotAnswer = z.infer<typeof CopilotAnswer>;

export const RewriteAction = z.enum(["shorten", "expand", "formal", "plain", "yes_no_first", "translate"]);
export type RewriteAction = z.infer<typeof RewriteAction>;

/** Answer rewrite that must not add facts beyond the cited sources. */
export const RewriteResult = z.object({
  rewritten: z.string().describe("The rewritten answer"),
  added_unsupported_facts: z.boolean().describe("true if the rewrite needed any fact not present in the sources (it should not)"),
  note: z.string().describe("One short sentence describing what changed"),
});
export type RewriteResult = z.infer<typeof RewriteResult>;

/** Questionnaire-level analysis for account teams. */
export const ProjectInsights = z.object({
  executive_summary: z.string().describe("3-5 sentence summary of the vendor's security posture as answered in this questionnaire"),
  risk_flags: z
    .array(
      z.object({
        title: z.string(),
        severity: z.enum(["high", "medium", "low"]),
        detail: z.string().describe("Why this could block or slow the deal"),
        question_refs: z.array(z.string()).describe("Question ids (e.g. OP-03) involved"),
      }),
    )
    .describe("Answers that commit the company, deviate from what the client asked, or are unanswered"),
  knowledge_gaps: z
    .array(
      z.object({
        topic: z.string(),
        suggested_document: z.string().describe("Concrete document to add to the knowledge base, e.g. 'AI / ML data usage policy'"),
        doc_type: z.enum(["SOC2", "ISO27001", "POLICY", "ARCHITECTURE", "PAST_RFP", "DPA", "OTHER"]),
        questions_affected: z.number().int(),
      }),
    )
    .describe("Topics the knowledge base could not answer, grouped"),
  win_themes: z.array(z.string()).describe("Up to 4 strengths worth highlighting in the cover letter"),
});
export type ProjectInsights = z.infer<typeof ProjectInsights>;

/** Metadata the model extracts from a newly uploaded knowledge document. */
export const DocAutoTag = z.object({
  title: z.string().describe("Clean human title for the document"),
  doc_type: z.enum(["SOC2", "ISO27001", "POLICY", "ARCHITECTURE", "PAST_RFP", "DPA", "OTHER"]),
  domain: z.string().describe("One of: Security, Privacy, Encryption, Architecture, Resilience, Legal, General"),
  version: z.string().nullable().describe("Version string if stated in the document"),
  effective_at: z.string().nullable().describe("ISO date YYYY-MM-DD the document takes effect, if stated"),
  expires_at: z.string().nullable().describe("ISO date YYYY-MM-DD the document or certificate expires / audit period ends, if stated"),
  summary: z.string().describe("2-3 sentence summary of what this document covers"),
});
export type DocAutoTag = z.infer<typeof DocAutoTag>;

/** Bid / no-bid recommendation for a questionnaire, from how well the knowledge base answers it. */
export const GoNoGo = z.object({
  recommendation: z.enum(["GO", "GO_WITH_CONDITIONS", "NO_GO"]),
  score: z.number().int().min(0).max(100).describe("0-100 overall fit; 70+ is a confident GO"),
  summary: z.string().describe("2-3 sentences explaining the recommendation"),
  factors: z
    .array(
      z.object({
        factor: z.string().describe("e.g. 'Evidence coverage', 'Contractual commitments', 'Effort remaining'"),
        assessment: z.string(),
        impact: z.enum(["positive", "negative", "neutral"]),
      }),
    )
    .describe("4-6 factors behind the score"),
  conditions: z.array(z.string()).describe("What must be true or done before submitting (empty for a clean GO)"),
});
export type GoNoGo = z.infer<typeof GoNoGo>;
