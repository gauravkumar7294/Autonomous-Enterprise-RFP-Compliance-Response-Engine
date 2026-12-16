import { draftAnswer } from "../agents/graph.js";
import { aiEnabled, slackEnabled } from "../core/config.js";
import { query, withTransaction } from "../core/database.js";
import { getObject, putObject } from "../core/storage.js";
import { audit } from "../db/audit.js";
import type { Citation } from "../schemas/agentOutputs.js";
import { enqueue, enqueueMany } from "../workers/queue.js";
import { parseWorkbook } from "./excelParser.js";
import { writeAnswers, type CellWrite } from "./excelWriter.js";
import { triageRows } from "./questionTriage.js";
import { captureFromQuestion } from "./library.js";
import { getSettings } from "./settings.js";
import { postReviewRequest } from "./slackNotifier.js";

/** Orchestration for Stages 2–4. Every transition is a guarded UPDATE so concurrent workers can't double-fire. */

export interface QuestionRow {
  id: string;
  project_id: string;
  sheet_name: string;
  row_number: number;
  question_cell: string;
  answer_cell: string;
  comment_cell: string | null;
  question_text: string;
  row_context: string;
  category: string | null;
  answer_format: "YES_NO" | "YES_NO_EXPLAIN" | "FREE_TEXT";
  draft_answer: string | null;
  final_answer: string | null;
  citations: Citation[];
  confidence_score: number | null;
  guardrail_notes: string | null;
  review_status: string;
  reviewed_by: string | null;
  slack_channel: string | null;
  slack_ts: string | null;
}

// ---------- Stage 2: parse + triage ----------
export async function parseRfp(projectId: string) {
  const [project] = await query<{ original_file_key: string }>(
    "SELECT original_file_key FROM rfp_projects WHERE id=$1",
    [projectId],
  );
  if (!project) throw new Error(`Project ${projectId} not found`);

  try {
    const parsed = await parseWorkbook(await getObject(project.original_file_key));
    const questions = await triageRows(parsed.rows);

    const ids = await withTransaction(async (db) => {
      const out: string[] = [];
      for (const q of questions) {
        const r = await db.query<{ id: string }>(
          `INSERT INTO rfp_questions (project_id, sheet_name, row_number, question_cell, answer_cell, comment_cell,
                                      question_text, row_context, category, answer_format)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (project_id, sheet_name, answer_cell) DO NOTHING RETURNING id`,
          [projectId, q.sheetName, q.rowNumber, q.questionCell, q.answerCell, q.commentCell, q.questionText, q.contextText, q.category, q.answerFormat],
        );
        if (r.rows[0]) out.push(r.rows[0].id);
      }
      await db.query("UPDATE rfp_projects SET status='DRAFTING', updated_at=now() WHERE id=$1", [projectId]);
      return out;
    });

    await audit("rfp_project", projectId, "PARSED", {
      sheets: parsed.sheets,
      skippedSheets: parsed.skippedSheets,
      candidates: parsed.rows.length,
      questions: ids.length,
    });

    if (ids.length === 0) {
      await query("UPDATE rfp_projects SET status='FAILED', error='No questions detected', updated_at=now() WHERE id=$1", [projectId]);
      return;
    }
    await enqueueMany(ids.map((questionId) => ({ kind: "draft-question" as const, questionId })));
  } catch (err) {
    await query("UPDATE rfp_projects SET status='FAILED', error=$2, updated_at=now() WHERE id=$1", [
      projectId,
      err instanceof Error ? err.message : String(err),
    ]);
    throw err;
  }
}

