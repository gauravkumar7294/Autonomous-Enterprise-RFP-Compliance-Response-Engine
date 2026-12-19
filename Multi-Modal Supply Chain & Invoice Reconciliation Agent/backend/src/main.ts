/** Fastify API: ingestion webhooks, audit dashboard REST API, and the mock ERP. */
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import Fastify from "fastify";
import { config } from "./core/config.js";
import { closePools, pool } from "./core/database.js";
import { registerMetrics } from "./core/metrics.js";
import { ensureBucket } from "./core/storage.js";
import { closeTemporalClient, getTemporalClient } from "./core/temporal.js";
import { agentRoutes } from "./api/v1/agent.js";
import { documentRoutes } from "./api/v1/documents.js";
import { erpMockRoutes } from "./api/v1/erpMock.js";
import { ingestRoutes } from "./api/v1/ingest.js";
import { reconciliationRoutes } from "./api/v1/reconciliations.js";

export async function buildApp() {
  const app = Fastify({
    logger: { level: config.NODE_ENV === "test" ? "warn" : config.LOG_LEVEL },
    // Behind CloudFront -> ALB: req.ip comes from X-Forwarded-For.
    trustProxy: true,
    bodyLimit: (config.MAX_UPLOAD_MB + 10) * 1024 * 1024, // Postmark sends attachments base64 in JSON
  });
  const origins = [config.WEB_PUBLIC_URL, ...config.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)];
  await app.register(cors, { origin: origins });
  registerMetrics(app);
  await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 20 } });

  app.get("/healthz", async () => ({ ok: true }));
  app.get("/readyz", async (_req, reply) => {
    try {
      await pool.query("SELECT 1");
      await getTemporalClient();
      return { ok: true };
    } catch (err) {
      return reply.code(503).send({ ok: false, error: (err as Error).message });
    }
  });

  await app.register(
    async (v1) => {
      await v1.register(ingestRoutes);
      await v1.register(reconciliationRoutes);
      await v1.register(documentRoutes);
      await v1.register(agentRoutes);
    },
    { prefix: "/api/v1" },
  );
  await app.register(erpMockRoutes, { prefix: "/erp/v1" });
  return app;
}

async function main() {
  await ensureBucket();
  const app = await buildApp();
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    // Kubernetes removes the pod from the target group while preStop sleeps; then in-flight
    // requests (including streaming copilot answers) finish before the process exits.
    await app.close();
    await closeTemporalClient();
    await closePools();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  await app.listen({ host: "0.0.0.0", port: config.API_PORT });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
