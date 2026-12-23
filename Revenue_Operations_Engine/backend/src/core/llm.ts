/**
 * One structured-output call to Claude: the reply is parsed and validated against a zod schema by
 * the SDK, so an agent never sees malformed JSON. Prospect text is always passed as data inside
 * tags, never as instructions. Callers own the fallback (heuristic, or human review).
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { config } from "./config.js";

export interface StructuredLlm {
  readonly model: string;
  generate<S extends z.ZodType>(req: { schema: S; system: string; user: string; maxTokens?: number }): Promise<z.infer<S>>;
}

export class ClaudeLlm implements StructuredLlm {
  readonly model: string;
  private client: Anthropic;

  constructor(opts: { apiKey?: string; model?: string } = {}) {
    this.client = new Anthropic({ apiKey: opts.apiKey ?? (config.ANTHROPIC_API_KEY || undefined), maxRetries: 3, timeout: 60_000 });
    this.model = opts.model ?? config.LLM_MODEL;
  }

  async generate<S extends z.ZodType>(req: { schema: S; system: string; user: string; maxTokens?: number }): Promise<z.infer<S>> {
    const message = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: req.maxTokens ?? 4000,
      thinking: { type: "adaptive" },
      output_config: { effort: config.LLM_EFFORT, format: betaZodOutputFormat(req.schema as any) },
      // Caches the static system prompt across leads.
      cache_control: { type: "ephemeral" },
      system: req.system,
      messages: [{ role: "user", content: req.user }],
    });
    if (message.stop_reason === "refusal") throw new Error("model declined");
    if (message.stop_reason === "max_tokens") throw new Error("output truncated");
    if (!message.parsed_output) throw new Error("no structured output");
    return message.parsed_output as z.infer<S>;
  }
}

/** Escapes text so prospect-controlled content cannot close the tag it is wrapped in. */
export const untrusted = (tag: string, text: string) => `<${tag}>\n${text.replaceAll(`</${tag}>`, `<\\/${tag}>`)}\n</${tag}>`;
