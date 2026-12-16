import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../core/auth.js";
import { aiEnabled, config, slackEnabled } from "../core/config.js";
import { query } from "../core/database.js";
import { audit } from "../db/audit.js";
import { goNoGo } from "../services/aiAssist.js";
import { analytics } from "../services/analytics.js";
import { addComment, assignQuestion, listComments, myQueue } from "../services/collaboration.js";
import {
  createEntry,
  deleteEntry,
  libraryStats,
  listLibrary,
  matchLibrary,
  recordUse,
  updateEntry,
  verifyEntry,
} from "../services/library.js";
import {
  decideAccessRequest,
  downloadsByDocument,
  getProfile,
  listAccessRequests,
  listTrustDocuments,
  publishDocument,
  TrustProfile,
  trustStats,
  unpublishDocument,
  updateProfile,
} from "../services/trustCenter.js";

/** Answer library, collaboration, deal tracking, Go/No-Go, Trust Center admin and analytics. */
export async function platformRoutes(app: FastifyInstance) {
  const reviewer = { preHandler: requireRole("REVIEWER") };
  const admin = { preHandler: requireRole("ADMIN") };
  const Status = z.enum(["APPROVED", "NEEDS_REVIEW", "ARCHIVED"]);
  const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();

  // ---------------------------------------------------------------- answer library
  app.get("/library", async (req) => {
    const q = z
      .object({ q: z.string().optional(), status: z.enum(["APPROVED", "NEEDS_REVIEW", "ARCHIVED", "STALE"]).optional(), category: z.string().optional() })
      .parse(req.query);
    return listLibrary(q);
  });
  app.get("/library/stats", async () => libraryStats());
  app.get("/library/match", async (req) => {
    const { q } = z.object({ q: z.string().min(3).max(2000) }).parse(req.query);
    return matchLibrary(q, 3);
  });
  const Entry = z.object({
    question: z.string().trim().min(3).max(4000),
    answer: z.string().trim().min(1).max(20000),
    category: z.string().trim().max(60).optional(),
    tags: z.array(z.string().trim().max(40)).max(20).optional(),
    owner: z.string().trim().max(200).nullable().optional(),
    status: Status.optional(),
    review_due: IsoDate.optional(),
  });
  app.post("/library", reviewer, async (req, reply) => reply.code(201).send(await createEntry(Entry.parse(req.body), req.user!.email)));
  app.patch<{ Params: { id: string } }>("/library/:id", reviewer, async (req) =>
    updateEntry(req.params.id, Entry.partial().parse(req.body), req.user!.email),
  );
  app.post<{ Params: { id: string } }>("/library/:id/verify", reviewer, async (req) => verifyEntry(req.params.id, req.user!.email));
  app.post<{ Params: { id: string } }>("/library/:id/use", reviewer, async (req) => {
    await recordUse(req.params.id);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/library/:id", admin, async (req, reply) => {
    await deleteEntry(req.params.id, req.user!.email);
    return reply.code(204).send();
  });

  // ---------------------------------------------------------------- collaboration
  app.get("/people", async () =>
    query<{ email: string; name: string; role: string }>("SELECT email, name, role FROM users WHERE active ORDER BY name"),
  );
  app.post<{ Params: { id: string } }>("/questions/:id/assign", reviewer, async (req) => {
    const { assignee } = z.object({ assignee: z.string().trim().max(200).nullable() }).parse(req.body);
    return assignQuestion(req.params.id, assignee || null, req.user!.email);
  });
  app.get<{ Params: { id: string } }>("/questions/:id/comments", async (req) => listComments(req.params.id));
  app.post<{ Params: { id: string } }>("/questions/:id/comments", async (req, reply) => {
    const { body } = z.object({ body: z.string().trim().min(1).max(4000) }).parse(req.body);
    return reply.code(201).send(await addComment(req.params.id, body, req.user!.email));
  });
  app.get("/me/queue", async (req) => myQueue(req.user!.email));

  // ---------------------------------------------------------------- deal tracking & go/no-go
  app.patch<{ Params: { id: string } }>("/rfps/:id", reviewer, async (req, reply) => {
    const body = z
      .object({
        due_at: IsoDate.optional(),
        deal_value: z.number().nonnegative().max(1e12).nullable().optional(),
        outcome: z.enum(["WON", "LOST", "NO_DECISION"]).nullable().optional(),
      })
      .parse(req.body);
    const [p] = await query(
      `UPDATE rfp_projects SET
         due_at = CASE WHEN $2 THEN $3::date ELSE due_at END,
         deal_value = CASE WHEN $4 THEN $5::numeric ELSE deal_value END,
         outcome = CASE WHEN $6 THEN $7 ELSE outcome END,
         outcome_at = CASE WHEN $6 THEN (CASE WHEN $7::text IS NULL THEN NULL ELSE now() END) ELSE outcome_at END,
         updated_at = now()
       WHERE id=$1 RETURNING id, due_at, deal_value, outcome, outcome_at`,
      [req.params.id, body.due_at !== undefined, body.due_at ?? null, body.deal_value !== undefined, body.deal_value ?? null,
        body.outcome !== undefined, body.outcome ?? null],
    );
    if (!p) return reply.code(404).send({ error: "not found" });
    await audit("rfp_project", req.params.id, "UPDATED", body, req.user!.email);
    return p;
  });
  app.get<{ Params: { id: string } }>("/rfps/:id/go-no-go", async (req) => {
    const [r] = await query<{ go_no_go: unknown; go_no_go_at: string | null }>(
      "SELECT go_no_go, go_no_go_at FROM rfp_projects WHERE id=$1",
      [req.params.id],
    );
    return { result: r?.go_no_go ?? null, generated_at: r?.go_no_go_at ?? null };
  });
  app.post<{ Params: { id: string } }>("/rfps/:id/go-no-go", reviewer, async (req) => ({
    result: await goNoGo(req.params.id, req.user!.email),
    generated_at: new Date().toISOString(),
  }));

  // ---------------------------------------------------------------- trust center admin
  app.get("/trust/admin", async () => ({
    profile: await getProfile(),
    documents: await listTrustDocuments(true),
    requests: await listAccessRequests(),
    stats: await trustStats(),
    downloads: await downloadsByDocument(),
  }));
  app.put("/trust/profile", admin, async (req) => updateProfile(TrustProfile.partial().parse(req.body), req.user!.email));
  app.post("/trust/documents", admin, async (req, reply) => {
    const body = z
      .object({
        doc_id: z.string().uuid(),
        access: z.enum(["PUBLIC", "NDA"]),
        title: z.string().trim().max(200).optional(),
        description: z.string().trim().max(500).optional(),
        category: z.string().trim().max(60).optional(),
      })
      .parse(req.body);
    return reply.code(201).send(await publishDocument(body, req.user!.email));
  });
  app.delete<{ Params: { id: string } }>("/trust/documents/:id", admin, async (req, reply) => {
    await unpublishDocument(req.params.id, req.user!.email);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string; decision: string } }>("/trust/requests/:id/:decision", admin, async (req, reply) => {
    if (req.params.decision !== "approve" && req.params.decision !== "deny") return reply.code(404).send({ error: "not found" });
    return decideAccessRequest(req.params.id, req.params.decision === "approve", req.user!.email);
  });

  // ---------------------------------------------------------------- analytics
  app.get("/analytics", async () => analytics());

  // ---------------------------------------------------------------- integrations (status only; never exposes secrets)
  app.get("/integrations", async () => ({
    llm: { enabled: aiEnabled(), provider: config.LLM_PROVIDER },
    embeddings: { enabled: Boolean(config.OPENAI_API_KEY) },
    slack: { enabled: slackEnabled(), channel: config.SLACK_REVIEW_CHANNEL },
    otp: { provider: config.OTP_PROVIDER },
    auth: { enabled: config.AUTH_ENABLED },
  }));
}
