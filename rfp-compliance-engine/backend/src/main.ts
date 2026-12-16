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

app.get("/health", async () => {
  await pool.query("SELECT 1");
  return { ok: true };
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
