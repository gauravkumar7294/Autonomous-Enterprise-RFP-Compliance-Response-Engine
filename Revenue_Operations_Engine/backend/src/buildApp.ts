/** HTTP layer. Every body is validated with zod; webhooks from Twilio, Cal.com and Slack are signature-checked. */
import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { config } from "./core/config.js";
import { RevOpsEngine } from "./pipeline/engine.js";
import { BatchIngestBody, CalcomWebhook, HitlDecision, InboundReply, IngestBody } from "./schemas/api.js";
import { LEAD_STATUSES, TIERS } from "./schemas/domain.js";
import { verifyCalcomSignature } from "./services/calcom.js";
import { verifyTwilioSignature } from "./services/messaging.js";
import { verifySlackSignature } from "./services/slack.js";

declare module "fastify" {
  interface FastifyRequest { rawBody?: string }
  interface FastifyInstance {
    /** Graceful shutdown, step 1: /readyz starts answering 503 so the load balancer drains this pod. */
    markDraining(): void;
  }
}

/** /readyz gives the store this long to answer before reporting not ready. */
const READY_TIMEOUT_MS = 2000;

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function buildApp(engine: RevOpsEngine, opts: { logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 2 * 1024 * 1024 });

  // Keep the raw body: Cal.com and Slack sign the exact bytes.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    req.rawBody = body as string;
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch (err) {
      (err as any).statusCode = 400;
      done(err as Error, undefined);
    }
  });
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (req, body, done) => {
    req.rawBody = body as string;
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof z.ZodError) return reply.code(400).send({ error: "validation_failed", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? "internal_error" : err.message });
  });

  /** n8n and other internal callers send x-api-key. Open only when INTERNAL_API_KEY is empty (local dev). */
  const internal = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!config.INTERNAL_API_KEY) return;
    const key = req.headers["x-api-key"];
    if (typeof key !== "string" || !safeEqual(key, config.INTERNAL_API_KEY)) return reply.code(401).send({ error: "unauthorized" });
  };

  // ── Observability ──
  // Request metrics, labelled by the route template (routeOptions.url, e.g. /leads/:id), never the raw URL.
  const m = engine.metrics;
  app.addHook("onResponse", async (req, reply) => {
    const route = req.routeOptions.url ?? "unmatched";
    const method = req.method;
    m.httpRequests.inc({ method, route, status: String(reply.statusCode) });
    m.httpDuration.observe({ method, route }, reply.elapsedTime / 1000);
  });

  // Prometheus scrape target. Unauthenticated: cluster-internal only (never route it through the public ingress).
  app.get("/metrics", async (_req, reply) => reply.header("content-type", m.contentType).send(await m.render()));

  // Liveness: the process is up and serving. Never touches the database (a DB outage must not restart every pod).
  app.get("/healthz", async () => ({ ok: true, llm: engine.llm?.model ?? "heuristic", providers: engine.p.modes }));

  // Readiness: send traffic here only while the primary database answers and we are not shutting down.
  let draining = false;
  app.decorate("markDraining", () => {
    draining = true;
  });
  app.get("/readyz", async (_req, reply) => {
    if (draining) return reply.code(503).send({ ready: false, reason: "shutting_down" });
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        engine.store.ping(),
        new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("store ping timed out")), READY_TIMEOUT_MS))),
      ]);
      return { ready: true };
    } catch (err) {
      return reply.code(503).send({ ready: false, reason: "store_unavailable", error: err instanceof Error ? err.message : String(err) });
    } finally {
      clearTimeout(timer);
    }
  });

  // ── Leads ──
  app.post("/leads/ingest", { preHandler: internal }, async (req) => engine.ingestLead(IngestBody.parse(req.body).lead));

  app.post("/leads/batch", { preHandler: internal }, async (req) => {
    const { leads } = BatchIngestBody.parse(req.body);
    const results = [];
    // Sequential on purpose: enrichment and LLM APIs are rate limited.
    for (const lead of leads) {
      try {
        results.push({ email: lead.email, ok: true, ...(await engine.ingestLead(lead)) });
      } catch (err) {
        results.push({ email: lead.email, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return { count: results.length, results };
  });

  app.get("/leads", { preHandler: internal }, async (req) => {
    const q = z.object({ status: z.enum(LEAD_STATUSES).optional(), tier: z.enum(TIERS).optional() }).parse(req.query);
    return { leads: await engine.store.reader().listLeads(q) };
  });

  app.get("/leads/:id", { preHandler: internal }, async (req, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    // Read-only view: served by a read replica when DATABASE_READ_URL is set.
    const db = engine.store.reader();
    const lead = await db.getLead(id);
    if (!lead) return reply.code(404).send({ error: "not_found" });
    const conversations = await db.listConversations(id);
    return {
      lead,
      enrichment: await db.getEnrichment(id),
      conversations: await Promise.all(conversations.map(async (c) => ({ ...c, messages: await db.listMessages(c.id, 200) }))),
      bookings: await db.listBookings(id),
    };
  });

  // ── Email sequence: n8n calls this after each wait ──
  app.post("/sequences/:leadId/advance", { preHandler: internal }, async (req) => {
    const { leadId } = z.object({ leadId: z.uuid() }).parse(req.params);
    return engine.advanceSequence(leadId);
  });

  // ── Inbound replies (normalised by n8n) ──
  app.post("/webhooks/inbound-reply", { preHandler: internal }, async (req) => engine.handleInboundReply(InboundReply.parse(req.body)));

  // ── Twilio WhatsApp, direct (when not routed through n8n) ──
  app.post("/webhooks/twilio", async (req, reply) => {
    const params = (req.body ?? {}) as Record<string, string>;
    if (config.TWILIO_AUTH_TOKEN) {
      const url = config.TWILIO_WEBHOOK_URL || `${req.protocol}://${req.host}${req.url}`;
      if (!verifyTwilioSignature(config.TWILIO_AUTH_TOKEN, url, params, req.headers["x-twilio-signature"] as string | undefined)) {
        return reply.code(403).send({ error: "invalid_signature" });
      }
    }
    const result = await engine.handleInboundReply(
      InboundReply.parse({ channel: "WHATSAPP", providerMessageId: params.MessageSid, from: params.From, body: params.Body ?? "" }),
    );
    // Empty TwiML: replies are sent through the REST API so they are logged and idempotent.
    reply.header("content-type", "text/xml").send(`<?xml version="1.0" encoding="UTF-8"?><Response></Response>`);
    req.log.info({ result }, "twilio reply processed");
  });

  // ── Cal.com booking webhooks ──
  app.post("/webhooks/calcom", async (req, reply) => {
    // Direct from Cal.com: signed raw body. Via n8n (which re-serialises JSON): the internal API key instead.
    const key = req.headers["x-api-key"];
    const viaN8n = !!config.INTERNAL_API_KEY && typeof key === "string" && safeEqual(key, config.INTERNAL_API_KEY);
    if (!viaN8n && config.CALCOM_WEBHOOK_SECRET && !verifyCalcomSignature(config.CALCOM_WEBHOOK_SECRET, req.rawBody ?? "", req.headers["x-cal-signature-256"] as string | undefined)) {
      return reply.code(403).send({ error: "invalid_signature" });
    }
    return engine.handleCalcomEvent(CalcomWebhook.parse(req.body));
  });

  // ── Human in the loop ──
  app.get("/hitl/tasks", { preHandler: internal }, async (req) => {
    const { status } = z.object({ status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional() }).parse(req.query);
    return { tasks: await engine.store.reader().listHitlTasks(status) };
  });

  app.post("/hitl/approve-reply", { preHandler: internal }, async (req) => engine.resolveHitl(HitlDecision.parse(req.body)));

  // Slack interactive buttons (Approve / Reject on the approval card).
  app.post("/hitl/slack-actions", async (req, reply) => {
    if (!config.SLACK_SIGNING_SECRET && config.NODE_ENV === "production") return reply.code(503).send({ error: "SLACK_SIGNING_SECRET not configured" });
    if (config.SLACK_SIGNING_SECRET && !verifySlackSignature(config.SLACK_SIGNING_SECRET, req.rawBody ?? "", req.headers["x-slack-request-timestamp"] as string | undefined, req.headers["x-slack-signature"] as string | undefined)) {
      return reply.code(403).send({ error: "invalid_signature" });
    }
    const payload = JSON.parse(((req.body ?? {}) as Record<string, string>).payload ?? "{}");
    const action = payload.actions?.[0];
    if (!action?.value) return { ok: true };
    const res = await engine.resolveHitl({
      taskId: action.value,
      decision: action.action_id === "hitl_approve" ? "APPROVE" : "REJECT",
      reviewer: payload.user?.username ?? payload.user?.id ?? "slack",
      resumeAutomation: false,
    });
    const text = res.status === "NOT_PENDING" ? "This task was already handled." : res.sent ? "Approved and sent." : "Rejected: the thread stays with you.";
    return { response_type: "ephemeral", replace_original: false, text };
  });

  // ── Dev only: everything the mock providers "sent" ──
  if (config.NODE_ENV !== "production") {
    app.get("/dev/outbox", async () => ({ entries: engine.p.outbox.entries }));
  }

  return app;
}
