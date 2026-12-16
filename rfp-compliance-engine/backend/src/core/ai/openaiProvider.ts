import { zodTextFormat } from "openai/helpers/zod";
import type { z } from "zod";
import { config } from "../config.js";
import { openai } from "../llm.js";
import type { LlmProvider, StructuredRequest, StructuredResult } from "./provider.js";

/** OpenAI Responses API with strict structured outputs (the original implementation). */
export class OpenAIProvider implements LlmProvider {
  readonly name = "openai" as const;

  async structured<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    const model = req.tier === "fast" ? config.OPENAI_TRIAGE_MODEL : config.OPENAI_CHAT_MODEL;
    const res = await openai().responses.parse({
      model,
      input: [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ],
      text: { format: zodTextFormat(req.schema, req.schemaName) },
      ...(req.maxTokens ? { max_output_tokens: req.maxTokens } : {}),
    });
    const data = (res.output_parsed ?? null) as z.infer<S> | null;
    return {
      data,
      model,
      usage: { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 },
      ...(data === null ? { failure: res.status === "incomplete" ? ("truncated" as const) : ("unparsed" as const) } : {}),
    };
  }
}
