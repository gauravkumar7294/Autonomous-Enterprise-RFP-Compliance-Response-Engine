import { structured } from "../core/ai/provider.js";
import { aiEnabled } from "../core/config.js";
import { query } from "../core/database.js";
import { audit } from "../db/audit.js";
import { renderContext } from "../agents/prompts.js";
import {
  CopilotAnswer,
  DocAutoTag,
  GoNoGo,
  ProjectInsights,
  RewriteResult,
  type RewriteAction,
} from "../schemas/agentOutputs.js";
import { rerank, retrieve, type RetrievedChunk } from "./retriever.js";
import type { QuestionRow } from "./rfpWorkflow.js";

/**
 * AI assistant features layered on the same grounded retrieval as drafting:
 * copilot Q&A, answer rewrites, questionnaire insights, and document auto-tagging.
 * Every feature only ever sees approved, non-expired knowledge-base content.
 */

export class AiUnavailableError extends Error {
  statusCode = 503;
  constructor() {
    super("AI provider is not configured. Set LLM_PROVIDER and its API key.");
  }
}
const ensureAi = () => {
  if (!aiEnabled()) throw new AiUnavailableError();
};

// ---------------------------------------------------------------- copilot

const COPILOT_SYSTEM = `You are the compliance copilot for a vendor's security team. You answer internal questions about the company's security, privacy and compliance posture.
Rules:
- Use ONLY facts in the <chunk> elements. If they don't cover the question, say so and suggest which document would.
- Cite the chunk id for every factual claim. Only cite ids present in the context.
- Be concise and specific: numbers, dates, standards, regions.
- Never invent certifications, commitments or dates.`;

export interface CopilotTurn {
  role: "user" | "assistant";
  content: string;
}

export async function askCopilot(question: string, history: CopilotTurn[] = []) {
  ensureAi();
  // Fold the last user turns into the retrieval query so follow-ups ("and in transit?") resolve.
  const priorUser = history.filter((h) => h.role === "user").slice(-2).map((h) => h.content);
  const retrievalQuery = [...priorUser, question].join(" ");
  const context = await rerank(question, await retrieve(retrievalQuery), 6);

  if (context.length === 0) {
    return {
      answer: "I couldn't find anything about that in the approved, unexpired knowledge base. Consider uploading a policy or report that covers it.",
      citations: [],
      confidence_score: 0,
      follow_up_questions: [],
    } satisfies CopilotAnswer;
  }

  const transcript = history
    .slice(-6)
    .map((h) => `${h.role === "user" ? "User" : "Copilot"}: ${h.content}`)
    .join("\n");

  const res = await structured({
    tier: "chat",
    feature: "copilot",
    system: COPILOT_SYSTEM,
    user:
      `<context>\n${renderContext(context)}\n</context>\n\n` +
      (transcript ? `<conversation>\n${transcript}\n</conversation>\n\n` : "") +
      `Question: ${question}`,
    schema: CopilotAnswer,
    schemaName: "copilot_answer",
    maxTokens: 4000,
  });
  if (!res.data) throw new Error(`Copilot returned no answer (${res.failure ?? "unknown"})`);
  const valid = new Set(context.map((c) => c.chunkId));
  return { ...res.data, citations: res.data.citations.filter((c) => valid.has(c.chunk_id)), follow_up_questions: res.data.follow_up_questions.slice(0, 3) };
}

// ---------------------------------------------------------------- rewrite

const REWRITE_INSTRUCTIONS: Record<RewriteAction, string> = {
  shorten: "Make it as short as possible (ideally one sentence) while keeping every commitment and number.",
  expand: "Expand it into a fuller answer (3-5 sentences) using additional detail ONLY from the sources.",
  formal: "Rewrite in a formal, precise tone suitable for a procurement or legal reviewer.",
  plain: "Rewrite in plain English a non-technical buyer would understand. Avoid jargon.",
  yes_no_first: "Restructure so it starts with 'Yes.' or 'No.' followed by a brief justification.",
  translate: "Translate it faithfully into the target language. Keep product names, standards and numbers unchanged.",
};

