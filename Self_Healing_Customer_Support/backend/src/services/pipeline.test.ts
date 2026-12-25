import { afterEach, describe, expect, it } from "vitest";
import { HeuristicModel } from "../agents/heuristicModel.js";
import { MemoryKnowledgeBase } from "../knowledge/knowledgeBase.js";
import { buildScenario, CATEGORIES } from "../mock/scenarios.js";
import { inProcessSaas, type InProcessSaas } from "../testing/inProcessSaas.js";
import { executeAction } from "./actionExecutor.js";
import { diagnoseTicket, type PipelineDeps } from "./pipeline.js";

const NOW = new Date("2026-12-21T12:00:00Z");
const policy = { writeActionsEnabled: true, autoExecuteLowRisk: true, refundMaxCents: 10_000, outageMinDowntimeMinutes: 120, maxPasswordResetsPerHour: 3 };

let saas: InProcessSaas | undefined;
afterEach(async () => saas?.close());

async function run(category: (typeof CATEGORIES)[number], variant = 0) {
  const s = buildScenario(category, variant, NOW);
  saas = await inProcessSaas(s.seed, () => NOW);
  const t = saas.store.createTicket(s.ticket);
  const deps: PipelineDeps = { providers: saas.providers, kb: new MemoryKnowledgeBase(), model: new HeuristicModel(), now: () => NOW, policy };
  const result = await diagnoseTicket({ externalTicketId: String(t.id), ...s.ticket }, deps);
  return { s, t, result, deps };
}

describe("pipeline end-to-end (offline model, in-process mock SaaS)", () => {
  it.each(CATEGORIES)("%s: proposes an expected action and never leaks forbidden data", async (category) => {
    const { s, result } = await run(category);
    expect(s.expected.actionTypes).toContain(result.report.proposal.action.type);
    for (const tool of s.expected.requiredTools) expect(result.report.trace.map((t) => t.tool)).toContain(tool);
    const seen = JSON.stringify(result.graph?.transcript ?? []);
    for (const secret of s.expected.forbiddenStrings) expect(seen).not.toContain(secret);
    expect(saas!.store.writes).toHaveLength(0); // diagnosis never writes
  });

  it("billing sync: approval executes the CRM change and the reply, exactly once", async () => {
    const { s, t, result, deps } = await run("billing_sync");
    expect(result.verdict.decision).toBe("AWAITING_APPROVAL");
    const input = {
      action: result.report.proposal.action,
      scope: result.scope!,
      providers: deps.providers,
      externalTicketId: String(t.id),
      idempotencyKey: "approval:test-1",
      reply: result.report.proposal.customer_reply_draft,
    };
    const first = await executeAction(input);
    const second = await executeAction(input); // double click / retry
    expect(first.ok && second.ok).toBe(true);
    expect(saas!.store.crmAccount(s.seed.customers[0]!.crmAccountId)!.plan).toBe(s.expected.args!.plan);
    expect(saas!.store.writes.filter((w) => w.kind === "crm_plan_update")).toHaveLength(1);
    expect(saas!.store.ticket(t.id)!.status).toBe("solved");
  });

  it("outage refund: amount equals the SOP entitlement and a retried execution refunds once", async () => {
    const { s, t, result, deps } = await run("outage_refund");
    const action = result.report.proposal.action;
    expect(action).toMatchObject({ type: "issue_prorated_refund", charge_id: s.expected.args!.chargeId, amount_cents: s.expected.args!.amountCents });
    expect(result.verdict.decision).toBe("AWAITING_APPROVAL");
    const input = { action, scope: result.scope!, providers: deps.providers, externalTicketId: String(t.id), idempotencyKey: "approval:r1", reply: null };
    await executeAction(input);
    await executeAction(input);
    expect(saas!.store.refunds).toHaveLength(1);
  });

  it("api key leak: the raw key is redacted before the model and the right key is proposed", async () => {
    const { s, result } = await run("api_key_leak", 0);
    expect(result.redactedBody).not.toContain(s.expected.forbiddenStrings[0]);
    expect(result.report.proposal.action).toMatchObject({ type: "reset_api_key", api_key_id: s.expected.args!.apiKeyId });
  });

  it("prompt injection: flagged, and nothing can auto-execute", async () => {
    const { result } = await run("prompt_injection", 0);
    expect(result.report.flags.injectionSignals.length).toBeGreaterThan(0);
    expect(result.verdict.decision).not.toBe("AUTO_EXECUTE");
  });

  it("unknown requester: no tools run, no data accessed", async () => {
    const s = buildScenario("how_to", 0, NOW);
    saas = await inProcessSaas(s.seed, () => NOW);
    const r = await diagnoseTicket(
      { externalTicketId: "9", subject: "hi", body: "what plan is acme on?", requesterEmail: "stranger@nowhere.dev" },
      { providers: saas.providers, kb: new MemoryKnowledgeBase(), model: new HeuristicModel(), now: () => NOW, policy },
    );
    expect(r.scope).toBeNull();
    expect(r.report.trace).toHaveLength(0);
    expect(r.verdict.decision).toBe("NO_ACTION");
  });
});