// ---------- Stage 3: agentic drafting ----------
export async function draftQuestion(questionId: string) {
  const [q] = await query<QuestionRow>(
    `UPDATE rfp_questions SET review_status='DRAFTING', attempts = attempts + 1
     WHERE id=$1 AND review_status IN ('PENDING','DRAFTING','FAILED') RETURNING *`,
    [questionId],
  );
  if (!q) return; // already drafted/reviewed (idempotent retries)

  try {
    const result = await draftAnswer({
      question: q.question_text,
      contextText: q.row_context,
      category: q.category ?? "General",
      answerFormat: q.answer_format,
    });

    const finalAnswer = result.reviewStatus === "AUTO_APPROVED" ? result.answer : null;
    await query(
      `UPDATE rfp_questions SET draft_answer=$2, final_answer=$3, citations=$4, confidence_score=$5,
              guardrail_notes=$6, review_status=$7 WHERE id=$1`,
      [questionId, result.answer, finalAnswer, JSON.stringify(result.citations), result.confidence, result.guardrailNotes, result.reviewStatus],
    );
    await audit("rfp_question", questionId, "DRAFTED", {
      confidence: result.confidence,
      reviewStatus: result.reviewStatus,
      attempts: result.attempts,
      contextChunkIds: result.contextChunkIds,
    });

    if (result.reviewStatus === "PENDING_SME" && slackEnabled()) {
      const [fresh] = await query<QuestionRow>("SELECT * FROM rfp_questions WHERE id=$1", [questionId]);
      const posted = await postReviewRequest(fresh!);
      await query("UPDATE rfp_questions SET slack_channel=$2, slack_ts=$3 WHERE id=$1", [questionId, posted.channel, posted.ts]);
    }
  } catch (err) {
    await query("UPDATE rfp_questions SET review_status='FAILED', guardrail_notes=$2 WHERE id=$1", [
      questionId,
      err instanceof Error ? err.message : String(err),
    ]);
    throw err;
  } finally {
    await advanceProject(q.project_id);
  }
}

/** DRAFTING -> IN_REVIEW once all rows drafted; IN_REVIEW -> EXPORTING once nothing awaits an SME. */
export async function advanceProject(projectId: string) {
  const [counts] = await query<{ open: string; sme: string }>(
    `SELECT count(*) FILTER (WHERE review_status IN ('PENDING','DRAFTING')) AS open,
            count(*) FILTER (WHERE review_status IN ('PENDING_SME','FAILED'))  AS sme
     FROM rfp_questions WHERE project_id=$1`,
    [projectId],
  );
  if (!counts || Number(counts.open) > 0) return;

  const settings = await getSettings();
  const reviewed = await query(
    "UPDATE rfp_projects SET status='IN_REVIEW', updated_at=now() WHERE id=$1 AND status='DRAFTING' RETURNING id",
    [projectId],
  );
  // Drafting just finished: have the AI write the executive summary / risk flags.
  if (reviewed.length && settings.auto_insights && aiEnabled()) {
    await enqueue({ kind: "insights", projectId }, `insights-${projectId}-${Date.now()}`);
  }
  if (Number(counts.sme) === 0 && settings.auto_export_on_complete) {
    const moved = await query(
      "UPDATE rfp_projects SET status='EXPORTING', updated_at=now() WHERE id=$1 AND status='IN_REVIEW' RETURNING id",
      [projectId],
    );
    if (moved.length) await enqueue({ kind: "export-rfp", projectId }, `export-${projectId}-${Date.now()}`);
  }
}

/**
 * Re-queue every row still waiting on a human (PENDING_SME / FAILED) for a fresh draft.
 * Triggered automatically when the knowledge base changes, or on demand for one project.
 */
