import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

// Workspace scripts run with cwd=backend/, so load the repo-root .env explicitly.
dotenv.config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });

/** Typed, validated environment — the TS equivalent of Pydantic BaseSettings. */
const Env = z.object({
  DATABASE_URL: z.string().default("postgres://rfp:rfp@localhost:5432/rfp"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  API_PORT: z.coerce.number().default(8000),
  API_PUBLIC_URL: z.string().default("http://localhost:8000"),
  WEB_PUBLIC_URL: z.string().default("http://localhost:3000"),
  STORAGE_DIR: z.string().default("./storage"),

  NODE_ENV: z.string().default("development"),

  // --- Auth ---
  // Sign-in. "false" (current default): no login; every request acts as a built-in admin.
  // Set "true" to require email/password sign-in with roles.
  AUTH_ENABLED: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),

  // HS256 signing secret for session tokens. MUST be set (32+ random chars) in production.
  JWT_SECRET: z.string().default("dev-only-insecure-secret-change-me"),
  SESSION_TTL_HOURS: z.coerce.number().default(12),

  // --- LLM provider: "openai" or "anthropic" (chat/structured calls). Embeddings always use OpenAI. ---
  // Password-reset one-time codes. "console" logs the code (development only); "twilio" sends it.
  OTP_PROVIDER: z.enum(["console", "twilio"]).default("console"),
  OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
  TWILIO_ACCOUNT_SID: z.string().default(""),
  TWILIO_AUTH_TOKEN: z.string().default(""),
  TWILIO_VERIFY_SERVICE_SID: z.string().default(""),
  TWILIO_CHANNEL: z.enum(["sms", "whatsapp", "email"]).default("sms"),

  LLM_PROVIDER: z.enum(["openai", "anthropic"]).default("openai"),
  ANTHROPIC_API_KEY: z.string().default(""),
  ANTHROPIC_CHAT_MODEL: z.string().default("claude-opus-5-5"),
  ANTHROPIC_FAST_MODEL: z.string().default("claude-haiku-5-5"),
  ANTHROPIC_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),

  OPENAI_API_KEY: z.string().default(""),
  OPENAI_CHAT_MODEL: z.string().default("gpt-6.2-astra"),
  OPENAI_TRIAGE_MODEL: z.string().default("gpt-6.2-astra-mini"),
  OPENAI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  EMBEDDING_DIMENSIONS: z.coerce.number().default(1536),

  LLAMA_CLOUD_API_KEY: z.string().default(""),
  COHERE_API_KEY: z.string().default(""),
  COHERE_RERANK_MODEL: z.string().default("rerank-v3.5"),

  CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.75),
  RETRIEVE_TOP_K: z.coerce.number().default(15),
  RERANK_TOP_N: z.coerce.number().default(4),
  MAX_DRAFT_ATTEMPTS: z.coerce.number().default(2),

  SLACK_BOT_TOKEN: z.string().default(""),
  SLACK_SIGNING_SECRET: z.string().default(""),
  SLACK_REVIEW_CHANNEL: z.string().default("#security-reviews"),
  SLACK_PORT: z.coerce.number().default(3001),
});

export const config = Env.parse(process.env);
export type Config = typeof config;

if (config.AUTH_ENABLED && config.NODE_ENV === "production" && (config.JWT_SECRET.startsWith("dev-only") || config.JWT_SECRET.length < 32)) {
  throw new Error("JWT_SECRET must be set to a random value of at least 32 characters in production");
}

/** True when the selected chat provider has credentials (otherwise heuristic fallbacks are used). */
export const aiEnabled = () =>
  config.LLM_PROVIDER === "anthropic" ? Boolean(config.ANTHROPIC_API_KEY) : Boolean(config.OPENAI_API_KEY);

export const slackEnabled = () => Boolean(config.SLACK_BOT_TOKEN && config.SLACK_SIGNING_SECRET);
