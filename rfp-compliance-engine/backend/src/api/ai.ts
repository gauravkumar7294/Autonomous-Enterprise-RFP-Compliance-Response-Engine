import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../core/auth.js";
import { aiEnabled, config } from "../core/config.js";
import { query } from "../core/database.js";
import { RewriteAction } from "../schemas/agentOutputs.js";
import { askCopilot, autoTagDocument, generateInsights, rewriteAnswer } from "../services/aiAssist.js";
import { redraftFlagged } from "../services/rfpWorkflow.js";
import { AutomationSettings, getSettings, updateSettings } from "../services/settings.js";

const reviewer = { preHandler: requireRole("REVIEWER") };
const admin = { preHandler: requireRole("ADMIN") };

export async function aiRoutes(app: FastifyInstance) {
  // ---- status / configuration (no secrets)
  app.get("/ai/status", async () => ({
    enabled: aiEnabled(),
    provider: config.LLM_PROVIDER,
    chat_model: config.LLM_PROVIDER === "anthropic" ? config.ANTHROPIC_CHAT_MODEL : config.OPENAI_CHAT_MODEL,
    fast_model: config.LLM_PROVIDER === "anthropic" ? config.ANTHROPIC_FAST_MODEL : config.OPENAI_TRIAGE_MODEL,
    embedding_model: config.OPENAI_EMBEDDING_MODEL,
    reranker: config.COHERE_API_KEY ? config.COHERE_RERANK_MODEL : null,
    confidence_threshold: config.CONFIDENCE_THRESHOLD,
  }));

  // ---- copilot: grounded Q&A over the knowledge base
  app.post("/ai/copilot", async (req) => {
    const body = z
      .object({
        question: z.string().trim().min(2).max(2000),
        history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) })).max(20).default([]),
      })
      .parse(req.body);
    return askCopilot(body.question, body.history);
  });

  // ---- answer rewrite suggestions (not saved; the reviewer accepts into the editor)
  app.post<{ Params: { id: string } }>("/questions/:id/assist", reviewer, async (req) => {
    const body = z
      .object({ action: RewriteAction, text: z.string().max(8000).optional(), language: z.string().max(40).optional() })
      .parse(req.body);
    return rewriteAnswer(req.params.id, body.action, body.text, body.language);
  });

  // ---- questionnaire insights
  app.get<{ Params: { id: string } }>("/rfps/:id/insights", async (req, reply) => {
    const [p] = await query<{ insights: unknown; insights_at: string | null }>(
      "SELECT insights, insights_at FROM rfp_projects WHERE id=$1",
      [req.params.id],
    );
    if (!p) return reply.code(404).send({ error: "not found" });
    return { insights: p.insights, generated_at: p.insights_at };
  });

  app.post<{ Params: { id: string } }>("/rfps/:id/insights", reviewer, async (req) => ({
    insights: await generateInsights(req.params.id, req.user!.email),
    generated_at: new Date().toISOString(),
  }));

  app.post<{ Params: { id: string } }>("/rfps/:id/redraft-flagged", reviewer, async (req) => ({
    requeued: await redraftFlagged(req.params.id, "manual: re-draft all flagged", req.user!.email),
  }));

  // ---- knowledge auto-tagging
  app.post<{ Params: { id: string } }>("/knowledge/:id/autotag", admin, async (req) => {
    const body = z.object({ apply: z.boolean().default(false) }).parse(req.body ?? {});
    return autoTagDocument(req.params.id, body.apply);
  });

  // ---- automation settings
  app.get("/settings", async () => getSettings());
  app.put("/settings", admin, async (req) => updateSettings(AutomationSettings.partial().parse(req.body), req.user!.email));

  // ---- AI usage report (last 30 days)
  app.get("/ai/usage", admin, async () => {
    const byFeature = await query(
      `SELECT feature, model, count(*)::int AS calls, sum(input_tokens)::int AS input_tokens,
              sum(output_tokens)::int AS output_tokens, count(*) FILTER (WHERE NOT ok)::int AS failures
       FROM ai_usage WHERE created_at > now() - interval '30 days'
       GROUP BY feature, model ORDER BY calls DESC`,
    );
    const daily = await query(
      `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::int AS calls,
              sum(input_tokens + output_tokens)::int AS tokens
       FROM ai_usage WHERE created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`,
    );
    return { by_feature: byFeature, daily };
  });

  // ---- activity feed (audit log, newest first)
  app.get("/activity", async (req) => {
    const { limit, project } = z
      .object({ limit: z.coerce.number().int().min(1).max(200).default(12), project: z.string().uuid().optional() })
      .parse(req.query);
    const rows = await query<{ id: string; at: string; actor: string; action: string; entity: string; entity_id: string; target: string | null; project_id: string | null }>(
      `SELECT a.id::text, a.created_at AS at, a.actor, a.action, a.entity, a.entity_id,
              COALESCE(p.client_name, d.title, q.question_text, u.email) AS target,
              COALESCE(p.id, q.project_id) AS project_id
       FROM audit_log a
       LEFT JOIN rfp_projects p ON a.entity = 'rfp_project' AND p.id = a.entity_id
       LEFT JOIN knowledge_documents d ON a.entity = 'knowledge_document' AND d.id = a.entity_id
       LEFT JOIN rfp_questions q ON a.entity = 'rfp_question' AND q.id = a.entity_id
       LEFT JOIN users u ON a.entity = 'user' AND u.id = a.entity_id
       WHERE a.action NOT IN ('LOGIN') AND ($2::uuid IS NULL OR COALESCE(p.id, q.project_id) = $2::uuid)
       ORDER BY a.created_at DESC LIMIT $1`,
      [limit, project ?? null],
    );
    return rows.map((r) => ({
      id: r.id,
      at: r.at,
      actor: r.actor === "system" ? "Automation" : r.actor,
      action: r.action.toLowerCase().replaceAll("_", " "),
      target: r.target ? (r.target.length > 70 ? `${r.target.slice(0, 69)}…` : r.target) : r.entity,
      project_id: r.project_id ?? undefined,
    }));
  });
}