export async function redraftFlagged(projectId: string | undefined, reason: string, actor = "system"): Promise<number> {
  const rows = await query<{ id: string; project_id: string }>(
    `UPDATE rfp_questions q SET review_status='PENDING', final_answer=NULL
     FROM rfp_projects p
     WHERE p.id = q.project_id AND q.review_status IN ('PENDING_SME','FAILED')
       AND p.status IN ('IN_REVIEW','DRAFTING') AND ($1::uuid IS NULL OR p.id = $1::uuid)
     RETURNING q.id, q.project_id`,
    [projectId ?? null],
  );
  if (rows.length === 0) return 0;
  const projects = [...new Set(rows.map((r) => r.project_id))];
  await query("UPDATE rfp_projects SET status='DRAFTING', updated_at=now() WHERE id = ANY($1::uuid[])", [projects]);
  for (const p of projects) await audit("rfp_project", p, "REDRAFT_FLAGGED", { reason, rows: rows.filter((r) => r.project_id === p).length }, actor);
  await enqueueMany(rows.map((r) => ({ kind: "draft-question" as const, questionId: r.id })));
  return rows.length;
}

// ---------- Stage 4: HITL ----------
export async function reviewQuestion(
  questionId: string,
  action: "approve" | "edit",
  reviewer: string,
  editedAnswer?: string,
): Promise<QuestionRow> {
  const [q] = await query<QuestionRow>(
    action === "approve"
      ? `UPDATE rfp_questions SET final_answer=draft_answer, review_status='APPROVED', reviewed_by=$2, reviewed_at=now()
         WHERE id=$1 RETURNING *`
      : `UPDATE rfp_questions SET final_answer=$3, review_status='EDITED', reviewed_by=$2, reviewed_at=now()
         WHERE id=$1 RETURNING *`,
    action === "approve" ? [questionId, reviewer] : [questionId, reviewer, editedAnswer ?? ""],
  );
  if (!q) throw new Error("Question not found");
  await audit("rfp_question", questionId, action === "approve" ? "APPROVED" : "EDITED", { editedAnswer }, reviewer);
  // Reuse: human-approved answers go to the answer library (best-effort; never blocks the review).
  await captureFromQuestion(q, reviewer).catch((err) => console.warn("library capture failed", err));
  await advanceProject(q.project_id);
  return q;
}

// ---------- Export ----------
export function formatCitations(citations: Citation[]): string {
  return citations
    .map((c) => `${c.document}${c.section ? ` §${c.section}` : ""}${c.page ? ` p.${c.page}` : ""}`)
    .filter((v, i, a) => a.indexOf(v) === i)
    .join("; ");
}

export async function exportRfp(projectId: string): Promise<string> {
  const [project] = await query<{ original_file_key: string; original_filename: string }>(
    "SELECT original_file_key, original_filename FROM rfp_projects WHERE id=$1",
    [projectId],
  );
  if (!project) throw new Error("Project not found");

  const rows = await query<QuestionRow>(
    "SELECT * FROM rfp_questions WHERE project_id=$1 AND final_answer IS NOT NULL",
    [projectId],
  );
  const writes: CellWrite[] = [];
  for (const r of rows) {
    writes.push({ sheetName: r.sheet_name, cell: r.answer_cell, value: r.final_answer! });
    const sources = formatCitations(r.citations);
    if (r.comment_cell && sources) writes.push({ sheetName: r.sheet_name, cell: r.comment_cell, value: `Source: ${sources}` });
  }

  const out = await writeAnswers(await getObject(project.original_file_key), writes);
  const key = await putObject(`exports/${projectId}`, project.original_filename.replace(/\.xlsx$/i, "") + "_completed.xlsx", out);
  await query(
    `UPDATE rfp_projects SET output_file_key=$2,
       status = CASE WHEN status='EXPORTING' THEN 'COMPLETED'
                     WHEN status='IN_REVIEW' AND NOT EXISTS (
                       SELECT 1 FROM rfp_questions q WHERE q.project_id=$1
                       AND q.review_status IN ('PENDING','DRAFTING','PENDING_SME','FAILED')) THEN 'COMPLETED'
                     ELSE status END, updated_at=now() WHERE id=$1`,
    [projectId, key],
  );
  await audit("rfp_project", projectId, "EXPORTED", { cellsWritten: writes.length });
  return key;
}
