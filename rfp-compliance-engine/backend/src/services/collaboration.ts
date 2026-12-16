import { query } from "../core/database.js";
import { audit } from "../db/audit.js";
import { slackEnabled } from "../core/config.js";
import { postMessage } from "./slackNotifier.js";

/** Assign questions to subject-matter experts and discuss them in a comment thread. */

export async function assignQuestion(questionId: string, assignee: string | null, actor: string) {
  const [q] = await query<{ id: string; question_text: string; project_id: string; assignee: string | null }>(
    `UPDATE rfp_questions SET assignee=$2, assigned_at=CASE WHEN $2::text IS NULL THEN NULL ELSE now() END
     WHERE id=$1 RETURNING id, question_text, project_id, assignee`,
    [questionId, assignee],
  );
  if (!q) throw Object.assign(new Error("Question not found"), { statusCode: 404 });
  await audit("rfp_question", questionId, assignee ? "ASSIGNED" : "UNASSIGNED", { assignee }, actor);
  if (assignee && slackEnabled()) {
    await postMessage(`:bust_in_silhouette: ${actor} assigned you a question: “${q.question_text.slice(0, 200)}”`).catch(() => {});
  }
  return q;
}

export interface Comment {
  id: string;
  question_id: string;
  author: string;
  body: string;
  created_at: string;
}

export const listComments = (questionId: string) =>
  query<Comment>("SELECT * FROM question_comments WHERE question_id=$1 ORDER BY created_at", [questionId]);

export async function addComment(questionId: string, body: string, author: string) {
  const [c] = await query<Comment>(
    "INSERT INTO question_comments (question_id, author, body) VALUES ($1,$2,$3) RETURNING *",
    [questionId, author, body],
  );
  await audit("rfp_question", questionId, "COMMENTED", { comment_id: c!.id }, author);
  return c!;
}

/** Questions assigned to someone that still need an answer, newest assignment first. */
export const myQueue = (assignee: string) =>
  query(
    `SELECT q.id, q.question_text, q.review_status, q.confidence_score, q.assigned_at, p.id AS project_id, p.client_name
     FROM rfp_questions q JOIN rfp_projects p ON p.id=q.project_id
     WHERE q.assignee=$1 AND q.review_status IN ('PENDING_SME','FAILED') ORDER BY q.assigned_at DESC LIMIT 100`,
    [assignee],
  );
