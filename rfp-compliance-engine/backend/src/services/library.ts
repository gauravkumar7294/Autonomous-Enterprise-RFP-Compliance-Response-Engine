import { query } from "../core/database.js";
import { audit } from "../db/audit.js";
import { getSettings } from "./settings.js";

/**
 * Answer library: reviewed Q&A pairs that can be reused across questionnaires.
 * Human-approved answers are captured automatically (setting `auto_capture_library`),
 * and each entry carries an owner and a review-by date so content doesn't silently go stale.
 */

export type LibraryStatus = "APPROVED" | "NEEDS_REVIEW" | "ARCHIVED";

export interface LibraryEntry {
  id: string;
  question: string;
  answer: string;
  category: string;
  tags: string[];
  owner: string | null;
  status: LibraryStatus;
  review_due: string | null;
  usage_count: number;
  last_used_at: string | null;
  source_project: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** derived: review date has passed */
  stale: boolean;
}

const COLUMNS = `id, question, answer, category, tags, owner, status, review_due, usage_count, last_used_at,
  source_project, created_by, created_at, updated_at, (review_due IS NOT NULL AND review_due < current_date) AS stale`;

export async function listLibrary(opts: { q?: string; status?: LibraryStatus | "STALE"; category?: string; limit?: number }) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.q?.trim()) {
    params.push(opts.q.trim());
    where.push(`(search_vector @@ plainto_tsquery('english', $${params.length}) OR question ILIKE '%' || $${params.length} || '%')`);
  }
  if (opts.status === "STALE") where.push("status <> 'ARCHIVED' AND review_due < current_date");
  else if (opts.status) {
    params.push(opts.status);
    where.push(`status = $${params.length}`);
  } else where.push("status <> 'ARCHIVED'");
  if (opts.category) {
    params.push(opts.category);
    where.push(`category = $${params.length}`);
  }
  params.push(Math.min(opts.limit ?? 200, 500));
  return query<LibraryEntry>(
    `SELECT ${COLUMNS} FROM answer_library ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY usage_count DESC, updated_at DESC LIMIT $${params.length}`,
    params,
  );
}

/** Closest approved answers for a question (full-text rank). */
export async function matchLibrary(question: string, limit = 3) {
  return query<LibraryEntry & { rank: number }>(
    `SELECT ${COLUMNS}, ts_rank(search_vector, q) AS rank
     FROM answer_library, plainto_tsquery('english', $1) q
     WHERE status = 'APPROVED' AND search_vector @@ q
     ORDER BY rank DESC, usage_count DESC LIMIT $2`,
    [question, limit],
  );
}

export interface LibraryInput {
  question: string;
  answer: string;
  category?: string;
  tags?: string[];
  owner?: string | null;
  status?: LibraryStatus;
  review_due?: string | null;
}

async function defaultReviewDue(): Promise<string> {
  const { library_review_days } = await getSettings();
  return new Date(Date.now() + library_review_days * 864e5).toISOString().slice(0, 10);
}

export async function createEntry(input: LibraryInput, actor: string) {
  const [row] = await query<LibraryEntry>(
    `INSERT INTO answer_library (question, answer, category, tags, owner, status, review_due, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (question_key) DO UPDATE SET answer=EXCLUDED.answer, updated_at=now()
     RETURNING ${COLUMNS}`,
    [input.question, input.answer, input.category ?? "General", input.tags ?? [], input.owner ?? actor, input.status ?? "APPROVED",
      input.review_due ?? (await defaultReviewDue()), actor],
  );
  await audit("answer_library", row!.id, "CREATED", { question: input.question.slice(0, 120) }, actor);
  return row!;
}

export async function updateEntry(id: string, patch: Partial<LibraryInput>, actor: string) {
  const [row] = await query<LibraryEntry>(
    `UPDATE answer_library SET
       question=COALESCE($2, question), answer=COALESCE($3, answer), category=COALESCE($4, category),
       tags=COALESCE($5, tags), owner=COALESCE($6, owner), status=COALESCE($7, status),
       review_due=CASE WHEN $9 THEN $8::date ELSE review_due END, updated_at=now()
     WHERE id=$1 RETURNING ${COLUMNS}`,
    [id, patch.question ?? null, patch.answer ?? null, patch.category ?? null, patch.tags ?? null, patch.owner ?? null,
      patch.status ?? null, patch.review_due ?? null, patch.review_due !== undefined],
  );
  if (!row) throw Object.assign(new Error("Library entry not found"), { statusCode: 404 });
  await audit("answer_library", id, "UPDATED", { fields: Object.keys(patch) }, actor);
  return row;
}

/** Re-confirm an entry is still correct: pushes its review date out by the configured interval. */
export async function verifyEntry(id: string, actor: string) {
  return updateEntry(id, { status: "APPROVED", review_due: await defaultReviewDue() }, actor);
}

export async function deleteEntry(id: string, actor: string) {
  await query("DELETE FROM answer_library WHERE id=$1", [id]);
  await audit("answer_library", id, "DELETED", {}, actor);
}

export async function recordUse(id: string) {
  await query("UPDATE answer_library SET usage_count=usage_count+1, last_used_at=now() WHERE id=$1", [id]);
}

/** Called after a human approves or edits an answer. */
export async function captureFromQuestion(
  q: { id: string; question_text: string; final_answer: string | null; category: string | null; project_id: string },
  actor: string,
) {
  if (!q.final_answer?.trim()) return;
  const settings = await getSettings();
  if (!settings.auto_capture_library) return;
  const [p] = await query<{ client_name: string }>("SELECT client_name FROM rfp_projects WHERE id=$1", [q.project_id]);
  await query(
    `INSERT INTO answer_library (question, answer, category, owner, review_due, source_question_id, source_project, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$4)
     ON CONFLICT (question_key) DO UPDATE SET answer=EXCLUDED.answer, source_question_id=EXCLUDED.source_question_id,
       source_project=EXCLUDED.source_project, status='APPROVED', review_due=EXCLUDED.review_due, updated_at=now()`,
    [q.question_text, q.final_answer, q.category ?? "General", actor, await defaultReviewDue(), q.id, p?.client_name ?? null],
  );
}

export async function libraryStats() {
  const [r] = await query<{ total: number; stale: number; needs_review: number; reuse: number }>(
    `SELECT count(*) FILTER (WHERE status <> 'ARCHIVED')::int AS total,
            count(*) FILTER (WHERE status <> 'ARCHIVED' AND review_due < current_date)::int AS stale,
            count(*) FILTER (WHERE status = 'NEEDS_REVIEW')::int AS needs_review,
            coalesce(sum(usage_count),0)::int AS reuse
     FROM answer_library`,
  );
  return r!;
}
