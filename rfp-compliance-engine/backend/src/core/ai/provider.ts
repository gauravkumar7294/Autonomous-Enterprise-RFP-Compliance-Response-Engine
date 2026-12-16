import type { z } from "zod";
import { config } from "../config.js";
import { query } from "../database.js";

/**
 * Provider-neutral LLM interface. Every chat / structured-output call in the
 * app goes through `llm()`, so a deployment can run on OpenAI or Anthropic
 * Claude by changing LLM_PROVIDER. (Embeddings stay on OpenAI: see core/llm.ts.)
 */

/** "chat" = the main reasoning model (drafting, verifying, copilot); "fast" = cheap bulk model (triage, tagging). */
export type ModelTier = "chat" | "fast";

/** Which product feature made the call. Recorded with token usage for metering and cost reports. */
export type AiFeature =
  | "draft"
  | "verify"
  | "triage"
  | "copilot"
  | "rewrite"
  | "insights"
  | "autotag"
  | "gonogo";

export interface StructuredRequest<S extends z.ZodType> {
  tier: ModelTier;
  feature: AiFeature;
  system: string;
  user: string;
  schema: S;
  /** Name for the output format (OpenAI requires one). */
  schemaName: string;
  maxTokens?: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface StructuredResult<T> {
  /** null when the model refused or the output could not be parsed. */
  data: T | null;
  model: string;
  usage: TokenUsage;
  /** Why data is null, when it is. */
  failure?: "refusal" | "truncated" | "unparsed";
}

export interface LlmProvider {
  readonly name: "openai" | "anthropic";
  structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>>;
}

let provider: LlmProvider | null = null;

export async function getProvider(): Promise<LlmProvider> {
  if (provider) return provider;
  provider =
    config.LLM_PROVIDER === "anthropic"
      ? new (await import("./anthropicProvider.js")).AnthropicProvider()
      : new (await import("./openaiProvider.js")).OpenAIProvider();
  return provider;
}

/** Test hook: swap in a fake provider. */
export function setProvider(p: LlmProvider | null) {
  provider = p;
}

/**
 * Structured call with usage metering. Usage rows feed the admin usage report
 * (and are the basis for per-customer billing later). Metering failures never
 * break the AI call itself.
 */
export async function structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
  const p = await getProvider();
  const res = await p.structured(req);
  query(
    "INSERT INTO ai_usage (provider, model, feature, input_tokens, output_tokens, ok) VALUES ($1,$2,$3,$4,$5,$6)",
    [p.name, res.model, req.feature, res.usage.inputTokens, res.usage.outputTokens, res.data !== null],
  ).catch((err: unknown) => console.warn("ai_usage insert failed:", err instanceof Error ? err.message : err));
  return res;
}
