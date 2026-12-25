import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

// Workspace scripts run with cwd=backend/ (or evals/), so load the repo-root .env explicitly.
const rootEnv = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(rootEnv)) dotenv.config({ path: rootEnv, quiet: true });

const bool = (def: "true" | "false") =>
  z.enum(["true", "false"]).default(def).transform((v) => v === "true");

/** Typed, validated environment (the TypeScript equivalent of pydantic BaseSettings). */
const Env = z.object({
  NODE_ENV: z.string().default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  API_PORT: z.coerce.number().default(8000),
  API_PUBLIC_URL: z.string().default("http://localhost:8000"),
  WEB_PUBLIC_URL: z.string().default("http://localhost:3000"),
  CORS_ORIGINS: z.string().default(""),

  DATABASE_URL: z.string().default("postgres://copilot:copilot@localhost:5432/copilot"),
  DB_POOL_MAX: z.coerce.number().int().min(1).default(10),
  DB_SSL: z.enum(["disable", "require"]).default("disable"),
  // Optional read replica (Aurora reader endpoint) for analytics and history reads. Empty = the writer.
  DATABASE_READ_URL: z.string().default(""),
  DB_READ_POOL_MAX: z.coerce.number().int().min(1).default(10),
  // A rediss:// URL turns on TLS (ElastiCache in-transit encryption).
  REDIS_URL: z.string().default("redis://localhost:6379"),

  // --- Diagnostic agent ---
  ANTHROPIC_API_KEY: z.string().default(""),
  // auto: Claude when ANTHROPIC_API_KEY is set, otherwise the offline heuristic investigator.
  AGENT_MODEL_PROVIDER: z.enum(["auto", "claude", "heuristic"]).default("auto"),
  AGENT_MODEL: z.string().default("claude-opus-5-5"),
  AGENT_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("high"),
  // Circuit breaker: model turns that may call read-only tools before the agent must propose.
  AGENT_MAX_STEPS: z.coerce.number().int().min(1).max(20).default(6),
  // Specialist fleet (triage, reply QA, churn, summary, knowledge gaps): advisory and read-only.
  FLEET_ENABLED: bool("true"),
  // Load testing only: delay per offline-model turn, so autoscaling can be exercised without Claude.
  HEURISTIC_LATENCY_MS: z.coerce.number().int().min(0).max(60_000).default(0),
  FLEET_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("low"),

  // --- Queue / debouncing ---
  // Rapid follow-ups within this window collapse into one agent run on the latest ticket state.
  TICKET_DEBOUNCE_MS: z.coerce.number().int().min(0).default(3000),
  TICKET_LOCK_TTL_MS: z.coerce.number().int().min(10_000).default(180_000),
  // Run the queue consumer inside the API process (single-process dev). Production runs worker.ts.
  WORKER_INLINE: bool("false"),
  // Serverless hosts (Vercel) have no always-on worker: run due tickets in the background of the
  // webhook request that queued them (after the debounce), and on later API traffic.
  PROCESS_IN_REQUEST: bool("false"),
  // Tickets one worker process runs at once. Beyond this, due tickets wait in the queue, which is
  // the backlog signal KEDA scales the worker Deployment on.
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(8),
  // Worker-only HTTP port for /metrics, /healthz and /readyz (0 = off). The API serves them on API_PORT.
  WORKER_METRICS_PORT: z.coerce.number().int().min(0).default(9464),

  // --- Policy guard ---
  // Global kill switch for every write action (approved or not).
  WRITE_ACTIONS_ENABLED: bool("true"),
  // LOW-risk actions (tagging, password-reset email) execute without a click when true.
  AUTO_EXECUTE_LOW_RISK: bool("true"),
  // Hard cap on any refund the agent may propose. Above it the guard blocks: finance handles it.
  REFUND_MAX_CENTS: z.coerce.number().int().min(0).default(10_000),
  // SOP: outage credits need at least this much customer-facing downtime in the billing period.
  OUTAGE_MIN_DOWNTIME_MINUTES: z.coerce.number().int().min(0).default(120),
  MAX_PASSWORD_RESETS_PER_HOUR: z.coerce.number().int().min(1).default(3),

  // --- Operators (support engineers). name:token pairs, comma-separated. SSO goes in the BFF. ---
  OPERATOR_TOKENS: z.string().default("dev-operator:dev-operator-token"),

  // --- Inbound webhooks ---
  ZENDESK_WEBHOOK_SECRET: z.string().default("dev-zendesk-secret"),
  INTERCOM_CLIENT_SECRET: z.string().default("dev-intercom-secret"),
  // Shared token for the mock ticketing dashboard's webhook.
  MOCK_WEBHOOK_TOKEN: z.string().default("dev-mock-webhook-token"),

  // --- Integrations. Defaults point at the mock SaaS this API serves under /mock. ---
  // Demo mode: accept tickets from the mock ticketing dashboard (POST /api/v1/webhooks/mock).
  MOCK_SAAS_ENABLED: bool("true"),
  // Mount the mock SaaS (/mock/*) in this process. auto = when MOCK_SAAS_ENABLED. On Kubernetes the
  // mock keeps its state in memory, so it runs as its own single-replica Deployment (true there,
  // false on the horizontally scaled API pods).
  MOCK_SAAS_SERVE: z.enum(["auto", "true", "false"]).default("auto"),
  STRIPE_API_BASE: z.string().default("http://localhost:8000/mock/stripe"),
  STRIPE_SECRET_KEY: z.string().default("sk_test_mock"),
  ZENDESK_API_BASE: z.string().default("http://localhost:8000/mock/zendesk"),
  ZENDESK_EMAIL: z.string().default("copilot@example.com"),
  ZENDESK_API_TOKEN: z.string().default("mock-zendesk-token"),
  INTERNAL_API_BASE: z.string().default("http://localhost:8000/mock/internal"),
  INTERNAL_API_TOKEN: z.string().default("mock-internal-token"),
  // Where the mock Zendesk delivers its "ticket created/updated" webhook.
  MOCK_WEBHOOK_TARGET: z.string().default("http://localhost:8000/api/v1/webhooks/mock"),
});

export const config = Env.parse(process.env);
export type Config = typeof config;

if (config.NODE_ENV === "production") {
  const devSecrets = [
    ["ZENDESK_WEBHOOK_SECRET", config.ZENDESK_WEBHOOK_SECRET],
    ["INTERCOM_CLIENT_SECRET", config.INTERCOM_CLIENT_SECRET],
    ["MOCK_WEBHOOK_TOKEN", config.MOCK_WEBHOOK_TOKEN],
    ["OPERATOR_TOKENS", config.OPERATOR_TOKENS],
  ].filter(([, v]) => v!.includes("dev-"));
  if (devSecrets.length) {
    throw new Error(`Set real values for ${devSecrets.map(([k]) => k).join(", ")} in production`);
  }
}

export const useClaude = () =>
  config.AGENT_MODEL_PROVIDER === "claude" ||
  (config.AGENT_MODEL_PROVIDER === "auto" && Boolean(config.ANTHROPIC_API_KEY));

/** Parses OPERATOR_TOKENS into token -> operator name. */
export function operatorTokens(): Map<string, string> {
  const map = new Map<string, string>();
  for (const pair of config.OPERATOR_TOKENS.split(",").map((s) => s.trim()).filter(Boolean)) {
    const idx = pair.indexOf(":");
    if (idx > 0) map.set(pair.slice(idx + 1), pair.slice(0, idx));
  }
  return map;
}
