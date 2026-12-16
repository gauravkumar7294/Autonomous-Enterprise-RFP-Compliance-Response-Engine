import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../core/auth.js";
import { query } from "../core/database.js";
import { getObject, putObject } from "../core/storage.js";
import { reviewQuestion, type QuestionRow } from "../services/rfpWorkflow.js";
import { markResolved } from "../services/slackNotifier.js";
import { slackEnabled } from "../core/config.js";
import { enqueue } from "../workers/queue.js";

const reviewer = { preHandler: requireRole("REVIEWER") };

export async function rfpRoutes(app: FastifyInstance) {
  app.get("/rfps", async () =>
    query(
      `SELECT p.id, p.client_name, p.original_filename, p.status, p.error, p.created_at, p.updated_at,
              (p.output_file_key IS NOT NULL) AS has_output,
              count(q.id)::int AS total,
              count(q.id) FILTER (WHERE q.review_status IN ('AUTO_APPROVED','APPROVED','EDITED'))::int AS done,
              count(q.id) FILTER (WHERE q.review_status IN ('PENDING_SME','FAILED'))::int AS pending_sme,
              json_build_object(
                'auto',   count(q.id) FILTER (WHERE q.review_status = 'AUTO_APPROVED'),
                'human',  count(q.id) FILTER (WHERE q.review_status IN ('APPROVED','EDITED')),
                'review', count(q.id) FILTER (WHERE q.review_status IN ('PENDING_SME','FAILED')),
                'queued', count(q.id) FILTER (WHERE q.review_status IN ('PENDING','DRAFTING'))
              ) AS breakdown,
              p.created_by AS owner, p.due_at, p.deal_value::float8 AS deal_value, p.outcome,
              avg(q.confidence_score)::float8 AS avg_confidence
       FROM rfp_projects p LEFT JOIN rfp_questions q ON q.project_id = p.id
       GROUP BY p.id ORDER BY p.created_at DESC`,
    ),
  );

  app.post("/rfps", reviewer, async (req, reply) => {
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: "file is required" });
    if (!/\.xlsx$/i.test(file.filename)) return reply.code(400).send({ error: "Only .xlsx RFPs are supported" });
    const field = file.fields["client_name"];
    const f = Array.isArray(field) ? field[0] : field;
    const clientName = f && f.type === "field" && String(f.value).trim() ? String(f.value).trim() : "Unknown client";

    const key = await putObject("rfps", file.filename, await file.toBuffer());
    const [p] = await query<{ id: string }>(
      "INSERT INTO rfp_projects (client_name, original_filename, original_file_key, created_by) VALUES ($1,$2,$3,$4) RETURNING id",
      [clientName, file.filename, key, req.user!.name],
    );
    await enqueue({ kind: "parse-rfp", projectId: p!.id });
    return reply.code(202).send({ id: p!.id, status: "PARSING" });
  });

  app.get<{ Params: { id: string } }>("/rfps/:id", async (req, reply) => {
    const [project] = await query("SELECT * FROM rfp_projects WHERE id=$1", [req.params.id]);
    if (!project) return reply.code(404).send({ error: "not found" });
    const questions = await query(
      "SELECT * FROM rfp_questions WHERE project_id=$1 ORDER BY sheet_name, row_number",
      [req.params.id],
    );
    return { project, questions };
  });

  app.post<{ Params: { id: string } }>("/rfps/:id/export", reviewer, async (req, reply) => {
    await enqueue({ kind: "export-rfp", projectId: req.params.id }, `export-${req.params.id}-${Date.now()}`);
    return reply.code(202).send({ status: "queued" });
  });

  app.get<{ Params: { id: string } }>("/rfps/:id/download", async (req, reply) => {
    const [p] = await query<{ output_file_key: string | null; original_filename: string }>(
      "SELECT output_file_key, original_filename FROM rfp_projects WHERE id=$1",
      [req.params.id],
    );
    if (!p?.output_file_key) return reply.code(404).send({ error: "No export yet" });
    const name = p.original_filename.replace(/\.xlsx$/i, "") + "_completed.xlsx";
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="${name.replace(/"/g, "")}"`)
      .send(await getObject(p.output_file_key));
  });

  app.post<{ Params: { id: string } }>("/questions/:id/review", reviewer, async (req) => {
    const body = z
      .object({
        action: z.enum(["approve", "edit"]),
        answer: z.string().min(1).optional(),
      })
      .refine((b) => b.action === "approve" || b.answer, { message: "answer is required for edit" })
      .parse(req.body);
    // The reviewer is always the signed-in user, never a client-supplied name.
    const who = req.user!.email;
    const q = await reviewQuestion(req.params.id, body.action, who, body.answer);
    if (slackEnabled()) await markResolved(q, who, body.action === "approve" ? "Approved" : "Edited").catch(() => {});
    return q;
  });

  app.post<{ Params: { id: string } }>("/questions/:id/redraft", reviewer, async (req) => {
    const [q] = await query<QuestionRow>(
      "UPDATE rfp_questions SET review_status='PENDING', final_answer=NULL WHERE id=$1 RETURNING *",
      [req.params.id],
    );
    if (q) {
      await query("UPDATE rfp_projects SET status='DRAFTING', updated_at=now() WHERE id=$1 AND status <> 'FAILED'", [q.project_id]);
      await enqueue({ kind: "draft-question", questionId: q.id });
    }
    return { status: "queued" };
  });
}
