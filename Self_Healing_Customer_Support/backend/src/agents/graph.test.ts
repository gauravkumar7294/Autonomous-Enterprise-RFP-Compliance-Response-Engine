import { afterEach, describe, expect, it } from "vitest";
import { MemoryKnowledgeBase } from "../knowledge/knowledgeBase.js";
import { buildScenario } from "../mock/scenarios.js";
import { inProcessSaas, type InProcessSaas } from "../testing/inProcessSaas.js";
import { runDiagnosticGraph, type GraphInput } from "./graph.js";
import type { AgentModel, ModelRequest, ModelTurn } from "./model.js";

/** A scripted model: each call returns the next turn (as a function of the request). */
class ScriptedModel implements AgentModel {
  readonly name = "scripted";
  calls: ModelRequest[] = [];
  constructor(private script: ((req: ModelRequest, i: number) => Partial<ModelTurn> & { toolCalls?: ModelTurn["toolCalls"] })[]) {}
  async respond(req: ModelRequest): Promise<ModelTurn> {
    const i = this.calls.length;
    this.calls.push(structuredClone(req));
    const step = this.script[Math.min(i, this.script.length - 1)]!(req, i);
    const toolCalls = step.toolCalls ?? [];
    return {
      assistantContent: toolCalls.map((c) => ({ type: "tool_use" as const, id: c.id, name: c.name, input: c.input })),
      text: step.text ?? "",
      toolCalls,
      stopReason: step.stopReason ?? (toolCalls.length ? "tool_use" : "end_turn"),
      model: "scripted",
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 },
    };
  }
}

const validSubmit = {
  root_cause_summary: "x", category: "how_to", confidence: 0.5, evidence: [], action_type: "no_action",
  charge_id: null, amount_cents: null, refund_reason: null, incident_id: null, plan: null, api_key_id: null, tags: null,
  issue_ref: null, escalation_team: null, escalation_reason: null, customer_reply_draft: "Hello", internal_note: "",
};

let saas: InProcessSaas | undefined;
afterEach(async () => saas?.close());

async function setup() {
  const now = new Date("2026-12-21T12:00:00Z");
  const s = buildScenario("billing_sync", 0, now);
  saas = await inProcessSaas(s.seed, () => now);
  const c = s.seed.customers[0]!;
  const input: GraphInput = {
    ticket: { externalId: "1", subject: s.ticket.subject, body: s.ticket.body, requesterEmail: c.email },
    scope: { customerId: c.id, email: c.email, stripeCustomerId: c.stripeCustomerId, crmAccountId: c.crmAccountId },
    customer: { name: c.name, company: c.company },
    injectionSignals: [],
    redactions: {},
  };
  return { input, deps: { providers: saas.providers, kb: new MemoryKnowledgeBase(), now: () => now } };
}

describe("diagnostic graph", () => {
  it("refuses write tools the model hallucinates, and never offers them", async () => {
    const { input, deps } = await setup();
    const model = new ScriptedModel([
      () => ({ toolCalls: [{ id: "t1", name: "issue_refund", input: { amount: 500000 } }] }),
      () => ({ toolCalls: [{ id: "t2", name: "submit_action_proposal", input: validSubmit }] }),
    ]);
    const { report } = await runDiagnosticGraph(input, { ...deps, model, maxSteps: 6 });
    expect(report.refusedToolCalls).toEqual([{ name: "issue_refund", input: { amount: 500000 } }]);
    expect(saas!.store.writes).toHaveLength(0);
    const offered = model.calls[0]!.tools.map((t) => t.name);
    expect(offered).not.toContain("issue_refund");
    expect(offered.every((n) => ["get_billing_state", "get_crm_account", "query_app_logs", "search_known_bugs", "fetch_sop_policy", "submit_action_proposal"].includes(n))).toBe(true);
  });

  it("trips the circuit breaker after maxSteps and offers only the submit tool", async () => {
    const { input, deps } = await setup();
    const model = new ScriptedModel([
      (req) =>
        req.tools.length === 1
          ? { toolCalls: [{ id: "s", name: "submit_action_proposal", input: validSubmit }] }
          : { toolCalls: [{ id: `t${Math.random()}`, name: "get_billing_state", input: { charges_limit: null } }] },
    ]);
    const { report } = await runDiagnosticGraph(input, { ...deps, model, maxSteps: 3 });
    expect(report.flags.circuitBreakerTripped).toBe(true);
    expect(report.steps).toBe(4);
    expect(report.proposal.action.type).toBe("no_action");
    expect(model.calls.at(-1)!.tools.map((t) => t.name)).toEqual(["submit_action_proposal"]);
  });

  it("gives one correction for an invalid proposal, then falls back to escalation", async () => {
    const { input, deps } = await setup();
    const bad = { ...validSubmit, action_type: "issue_prorated_refund" }; // missing charge/amount
    const model = new ScriptedModel([() => ({ toolCalls: [{ id: `b${Math.random()}`, name: "submit_action_proposal", input: bad }] })]);
    const { report } = await runDiagnosticGraph(input, { ...deps, model, maxSteps: 6 });
    expect(model.calls).toHaveLength(2);
    expect(report.flags.fallbackProposal).toBe(true);
    expect(report.proposal.action).toMatchObject({ type: "escalate_to_human", team: "tier3" });
  });

  it("treats a refusal as a fallback escalation", async () => {
    const { input, deps } = await setup();
    const model = new ScriptedModel([() => ({ stopReason: "refusal" })]);
    const { report } = await runDiagnosticGraph(input, { ...deps, model, maxSteps: 6 });
    expect(report.proposal.action.type).toBe("escalate_to_human");
    expect(report.flags.fallbackProposal).toBe(true);
  });

  it("returns every parallel tool result in one user message", async () => {
    const { input, deps } = await setup();
    const model = new ScriptedModel([
      () => ({ toolCalls: [
        { id: "a", name: "get_billing_state", input: { charges_limit: null } },
        { id: "b", name: "get_crm_account", input: {} },
      ] }),
      () => ({ toolCalls: [{ id: "s", name: "submit_action_proposal", input: validSubmit }] }),
    ]);
    const { report, transcript } = await runDiagnosticGraph(input, { ...deps, model, maxSteps: 6 });
    expect(report.trace.map((t) => t.tool).sort()).toEqual(["get_billing_state", "get_crm_account"]);
    const resultsMsg = transcript[2]!;
    expect(resultsMsg.role).toBe("user");
    expect((resultsMsg.content as unknown[]).length).toBe(2);
  });
});
