import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The copilot is configured (a key is present) but the model loop itself is stubbed out.
vi.hoisted(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.AGENT_RATE_PER_MIN = "3";
});

const runCopilot = vi.fn();
vi.mock("../../agent/copilot.js", () => ({ runCopilot: (...args: unknown[]) => runCopilot(...args) }));

const { agentRoutes } = await import("./agent.js");

async function app() {
  const a = Fastify();
  await a.register(agentRoutes, { prefix: "/api/v1" });
  return a;
}

const body = (content = "What needs review?") => ({ messages: [{ role: "user", content }] });

function events(raw: string) {
  return raw
    .split("\n\n")
    .filter((f) => f.startsWith("event: "))
    .map((f) => {
      const [ev, data] = f.split("\n");
      return { type: ev!.slice(7), data: JSON.parse(data!.slice(6)) };
    });
}

describe("POST /api/v1/agent/chat", () => {
  // Block body: a function returned from beforeEach is run by Vitest as a teardown, and mockReset()
  // returns the mock itself.
  beforeEach(() => {
    runCopilot.mockReset();
  });

  it("reports the copilot as enabled", async () => {
    const res = await (await app()).inject({ method: "GET", url: "/api/v1/agent/status" });
    expect(res.json()).toMatchObject({ enabled: true });
  });

  it("rejects a conversation that does not end with the user", async () => {
    const res = await (await app()).inject({
      method: "POST",
      url: "/api/v1/agent/chat",
      payload: { messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }] },
      remoteAddress: "10.0.0.1",
    });
    expect(res.statusCode).toBe(400);
    expect(runCopilot).not.toHaveBeenCalled();
  });

  it("streams text, tool, proposal and done events as SSE and passes the run context", async () => {
    runCopilot.mockImplementation(async (_h, _ctx, emit) => {
      emit({ type: "tool", name: "get_reconciliation", status: "running" });
      emit({ type: "tool", name: "get_reconciliation", status: "done", detail: "1.2 KB" });
      emit({ type: "text", delta: "Short-pay " });
      emit({ type: "text", delta: "$480.00." });
      emit({
        type: "proposal",
        proposal: { runId: "r", poNumber: "PO-1", invoiceNumber: "INV-1", decision: "APPROVE_SHORT_PAY", rationale: "2 units short", recommendedPayable: "100.00", currency: "USD" },
      });
      emit({ type: "done", stopReason: "end_turn", model: "claude-opus-5-5" });
      return "ok";
    });
    const runId = "7f1c1f1e-8d4a-4a3c-9a39-2b1f0c7d9e11";
    const res = await (await app()).inject({
      method: "POST",
      url: "/api/v1/agent/chat",
      payload: { ...body(), context: { runId } },
      remoteAddress: "10.0.0.2",
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    const evs = events(res.body);
    expect(evs.map((e) => e.type)).toEqual(["tool", "tool", "text", "text", "proposal", "done"]);
    expect(evs.filter((e) => e.type === "text").map((e) => e.data.delta).join("")).toBe("Short-pay $480.00.");
    expect(runCopilot.mock.calls[0]![1]).toEqual({ runId });
  });

  it("turns a failure into an error event instead of a broken stream", async () => {
    runCopilot.mockRejectedValue(new Error("boom"));
    const res = await (await app()).inject({ method: "POST", url: "/api/v1/agent/chat", payload: body(), remoteAddress: "10.0.0.3" });
    const evs = events(res.body);
    expect(evs).toHaveLength(1);
    expect(evs[0]!.type).toBe("error");
    expect(evs[0]!.data.message).not.toContain("boom"); // internal errors are not leaked
  });

  it("rate-limits one client per minute", async () => {
    runCopilot.mockResolvedValue("ok");
    const a = await app();
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      codes.push((await a.inject({ method: "POST", url: "/api/v1/agent/chat", payload: body(), remoteAddress: "10.0.0.4" })).statusCode);
    }
    expect(codes).toEqual([200, 200, 200, 429]);
  });
});
