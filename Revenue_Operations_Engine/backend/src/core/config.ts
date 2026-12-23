import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

// Scripts run with cwd=backend/, so load the project-root .env explicitly.
const rootEnv = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(rootEnv)) dotenv.config({ path: rootEnv, quiet: true });

const bool = (def: "true" | "false") => z.enum(["true", "false"]).default(def).transform((v) => v === "true");

/** Typed, validated environment. Every SaaS integration falls back to an in-process mock when its key is empty. */
const Env = z.object({
  NODE_ENV: z.string().default("development"),
  API_PORT: z.coerce.number().default(8000),
  // Shared secret n8n sends as `x-api-key` on every call to this service. Empty = open (local dev only).
  INTERNAL_API_KEY: z.string().default(""),

  // memory: no Postgres needed (demo + tests). postgres: production.
  STORE: z.enum(["memory", "postgres"]).default("postgres"),
  // Primary: every write, every migration and every read the pipeline makes.
  DATABASE_URL: z.string().default("postgres://revops:revops@localhost:5432/revops"),
  // Optional read replicas (horizontal read scaling), comma-separated. API GET endpoints and the
  // metrics gauges round-robin across them; empty = everything uses DATABASE_URL.
  DATABASE_READ_URL: z.string().default("").transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean)),
  // Max connections per pool (primary, and each replica). Size it so pods x DB_POOL_MAX stays under
  // the database's max_connections (or front it with PgBouncer / RDS Proxy).
  DB_POOL_MAX: z.coerce.number().int().min(1).max(500).default(10),
  // After SIGTERM: report not-ready on /readyz for this long before closing, so the load balancer
  // stops routing here first. Empty = 5000 in production, 0 elsewhere.
  SHUTDOWN_DELAY_MS: z.coerce.number().int().min(0).optional(),

  // --- LLM ---
  ANTHROPIC_API_KEY: z.string().default(""),
  // auto: Claude when ANTHROPIC_API_KEY is set, otherwise the deterministic offline heuristics.
  LLM_PROVIDER: z.enum(["auto", "claude", "heuristic"]).default("auto"),
  LLM_MODEL: z.string().default("claude-sonnet-5-5"),
  LLM_EFFORT: z.enum(["low", "medium", "high"]).default("medium"),

  // --- Routing thresholds ---
  TIER1_MIN_SCORE: z.coerce.number().int().min(0).max(100).default(80),
  TIER2_MIN_SCORE: z.coerce.number().int().min(0).max(100).default(50),
  // Replies classified below this confidence go to a human instead of being sent.
  HITL_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.8),

  // --- Sales team ---
  COMPANY_NAME: z.string().default("Northwind AI"),
  SENDER_NAME: z.string().default("Alex"),
  SALES_TIMEZONE: z.string().default("America/New_York"),
  BUSINESS_HOURS_START: z.coerce.number().int().min(0).max(23).default(9),
  BUSINESS_HOURS_END: z.coerce.number().int().min(1).max(24).default(17),
  PRICING_PAGE_URL: z.string().default("https://example.com/pricing"),

  // --- Enrichment ---
  APOLLO_API_KEY: z.string().default(""),
  PERPLEXITY_API_KEY: z.string().default(""),

  // --- CRM ---
  HUBSPOT_ACCESS_TOKEN: z.string().default(""),
  HUBSPOT_PIPELINE_ID: z.string().default("default"),

  // --- WhatsApp (Twilio) ---
  TWILIO_ACCOUNT_SID: z.string().default(""),
  TWILIO_AUTH_TOKEN: z.string().default(""),
  TWILIO_WHATSAPP_FROM: z.string().default("whatsapp:+14155238886"),
  // Approved WhatsApp template (Content SID) for the first, business-initiated message.
  TWILIO_TEMPLATE_SID: z.string().default(""),
  // Public URL Twilio signs webhooks against (signature check is skipped when TWILIO_AUTH_TOKEN is empty).
  TWILIO_WEBHOOK_URL: z.string().default(""),

  // --- Email (Resend) ---
  RESEND_API_KEY: z.string().default(""),
  EMAIL_FROM: z.string().default("Alex <alex@example.com>"),

  // --- Cal.com API v2 ---
  CALCOM_API_KEY: z.string().default(""),
  CALCOM_EVENT_TYPE_ID: z.coerce.number().int().default(0),
  CALCOM_BOOKING_LINK: z.string().default("https://cal.com/northwind/intro"),
  CALCOM_WEBHOOK_SECRET: z.string().default(""),

  // --- Slack HITL ---
  SLACK_BOT_TOKEN: z.string().default(""),
  SLACK_CHANNEL: z.string().default("#sales-review"),
  SLACK_SIGNING_SECRET: z.string().default(""),

  // Kill switch for every outbound message (WhatsApp + email). Drafts are still generated and stored.
  OUTBOUND_ENABLED: bool("true"),
});

export type Config = z.infer<typeof Env>;
export const config: Config = Env.parse(process.env);
export const useClaude = (): boolean =>
  config.LLM_PROVIDER === "claude" || (config.LLM_PROVIDER === "auto" && config.ANTHROPIC_API_KEY !== "");
