/**
 * POST /api/v1/agent/chat: the AP Copilot, streamed as Server-Sent Events.
 *   event: text      {"delta": "..."}
 *   event: tool      {"name": "get_reconciliation", "status": "running" | "done" | "error"}
 *   event: proposal  {"proposal": {...}}   (a decision for the analyst to confirm; nothing is submitted)
 *   event: done      {"stopReason": "end_turn", "model": "..."}
 *   event: error     {"message": "..."}
 * GET /api/v1/agent/status tells the UI whether the copilot is configured.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { agentEnabled, config } from "../../core/config.js";
import { agentRequests } from "../../core/metrics.js";
import { runCopilot, type CopilotEvent } from "../../agent/copilot.js";

const ChatBody = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(8000) }))
    .min(1)
    .max(40)
    .refine((m) => m[m.length - 1]!.role === "user", "The last message must be from the user"),
  context: z.object({ runId: z.uuid().optional() }).default({}),
});

// Sliding one-minute window per client IP, per pod. A soft guard against a runaway client; the WAF
// rate rule at the edge is the global limit.
const hits = new Map<string, number[]>();
function allow(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= config.AGENT_RATE_PER_MIN) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 10_000) hits.clear(); // bounded memory under an IP-spraying client
  return true;
}

export async function agentRoutes(app: FastifyInstance) {
  app.get("/agent/status", async () => ({ enabled: agentEnabled(), model: agentEnabled() ? config.AGENT_MODEL : null }));

  app.post("/agent/chat", async (req, reply) => {
    if (!agentEnabled()) {
      agentRequests.inc({ outcome: "disabled" });
      return reply.code(503).send({ error: "The copilot is not configured (set ANTHROPIC_API_KEY and AGENT_ENABLED=true)" });
    }
    const parsed = ChatBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
    if (!allow(req.ip)) {
      agentRequests.inc({ outcome: "rate_limited" });
      return reply.code(429).header("retry-after", "60").send({ error: "Too many copilot requests; try again in a minute" });
    }

    // Take over the socket for SSE. Headers already set by plugins (CORS) are carried over.
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      ...(reply.getHeaders() as Record<string, string>),
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no", // no proxy buffering: tokens reach the browser as they are produced
    });
    res.flushHeaders();

    const abort = new AbortController();
    res.on("close", () => abort.abort());
    const send = (e: CopilotEvent) => {
      if (res.writableEnded) return;
      const { type, ...data } = e;
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // Comment frames keep idle connections open through the ALB (60 s idle timeout) during long tool calls.
    const keepAlive = setInterval(() => !res.writableEnded && res.write(": ping\n\n"), 15_000);

    try {
      const outcome = await runCopilot(parsed.data.messages, parsed.data.context, send, abort.signal);
      if (outcome === "refused") {
        send({ type: "text", delta: "\n\nI can't help with that request. Try rephrasing it as a question about the reconciliation queue." });
      }
      agentRequests.inc({ outcome });
    } catch (err) {
      agentRequests.inc({ outcome: "error" });
      if (!abort.signal.aborted) {
        req.log.error({ err }, "copilot failed");
        const message =
          err instanceof Anthropic.RateLimitError
            ? "The model is rate limited right now. Try again in a moment."
            : err instanceof Anthropic.AuthenticationError
              ? "The copilot's API credentials were rejected. Ask an administrator to check ANTHROPIC_API_KEY."
              : err instanceof Anthropic.APIError
                ? `The model request failed (${err.status ?? "network"}). Try again.`
                : "Something went wrong while answering. Try again.";
        send({ type: "error", message });
      }
    } finally {
      clearInterval(keepAlive);
      if (!res.writableEnded) res.end();
    }
  });
}
