/**
 * Operator API (support engineers): ticket inbox, run detail, approve / reject / modify proposed
 * actions, audit log, and a Server-Sent Events stream for live updates.
 * Auth: Bearer token from OPERATOR_TOKENS (the Next.js BFF holds it server-side).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { operatorTokens } from "../../core/config.js";
import { subscribe } from "../../core/redisClient.js";
import { safeEqual } from "../../core/security.js";
import * as repo from "../../db/repo.js";
import type { Providers } from "../../providers/index.js";
import { approve, ApprovalError, reject } from "../../services/approvals.js";
import { fleetRoutes } from "./fleet.js";

declare module "fastify" {
  interface FastifyRequest {
    operator?: string;
  }
}

const Uuid = z.uuid();

export async function operatorRoutes(app: FastifyInstance, opts: { providers: Providers }) {
  const tokens = operatorTokens();
  app.addHook("onRequest", async (req: FastifyRequest, reply: FastifyReply) => {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    for (const [t, name] of tokens) {
      if (token && safeEqual(token, t)) {
        req.operator = name;
        return;
      }
    }
    return reply.code(401).send({ error: "operator authentication required" });
  });

  const sendError = (reply: FastifyReply, err: unknown) => {
    if (err instanceof ApprovalError) return reply.code(err.status).send({ error: err.code, message: err.message, details: err.details });
    throw err;
  };

  app.get("/tickets", async (req) => {
    const limit = Math.min(200, Number((req.query as { limit?: string }).limit ?? 50));
    return { tickets: await repo.listTickets(limit) };
  });

  app.get("/tickets/:id", async (req, reply) => {
    const id = Uuid.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid id" });
    const detail = await repo.ticketDetail(id.data);
    return detail ?? reply.code(404).send({ error: "not found" });
  });

  app.post("/approvals/:id/approve", async (req, reply) => {
    const id = Uuid.safeParse((req.params as { id: string }).id);
    const body = z
      .object({ reply: z.string().min(1).max(10_000).optional(), amount_cents: z.number().int().positive().optional() })
      .strict()
      .safeParse(req.body ?? {});
    if (!id.success || !body.success) return reply.code(400).send({ error: "invalid request" });
    try {
      const r = await approve(id.data, req.operator!, { reply: body.data.reply, amountCents: body.data.amount_cents }, { providers: opts.providers });
      return { approval: r.approval, outcome: r.outcome, verdict: r.verdict };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post("/approvals/:id/reject", async (req, reply) => {
    const id = Uuid.safeParse((req.params as { id: string }).id);
    const body = z.object({ note: z.string().max(2000).optional() }).safeParse(req.body ?? {});
    if (!id.success || !body.success) return reply.code(400).send({ error: "invalid request" });
    try {
      return { approval: await reject(id.data, req.operator!, body.data.note) };
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get("/audit", async (req) => {
    const q = req.query as { limit?: string; before?: string };
    return { entries: await repo.listAudit(Math.min(500, Number(q.limit ?? 100)), q.before && /^\d+$/.test(q.before) ? q.before : undefined) };
  });

  app.get("/me", async (req) => ({ operator: req.operator }));

  // Agent fleet, dashboard, incidents, knowledge, policy (same auth hook: registered in this scope).
  await app.register(fleetRoutes);

  // Live updates: one SSE stream per open sidebar, fed by Redis pub/sub across API pods.
  app.get("/events", async (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write(`event: ready\ndata: {"operator":${JSON.stringify(req.operator)}}\n\n`);
    const unsubscribe = await subscribe((e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
    req.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
}
