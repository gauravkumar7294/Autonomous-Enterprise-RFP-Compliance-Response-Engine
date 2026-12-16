import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { config } from "../config.js";
import type { LlmProvider, StructuredRequest, StructuredResult } from "./provider.js";

/**
 * Anthropic Claude via the Messages API with structured outputs
 * (output_config.format). Uses the beta endpoint so the server-side refusal
 * fallback can be enabled on models that support it: if the primary model
 * declines on a safety category, the API re-runs the request on a fallback
 * model inside the same call.
 */

// Models that accept the server-side `fallbacks` parameter.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-fable-5-2"]);

export class AnthropicProvider implements LlmProvider {
  readonly name = "anthropic" as const;
  // apiKey undefined -> SDK resolves credentials from the environment.
  private client = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY || undefined });

  async structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    const model = req.tier === "fast" ? config.ANTHROPIC_FAST_MODEL : config.ANTHROPIC_CHAT_MODEL;
    const withFallback = FALLBACK_MODELS.has(model);

    const res = await this.client.beta.messages.parse({
      model,
      max_tokens: req.maxTokens ?? 16000,
      // Stable system prompt first so repeated calls (one per questionnaire row) hit the prompt cache.
      system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: req.user }],
      output_config: {
        format: betaZodOutputFormat(req.schema),
        // Cheap tier runs at low effort; the chat tier uses the configured effort.
        effort: req.tier === "fast" ? "low" : config.ANTHROPIC_EFFORT,
      },
      ...(withFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });

    const usage = { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens };
    if (res.stop_reason === "refusal") return { data: null, model: res.model, usage, failure: "refusal" };
    if (res.stop_reason === "max_tokens") return { data: null, model: res.model, usage, failure: "truncated" };
    const data = (res.parsed_output ?? null) as z.infer<S> | null;
    return { data, model: res.model, usage, ...(data === null ? { failure: "unparsed" as const } : {}) };
  }
}