export async function rewriteAnswer(questionId: string, action: RewriteAction, text: string | undefined, language?: string) {
  ensureAi();
  const [q] = await query<QuestionRow>("SELECT * FROM rfp_questions WHERE id=$1", [questionId]);
  if (!q) throw Object.assign(new Error("Question not found"), { statusCode: 404 });
  const current = text ?? q.final_answer ?? q.draft_answer;
  if (!current) throw Object.assign(new Error("Nothing to rewrite yet"), { statusCode: 400 });

  const ids = [...new Set(q.citations.map((c) => c.chunk_id))];
  const chunks = ids.length
    ? await query<RetrievedChunk>(
        `SELECT c.id AS "chunkId", d.id AS "docId", d.title AS "documentTitle", d.doc_type AS "docType", d.version,
                c.section_title AS "sectionTitle", c.page_number AS "pageNumber", c.content, 0::float8 AS score
         FROM document_chunks c JOIN knowledge_documents d ON d.id = c.doc_id WHERE c.id = ANY($1::uuid[])`,
        [ids],
      )
    : [];

  const res = await structured({
    tier: "chat",
    feature: "rewrite",
    system:
      "You edit answers to security questionnaires. Change wording and structure only. Never add facts, numbers, " +
      "certifications or commitments that are not in the sources; if the instruction would require new facts, keep the " +
      "answer factually identical and set added_unsupported_facts=true.",
    user:
      `<sources>\n${chunks.length ? renderContext(chunks) : "(no sources cited)"}\n</sources>\n\n` +
      `Question: ${q.question_text}\nCurrent answer: ${current}\n\n` +
      `Instruction: ${REWRITE_INSTRUCTIONS[action]}${action === "translate" ? ` Target language: ${language || "Spanish"}.` : ""}`,
    schema: RewriteResult,
    schemaName: "rewrite_result",
    maxTokens: 4000,
  });
  if (!res.data) throw new Error(`Rewrite failed (${res.failure ?? "unknown"})`);
  return res.data;
}

// ---------------------------------------------------------------- insights

const MAX_ROWS_IN_PROMPT = 300;

export async function generateInsights(projectId: string, actor = "system") {
  ensureAi();
  const [project] = await query<{ client_name: string }>("SELECT client_name FROM rfp_projects WHERE id=$1", [projectId]);
  if (!project) throw Object.assign(new Error("Project not found"), { statusCode: 404 });
  const rows = await query<QuestionRow>("SELECT * FROM rfp_questions WHERE project_id=$1 ORDER BY sheet_name, row_number", [projectId]);
  if (rows.length === 0) throw Object.assign(new Error("No questions to analyse yet"), { statusCode: 400 });

  // Rows needing attention always go in; auto-approved rows fill the remaining budget.
  const flagged = rows.filter((r) => r.review_status !== "AUTO_APPROVED");
  const rest = rows.filter((r) => r.review_status === "AUTO_APPROVED");
  const picked = [...flagged, ...rest].slice(0, MAX_ROWS_IN_PROMPT);
  const listing = picked
    .map((r) => {
      const ref = r.row_context.split("|")[0]?.trim() || `${r.sheet_name}!${r.answer_cell}`;
      const conf = r.confidence_score == null ? "n/a" : r.confidence_score.toFixed(2);
      return `[${ref}] status=${r.review_status} confidence=${conf} category=${r.category ?? "General"}\nQ: ${r.question_text}\nA: ${r.final_answer ?? r.draft_answer ?? "(none)"}${r.guardrail_notes ? `\nNote: ${r.guardrail_notes}` : ""}`;
    })
    .join("\n\n");

  const res = await structured({
    tier: "chat",
    feature: "insights",
    system:
      "You are a pre-sales security lead reviewing a completed vendor security questionnaire before it goes to the client. " +
      "Base every statement on the rows provided. Risk flags: answers that create legal/contractual commitments, deviate from " +
      "what the client asked for, are low-confidence, or unanswered. Knowledge gaps: group unanswered/low-confidence topics and " +
      "name the concrete document that would close each gap.",
    user: `Client: ${project.client_name}\nTotal questions: ${rows.length} (showing ${picked.length})\n\n${listing}`,
    schema: ProjectInsights,
    schemaName: "project_insights",
    maxTokens: 8000,
  });
  if (!res.data) throw new Error(`Insights generation failed (${res.failure ?? "unknown"})`);
  await query("UPDATE rfp_projects SET insights=$2, insights_at=now() WHERE id=$1", [projectId, JSON.stringify(res.data)]);
  await audit("rfp_project", projectId, "INSIGHTS_GENERATED", { risks: res.data.risk_flags.length, gaps: res.data.knowledge_gaps.length }, actor);
  return res.data;
}

// ---------------------------------------------------------------- go / no-go

