/**
 * The model behind the investigator node. `ClaudeModel` calls the Messages API (manual tool loop:
 * the graph owns control flow so it can enforce the step budget, trace every call and intercept the
 * proposal). `HeuristicModel` (heuristicModel.ts) is a deterministic offline stand-in for demos,
 * tests and evals without an API key.
 */
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../core/config.js";
import type { ToolDefinition } from "../schemas/tools.js";

export type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
export type ContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;

export type ModelRequest = { system: string; messages: MessageParam[]; tools: ToolDefinition[] };
export type ModelToolCall = { id: string; name: string; input: unknown };
export type ModelTurn = {
  /** The full assistant content, appended back unchanged (keeps thinking blocks valid). */
  assistantContent: ContentBlockParam[];
  text: string;
  toolCalls: ModelToolCall[];
  stopReason: string;
  model: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
};

export interface AgentModel {
  readonly name: string;
  respond(req: ModelRequest, signal?: AbortSignal): Promise<ModelTurn>;
}

export class ClaudeModel implements AgentModel {
  readonly name: string;
  private client: Anthropic;

  constructor(opts: { apiKey?: string; model?: string; effort?: typeof config.AGENT_EFFORT } = {}) {
    this.client = new Anthropic({ apiKey: opts.apiKey ?? (config.ANTHROPIC_API_KEY || undefined) });
    this.name = opts.model ?? config.AGENT_MODEL;
    this.effort = opts.effort ?? config.AGENT_EFFORT;
  }
  private effort: typeof config.AGENT_EFFORT;

  async respond(req: ModelRequest, signal?: AbortSignal): Promise<ModelTurn> {
    const tools = req.tools.map((t) => ({ ...t, strict: true })) as unknown as Anthropic.Beta.Messages.BetaToolUnion[];
    const message = await this.client.beta.messages.create(
      {
        model: this.name,
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: { effort: this.effort },
        // A safety-classifier decline is re-run on a fallback model inside the same call.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        // Caches the frozen tools + system prompt across tickets.
        cache_control: { type: "ephemeral" },
        system: req.system,
        tools,
        messages: req.messages,
      },
      { signal },
    );

    const toolCalls: ModelToolCall[] = [];
    let text = "";
    for (const block of message.content) {
      if (block.type === "tool_use") toolCalls.push({ id: block.id, name: block.name, input: block.input });
      else if (block.type === "text") text += block.text;
    }
    // A response cut off at max_tokens can carry a truncated tool input: never run it.
    if (message.stop_reason === "max_tokens") toolCalls.length = 0;
    return {
      assistantContent: message.content as unknown as ContentBlockParam[],
      text,
      toolCalls: message.stop_reason === "refusal" ? [] : toolCalls,
      stopReason: message.stop_reason ?? "unknown",
      model: message.model,
      usage: {
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
        cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
      },
    };
  }
}
