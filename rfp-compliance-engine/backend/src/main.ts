import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import { ZodError } from "zod";
import { aiRoutes } from "./api/ai.js";
import { publicAuthRoutes, userRoutes } from "./api/auth.js";
import { platformRoutes } from "./api/platform.js";
import { publicTrustRoutes } from "./api/publicTrust.js";
import { knowledgeRoutes } from "./api/knowledge.js";
import { rfpRoutes } from "./api/rfps.js";
import { authenticate } from "./core/auth.js";
import { config } from "./core/config.js";
import { pool } from "./core/database.js";
import { httpDuration, registerQueueMetrics, registry } from "./core/metrics.js";
import { runMigrations } from "./db/migrate.js";
import { kickDrain } from "./workers/drain.js";
import { connection, queue } from "./workers/queue.js";

// Serverless hosts have no init container: apply pending migrations before serving (advisory-locked).
if (config.MIGRATE_ON_START) await runMigrations((msg) => console.log(msg));

const app = Fastify({
  logger: { redact: ["req.headers.authorization"] },
  bodyLimit: 50 * 1024 * 1024,
  trustProxy: true,
});

await app.register(cors, { origin: [config.WEB_PUBLIC_URL], allowedHeaders: ["Content-Type", "Authorization"] });
await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, files: 1 } });

// Baseline security headers (the API serves JSON and file downloads only).
app.addHook("onSend", async (_req, reply) => {
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("X-Frame-Options", "DENY");
  reply.header("Referrer-Policy", "no-referrer");
});

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof ZodError) return reply.code(400).send({ error: "validation", issues: err.issues });
  const status = (err as { statusCode?: number }).statusCode ?? 500;
  if (status >= 500) app.log.error(err);
  // 503 = AI provider not configured: the message is safe and actionable, so pass it through.
  const expose = status < 500 || status === 503;
  return reply.code(status).send({ error: expose ? (err as Error).message : "internal error" });
});

// ---- Metrics: request latency by route *pattern* (bounded label cardinality) ----
const PROBE_PATHS = new Set(["/metrics", "/livez", "/readyz", "/health"]);
app.addHook("onResponse", async (req, reply) => {
  const route = req.routeOptions.url ?? "unmatched";
  if (PROBE_PATHS.has(route)) return;
  httpDuration.observe({ method: req.method, route, status_code: String(reply.statusCode) }, reply.elapsedTime / 1000);
  // JOB_MODE=serverless: process queued jobs after responding (no-op in worker mode).
  if (route.startsWith("/api/")) kickDrain();
});
registerQueueMetrics(queue);

// ---- Probes. These live outside /api, so the ingress never exposes them publicly. ----
let shuttingDown = false;

// Liveness: the process is up. No dependency checks, so a DB outage never restart-loops every pod.
// Probes are hit every few seconds by Kubernetes and the load balancer; keep them out of the logs.
const quiet = { logLevel: "silent" as const };

app.get("/livez", quiet, async () => ({ ok: true }));

// Readiness: can serve traffic. Fails during shutdown so the load balancer drains this pod first.
app.get("/readyz", quiet, async (_req, reply) => {
  if (shuttingDown) return reply.code(503).send({ ok: false, reason: "shutting down" });
  try {
    await Promise.all([pool.query("SELECT 1"), connection.ping()]);
    return { ok: true };
  } catch (err) {
    return reply.code(503).send({ ok: false, reason: (err as Error).message });
  }
});

app.get("/health", quiet, async () => {
  await pool.query("SELECT 1");
  return { ok: true };
});

app.get("/metrics", quiet, async (_req, reply) => {
  reply.header("Content-Type", registry.contentType);
  return registry.metrics();
});

await app.register(
  async (v1) => {
    await v1.register(publicAuthRoutes);
    await v1.register(publicTrustRoutes);
    // Everything else requires a signed-in user; per-route role checks narrow it further.
    await v1.register(async (secured) => {
      secured.addHook("onRequest", authenticate);
      await secured.register(userRoutes);
      await secured.register(knowledgeRoutes);
      await secured.register(rfpRoutes);
      await secured.register(aiRoutes);
      await secured.register(platformRoutes);
    });
  },
  { prefix: "/api/v1" },
);

if (!config.AUTH_ENABLED) {
  app.log.warn("Sign-in is OFF (AUTH_ENABLED=false): anyone who can reach this API has admin access. Do not expose it publicly.");
}

await app.listen({ port: config.API_PORT, host: "0.0.0.0" });

// ---- Graceful shutdown (Kubernetes sends SIGTERM on scale-down and rolling deploys) ----
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`${signal} received: draining`);
  const force = setTimeout(() => process.exit(1), config.SHUTDOWN_GRACE_SECONDS * 1000);
  force.unref();
  try {
    await app.close(); // stops accepting connections, waits for in-flight requests
    await Promise.allSettled([queue.close(), pool.end()]);
    await connection.quit().catch(() => {});
  } finally {
    process.exit(0);
  }
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