/** Bid/no-bid recommendation from evidence coverage, commitments asked for, and remaining effort. */
export async function goNoGo(projectId: string, actor = "system") {
  ensureAi();
  const [project] = await query<{ client_name: string; due_at: string | null; deal_value: number | null }>(
    "SELECT client_name, due_at, deal_value FROM rfp_projects WHERE id=$1",
    [projectId],
  );
  if (!project) throw Object.assign(new Error("Project not found"), { statusCode: 404 });
  const rows = await query<QuestionRow>("SELECT * FROM rfp_questions WHERE project_id=$1 ORDER BY sheet_name, row_number", [projectId]);
  if (rows.length === 0) throw Object.assign(new Error("No questions to analyse yet"), { statusCode: 400 });

  const by = (s: string[]) => rows.filter((r) => s.includes(r.review_status)).length;
  const auto = by(["AUTO_APPROVED"]);
  const done = by(["APPROVED", "EDITED"]);
  const open = by(["PENDING_SME", "FAILED"]);
  const uncited = rows.filter((r) => r.citations.length === 0 && r.review_status !== "PENDING").length;
  const hard = rows
    .filter((r) => ["PENDING_SME", "FAILED"].includes(r.review_status))
    .slice(0, 60)
    .map((r) => `- [${r.category ?? "General"}] ${r.question_text}${r.guardrail_notes ? ` (note: ${r.guardrail_notes})` : ""}`)
    .join("\n");

  const res = await structured({
    tier: "chat",
    feature: "gonogo",
    system:
      "You are a bid manager deciding whether a vendor should respond to a client's security questionnaire / RFP. " +
      "Judge only from the numbers and open questions given. GO: strong evidence coverage and no blocking commitments. " +
      "GO_WITH_CONDITIONS: answerable if named gaps are closed. NO_GO: core requirements the vendor cannot evidence. " +
      "Be concrete; name the topics that drive the decision.",
    user:
      `Client: ${project.client_name}\nDue: ${project.due_at ?? "unknown"}\nDeal value: ${project.deal_value ?? "unknown"}\n` +
      `Questions: ${rows.length}; auto-answered with evidence: ${auto}; human-approved: ${done}; still open: ${open}; with no citation: ${uncited}\n\n` +
      `Open questions:\n${hard || "(none)"}`,
    schema: GoNoGo,
    schemaName: "go_no_go",
    maxTokens: 4000,
  });
  if (!res.data) throw new Error(`Go/No-Go analysis failed (${res.failure ?? "unknown"})`);
  await query("UPDATE rfp_projects SET go_no_go=$2, go_no_go_at=now() WHERE id=$1", [projectId, JSON.stringify(res.data)]);
  await audit("rfp_project", projectId, "GO_NO_GO", { recommendation: res.data.recommendation, score: res.data.score }, actor);
  return res.data;
}

// ---------------------------------------------------------------- auto-tag

const AUTOTAG_CHARS = 14000;

/**
 * Reads the start of an indexed document and proposes metadata + a summary.
 * `apply` overwrites title/type/domain/version/dates (used when the uploader asked the AI to fill them);
 * otherwise only the summary is stored and the rest is kept as suggestions.
 */
export async function autoTagDocument(docId: string, apply: boolean) {
  ensureAi();
  const [doc] = await query<{ filename: string }>("SELECT filename FROM knowledge_documents WHERE id=$1", [docId]);
  if (!doc) throw Object.assign(new Error("Document not found"), { statusCode: 404 });
  const chunks = await query<{ content: string; section_title: string | null }>(
    "SELECT content, section_title FROM document_chunks WHERE doc_id=$1 ORDER BY chunk_index LIMIT 40",
    [docId],
  );
  let text = "";
  for (const c of chunks) {
    const piece = `${c.section_title ? `## ${c.section_title}\n` : ""}${c.content}\n\n`;
    if (text.length + piece.length > AUTOTAG_CHARS) break;
    text += piece;
  }
  if (!text) throw Object.assign(new Error("Document has no indexed text yet"), { statusCode: 400 });

  const res = await structured({
    tier: "fast",
    feature: "autotag",
    system:
      "You catalogue compliance documents for a security team's knowledge base. Extract metadata stated in the document. " +
      "Use null for anything not stated - never guess dates. For audit reports use the end of the audit period +12 months as expiry " +
      "only if the report states the period.",
    user: `Filename: ${doc.filename}\n\n<document>\n${text}\n</document>`,
    schema: DocAutoTag,
    schemaName: "doc_autotag",
    maxTokens: 2000,
  });
  if (!res.data) throw new Error(`Auto-tagging failed (${res.failure ?? "unknown"})`);
  const t = res.data;
  const isoOrNull = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

  await query(
    apply
      ? `UPDATE knowledge_documents SET summary=$2, ai_suggestions=$3, title=$4, doc_type=$5, domain=$6,
           version=COALESCE($7, version), effective_at=COALESCE($8::date, effective_at), expires_at=COALESCE($9::date, expires_at)
         WHERE id=$1`
      : "UPDATE knowledge_documents SET summary=$2, ai_suggestions=$3 WHERE id=$1",
    apply
      ? [docId, t.summary, JSON.stringify(t), t.title, t.doc_type, t.domain, t.version, isoOrNull(t.effective_at), isoOrNull(t.expires_at)]
      : [docId, t.summary, JSON.stringify(t)],
  );
  // Chunks carry the domain for filtered retrieval; keep them in sync.
  if (apply) await query("UPDATE document_chunks SET domain=$2 WHERE doc_id=$1", [docId, t.domain]);
  await audit("knowledge_document", docId, apply ? "AUTO_TAGGED" : "SUMMARIZED", { suggestions: t });
  return t;
}
