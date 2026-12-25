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

  DATABASE_URL: z.string().default("postgres://recon:recon@localhost:5432/recon"),
  DB_POOL_MAX: z.coerce.number().int().min(1).default(10),
  // Read-only replica endpoint (Aurora reader endpoint). Dashboards, search and the copilot read
  // here so list/stat traffic scales horizontally across replicas. Empty = use DATABASE_URL.
  DATABASE_READ_URL: z.string().default(""),
  DB_READ_POOL_MAX: z.coerce.number().int().min(1).default(10),
  // Postgres TLS: "require" in production (RDS/Aurora enforce rds.force_ssl).
  DB_SSL: z.enum(["disable", "require"]).default("disable"),

  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  // Extra allowed CORS origins (comma-separated), on top of WEB_PUBLIC_URL.
  CORS_ORIGINS: z.string().default(""),
  // Worker: Prometheus endpoint for Temporal SDK metrics + process metrics.
  WORKER_METRICS_PORT: z.coerce.number().default(9464),
  WORKER_MAX_CONCURRENT_ACTIVITIES: z.coerce.number().int().min(1).default(8),

  API_PORT: z.coerce.number().default(8000),
  API_PUBLIC_URL: z.string().default("http://localhost:8000"),
  WEB_PUBLIC_URL: z.string().default("http://localhost:3000"),

  // --- Object storage: "s3" (AWS S3 or MinIO) or "local" (single machine only). ---
  STORAGE_DRIVER: z.enum(["s3", "local"]).default("local"),
  STORAGE_DIR: z.string().default("./storage"),
  S3_BUCKET: z.string().default("inbound-logistics-docs"),
  S3_ENDPOINT: z.string().default(""), // e.g. http://minio:9000. Empty = AWS S3.
  S3_FORCE_PATH_STYLE: bool("true"),
  AWS_REGION: z.string().default("us-east-1"),

  // --- Temporal ---
  TEMPORAL_ADDRESS: z.string().default("localhost:7233"),
  TEMPORAL_NAMESPACE: z.string().default("default"),
  // Temporal Cloud API key. When set, the connection uses TLS automatically.
  TEMPORAL_API_KEY: z.string().default(""),
  TEMPORAL_TASK_QUEUE: z.string().default("invoice-reconciliation"),
  // How long a PO workflow waits for a Bill of Lading after an invoice arrives.
  BOL_WAIT_TIMEOUT: z.string().default("72 hours"),
  // How often an unresolved exception re-notifies finance while it waits for a human.
  DECISION_REMINDER_INTERVAL: z.string().default("24 hours"),
  // A PO workflow with nothing pending closes after this long (a later document restarts it).
  PO_WORKFLOW_IDLE_CLOSE: z.string().default("1 hour"),

  // --- Vision-language extraction (Claude) ---
  ANTHROPIC_API_KEY: z.string().default(""),
  VLM_MODEL: z.string().default("claude-opus-5-5"),
  CLASSIFIER_MODEL: z.string().default("claude-haiku-5-5"),
  VLM_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("high"),
  // "auto": Claude when ANTHROPIC_API_KEY is set, otherwise the text-layer heuristic extractor.
  EXTRACTOR: z.enum(["auto", "vlm", "heuristic"]).default("auto"),

  // --- Optional OCR layout provider for scanned pages (bounding boxes). ---
  AZURE_DI_ENDPOINT: z.string().default(""),
  AZURE_DI_KEY: z.string().default(""),

  // --- Matching policy ---
  PRICE_TOLERANCE_PCT: z.coerce.number().min(0).max(1).default(0.02),
  AMOUNT_TOLERANCE: z.coerce.number().min(0).default(0.01),
  MIN_FIELD_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.85),
  REQUIRE_RECEIVER_SIGNATURE: bool("true"),

  // --- ERP (the mock ERP is served by this API under /erp/v1) ---
  ERP_BASE_URL: z.string().default("http://localhost:8000/erp/v1"),
  ERP_API_KEY: z.string().default("dev-erp-key"),

  // --- Inbound webhooks (SendGrid Inbound Parse, Postmark, S3 event notifications) ---
  WEBHOOK_TOKEN: z.string().default("dev-webhook-token"),
  INBOUND_ADDRESS: z.string().default("invoices@company.com"),

  // --- Exception notifications (each is optional) ---
  SLACK_WEBHOOK_URL: z.string().default(""),
  LINEAR_API_KEY: z.string().default(""),
  LINEAR_TEAM_ID: z.string().default(""),
  JIRA_BASE_URL: z.string().default(""),
  JIRA_EMAIL: z.string().default(""),
  JIRA_API_TOKEN: z.string().default(""),
  JIRA_PROJECT_KEY: z.string().default(""),

  // --- AP Copilot (Claude agent with read-only tools over this app's data) ---
  AGENT_ENABLED: bool("true"),
  AGENT_MODEL: z.string().default("claude-opus-5-5"),
  AGENT_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
  AGENT_MAX_ITERATIONS: z.coerce.number().int().min(1).max(30).default(12),
  // Per-client-IP requests per minute on each API pod (WAF enforces the global limit).
  AGENT_RATE_PER_MIN: z.coerce.number().int().min(1).default(20),

  MAX_UPLOAD_MB: z.coerce.number().default(40),
});

export const config = Env.parse(process.env);
export type Config = typeof config;

if (config.STORAGE_DRIVER === "s3" && !config.S3_BUCKET) {
  throw new Error("S3_BUCKET must be set when STORAGE_DRIVER=s3");
}
if (config.NODE_ENV === "production" && config.WEBHOOK_TOKEN.startsWith("dev-")) {
  throw new Error("WEBHOOK_TOKEN must be set to a random value in production");
}

export const agentEnabled = () => config.AGENT_ENABLED && Boolean(config.ANTHROPIC_API_KEY);
export const vlmEnabled = () => Boolean(config.ANTHROPIC_API_KEY) && config.EXTRACTOR !== "heuristic";
export const azureLayoutEnabled = () => Boolean(config.AZURE_DI_ENDPOINT && config.AZURE_DI_KEY);
