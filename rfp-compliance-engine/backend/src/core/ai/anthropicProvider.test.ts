import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

/** Checks request shape and stop-reason handling against a mocked Anthropic SDK. */

const state = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], next: {} as Record<string, unknown> }));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = {
      messages: {
        parse: vi.fn(async (params: Record<string, unknown>) => {
          state.calls.push(params);
          return state.next;
        }),
      },
    };
  },
}));

const { AnthropicProvider } = await import("./anthropicProvider.js");
const Schema = z.object({ answer: z.string() });
const req = { tier: "chat" as const, feature: "copilot" as const, system: "sys", user: "hi", schema: Schema, schemaName: "s" };

beforeEach(() => {
  state.calls = [];
});

describe("AnthropicProvider", () => {
  it("sends a cached system prompt, structured format, effort and server-side fallback", async () => {
    state.next = { model: "claude-opus-5-5", stop_reason: "end_turn", parsed_output: { answer: "ok" }, usage: { input_tokens: 10, output_tokens: 5 } };
    const res = await new AnthropicProvider().structured(req);
    expect(res).toMatchObject({ data: { answer: "ok" }, usage: { inputTokens: 10, outputTokens: 5 } });
    const p = state.calls[0]!;
    expect(p.model).toBe("claude-opus-5-5");
    expect(p.fallbacks).toBe("default");
    expect(p.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect((p.system as { cache_control: unknown }[])[0]!.cache_control).toEqual({ type: "ephemeral" });
    expect((p.output_config as { effort: string }).effort).toBe("medium");
  });

  it("uses the fast model at low effort without fallbacks", async () => {
    state.next = { model: "claude-haiku-5-5", stop_reason: "end_turn", parsed_output: { answer: "x" }, usage: { input_tokens: 1, output_tokens: 1 } };
    await new AnthropicProvider().structured({ ...req, tier: "fast" });
    const p = state.calls[0]!;
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p.fallbacks).toBeUndefined();
    expect((p.output_config as { effort: string }).effort).toBe("low");
  });

  it("reports refusals and truncation as null data", async () => {
    state.next = { model: "claude-opus-5-5", stop_reason: "refusal", parsed_output: null, usage: { input_tokens: 1, output_tokens: 0 } };
    expect(await new AnthropicProvider().structured(req)).toMatchObject({ data: null, failure: "refusal" });
    state.next = { model: "claude-opus-5-5", stop_reason: "max_tokens", parsed_output: null, usage: { input_tokens: 1, output_tokens: 9 } };
    expect(await new AnthropicProvider().structured(req)).toMatchObject({ data: null, failure: "truncated" });
  });
});
