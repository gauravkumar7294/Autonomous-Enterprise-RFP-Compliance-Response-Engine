/** Fastify API: webhooks, operator API (+ SSE), and the mock SaaS used for local demos. */
import cors from "@fastify/cors";
import Fastify from "fastify";
import { config } from "./core/config.js";
import { closePools, pool } from "./core/database.js";
import { registerMetrics } from "./core/metrics.js";
import { closeRedis, redis } from "./core/redisClient.js";
import { demoWorld } from "./mock/scenarios.js";
import { MockSaasStore } from "./mock/store.js";
import { operatorRoutes } from "./api/v1/approvals.js";
import { mockSaasRoutes } from "./api/v1/mockSaas.js";
import { webhookRoutes } from "./api/v1/webhooks.js";
import { buildProviders } from "./providers/index.js";
import { kickDrain } from "./services/serverlessDrain.js";
import { startWorker } from "./worker.js";

export async function buildApp() {
  const app = Fastify({ logger: { level: config.NODE_ENV === "test" ? "warn" : config.LOG_LEVEL }, trustProxy: true, bodyLimit: 2 * 1024 * 1024 });
  const origins = [config.WEB_PUBLIC_URL, ...config.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)];
  await app.register(cors, { origin: origins });

  registerMetrics(app);
  if (config.PROCESS_IN_REQUEST) {
    // No always-on worker: operator traffic also runs any tickets left due in the queue.
    app.addHook("onResponse", async (req) => {
      if (req.url.startsWith("/api/v1/") && !req.url.startsWith("/api/v1/webhooks")) kickDrain();
    });
  }
  app.get("/healthz", async () => ({ ok: true }));
  app.get("/readyz", async (_req, reply) => {
    try {
      await pool.query("SELECT 1");
      await redis().ping();
      return { ok: true };
    } catch (err) {
      return reply.code(503).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  await app.register(webhookRoutes, { prefix: "/api/v1/webhooks" });
  await app.register(operatorRoutes, { prefix: "/api/v1", providers: buildProviders() });

  const serveMock = config.MOCK_SAAS_SERVE === "auto" ? config.MOCK_SAAS_ENABLED : config.MOCK_SAAS_SERVE === "true";
  if (serveMock) {
    const world = () => demoWorld(new Date());
    const initial = world();
    const store = new MockSaasStore(initial.seed);
    // The mock keeps tickets in memory, Postgres keeps them forever: continue numbering past stored
    // ids so a restarted API never reuses a ticket id (and its webhook event ids, which are deduped).
    try {
      const r = await pool.query<{ max: string | null }>(
        "SELECT max(external_ticket_id::bigint)::text AS max FROM tickets WHERE source = 'mock' AND external_ticket_id ~ '^[0-9]+$'",
      );
      if (r.rows[0]?.max) store.reserveTicketIdsThrough(Number(r.rows[0].max));
    } catch (err) {
      app.log.warn({ err }, "could not read stored mock ticket ids; numbering starts at 1001");
    }
    await app.register(mockSaasRoutes, {
      store,
      presets: initial.presets,
      resetSeed: () => world().seed,
      // The mock Zendesk calls our webhook just like a Zendesk trigger would.
      deliverWebhook: async (event) => {
        const body = JSON.stringify(event);
        const res = await fetch(config.MOCK_WEBHOOK_TARGET, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Mock-Webhook-Token": config.MOCK_WEBHOOK_TOKEN },
          body,
        });
        if (!res.ok) throw new Error(`webhook target answered ${res.status}`);
      },
    });
  }
  return app;
}

if (process.env.VERCEL) {
  // Vercel's Fastify runtime takes over listen(). Not awaited at top level: a pending top-level
  // await would keep the module (and so every request) from ever finishing loading.
  buildApp()
    .then((app) => app.listen({ port: config.API_PORT, host: "0.0.0.0" }))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
} else if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/main.ts")) {
  const app = await buildApp();
  await app.listen({ port: config.API_PORT, host: "0.0.0.0" });
  const stopWorker = config.WORKER_INLINE ? startWorker((m, e) => app.log.info(e ?? {}, m)) : null;
  const shutdown = async () => {
    await app.close();
    await stopWorker?.();
    await Promise.allSettled([closeRedis(), closePools()]);
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
