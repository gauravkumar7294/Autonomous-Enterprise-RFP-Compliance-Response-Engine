/**
 * Inbound ticket webhooks. Each route verifies the provider's signature over the RAW body, drops
 * duplicate deliveries, redacts the message before it is stored, records the ticket and enqueues it
 * (debounced). The agent never runs in the request path: the webhook answers 202 in milliseconds.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { config } from "../../core/config.js";
import { pool } from "../../core/database.js";
import { publish, redis } from "../../core/redisClient.js";
import { redact, safeEqual, verifyIntercomSignature, verifyZendeskSignature } from "../../core/security.js";
import * as repo from "../../db/repo.js";
import { scheduleDrain } from "../../services/serverlessDrain.js";
import { enqueueTicket, isDuplicateEvent } from "../../services/ticketQueue.js";

type Normalized = { externalId: string; email: string; subject: string; body: string; eventId: string };

const ZendeskPayload = z.object({
  ticket_id: z.union([z.string(), z.number()]).transform(String),
  customer_email: z.email(),
  subject: z.string().default("(no subject)"),
  message_body: z.string().min(1).max(20_000),
  event_id: z.string().optional(),
});

const IntercomPayload = z.object({
  id: z.string(),
  topic: z.string(),
  data: z.object({
    item: z.object({
      id: z.union([z.string(), z.number()]).transform(String),
      source: z
        .object({ subject: z.string().nullish(), body: z.string().nullish(), author: z.object({ email: z.string().nullish() }).partial().nullish() })
        .partial()
        .nullish(),
      conversation_parts: z
        .object({ conversation_parts: z.array(z.object({ body: z.string().nullish(), author: z.object({ type: z.string().nullish(), email: z.string().nullish() }).partial().nullish() })) })
        .nullish(),
    }),
  }),
});

const stripHtml = (s: string) => s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();

async function ingest(source: repo.TicketSource, n: Normalized, req: FastifyRequest, reply: FastifyReply) {
  if (await isDuplicateEvent(redis(), `${source}:${n.eventId}`)) return reply.code(200).send({ status: "duplicate" });
  const ticket = await repo.upsertTicketMessage({
    source,
    externalId: n.externalId,
    requesterEmail: n.email,
    subject: redact(n.subject).text,
    body: redact(n.body).text,
  });
  await repo.audit(pool, { ticketId: ticket.id, actor: "system", event: "ticket.message_received", payload: { source, event_id: n.eventId, messages: ticket.messages.length } });
  await enqueueTicket(redis(), ticket.id, config.TICKET_DEBOUNCE_MS);
  if (config.PROCESS_IN_REQUEST) scheduleDrain(config.TICKET_DEBOUNCE_MS + 250);
  await publish({ type: "ticket.updated", ticketId: ticket.id, status: ticket.status });
  req.log.info({ ticketId: ticket.id, source }, "ticket enqueued");
  return reply.code(202).send({ status: "queued", ticket_id: ticket.id });
}

export async function webhookRoutes(app: FastifyInstance) {
  // Keep the raw body for signature verification.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    (req as FastifyRequest & { rawBody?: string }).rawBody = body as string;
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch (err) {
      (err as { statusCode?: number }).statusCode = 400;
      done(err as Error, undefined);
    }
  });
  const raw = (req: FastifyRequest) => (req as FastifyRequest & { rawBody?: string }).rawBody ?? "";

  app.post("/zendesk", async (req, reply) => {
    const ok = verifyZendeskSignature(
      raw(req),
      req.headers["x-zendesk-webhook-signature"] as string | undefined,
      req.headers["x-zendesk-webhook-signature-timestamp"] as string | undefined,
      config.ZENDESK_WEBHOOK_SECRET,
    );
    if (!ok) return reply.code(401).send({ error: "invalid signature" });
    const p = ZendeskPayload.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: z.prettifyError(p.error) });
    const eventId = p.data.event_id ?? (req.headers["x-zendesk-webhook-invocation-id"] as string | undefined) ?? `${p.data.ticket_id}:${raw(req).length}:${p.data.message_body.slice(0, 32)}`;
    return ingest("zendesk", { externalId: p.data.ticket_id, email: p.data.customer_email, subject: p.data.subject, body: p.data.message_body, eventId }, req, reply);
  });

  app.post("/intercom", async (req, reply) => {
    if (!verifyIntercomSignature(raw(req), req.headers["x-hub-signature"] as string | undefined, config.INTERCOM_CLIENT_SECRET)) {
      return reply.code(401).send({ error: "invalid signature" });
    }
    const p = IntercomPayload.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: z.prettifyError(p.error) });
    if (!["conversation.user.created", "conversation.user.replied"].includes(p.data.topic)) return reply.code(200).send({ status: "ignored" });
    const item = p.data.data.item;
    const parts = item.conversation_parts?.conversation_parts ?? [];
    const lastUser = [...parts].reverse().find((x) => x.author?.type === "user" || x.author?.type === "lead");
    const email = lastUser?.author?.email ?? item.source?.author?.email;
    const body = stripHtml(lastUser?.body ?? item.source?.body ?? "");
    if (!email || !body) return reply.code(400).send({ error: "conversation has no user email or message body" });
    return ingest("intercom", { externalId: item.id, email, subject: stripHtml(item.source?.subject ?? "") || "Intercom conversation", body, eventId: p.data.id }, req, reply);
  });

  // Mock ticketing dashboard (local demo). Disabled with the mock SaaS.
  app.post("/mock", async (req, reply) => {
    if (!config.MOCK_SAAS_ENABLED) return reply.code(404).send({ error: "not found" });
    if (!safeEqual(String(req.headers["x-mock-webhook-token"] ?? ""), config.MOCK_WEBHOOK_TOKEN)) return reply.code(401).send({ error: "invalid token" });
    const p = ZendeskPayload.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: z.prettifyError(p.error) });
    return ingest("mock", { externalId: p.data.ticket_id, email: p.data.customer_email, subject: p.data.subject, body: p.data.message_body, eventId: p.data.event_id ?? `${p.data.ticket_id}:${Date.now()}` }, req, reply);
  });
}
