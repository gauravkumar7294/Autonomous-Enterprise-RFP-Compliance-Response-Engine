import { afterEach, describe, expect, it } from "vitest";
import { HeuristicModel } from "../heuristicModel.js";
import { MemoryKnowledgeBase } from "../../knowledge/knowledgeBase.js";
import { buildScenario, CATEGORIES } from "../../mock/scenarios.js";
import { diagnoseTicket } from "../../services/pipeline.js";
import { clusterTickets, type RadarTicket } from "../../services/incidentRadar.js";
import { inProcessSaas, type InProcessSaas } from "../../testing/inProcessSaas.js";
import { replyQa, sentimentOf } from "./heuristics.js";
import { buildFleetContext, HEURISTIC_FLEET_MODEL, runFleet, SPECIALIST_IDS, SPECIALISTS, type FleetContext } from "./index.js";

const NOW = new Date("2026-12-21T12:00:00Z");
const policy = { writeActionsEnabled: true, autoExecuteLowRisk: true, refundMaxCents: 10_000, outageMinDowntimeMinutes: 120, maxPasswordResetsPerHour: 3 };

let saas: InProcessSaas | undefined;
afterEach(async () => saas?.close());

async function fleetFor(category: (typeof CATEGORIES)[number], priorTickets30d = 0) {
  const s = buildScenario(category, 0, NOW);
  saas = await inProcessSaas(s.seed, () => NOW);
  const t = saas.store.createTicket(s.ticket);
  const r = await diagnoseTicket(
    { externalTicketId: String(t.id), ...s.ticket },
    { providers: saas.providers, kb: new MemoryKnowledgeBase(), model: new HeuristicModel(), now: () => NOW, policy },
  );
  const ctx = buildFleetContext({ subject: r.redactedSubject, body: r.redactedBody, customer: r.customer, report: r.report, verdict: r.verdict, priorTickets30d });
  const results = await runFleet(ctx, { enabled: new Set(SPECIALIST_IDS) });
  const by = Object.fromEntries(results.map((x) => [x.agent, x.output])) as Record<string, Record<string, unknown>>;
  return { ctx, results, by, writes: saas.store.writes.length };
}

describe("specialist fleet (offline)", () => {
  it.each(CATEGORIES)("%s: every specialist returns schema-valid output and nothing is written", async (category) => {
    const { results, writes } = await fleetFor(category);
    expect(results.map((r) => r.agent).sort()).toEqual([...SPECIALIST_IDS].sort());
    for (const r of results) {
      expect(r.model).toBe(HEURISTIC_FLEET_MODEL);
      expect(SPECIALISTS[r.agent].safeParse(r.output).success).toBe(true);
    }
    expect(writes).toBe(0);
  });

  it("triage: leaked API key is P1, how-to is P4", async () => {
    expect((await fleetFor("api_key_leak")).by.triage!.priority).toBe("P1");
    expect((await fleetFor("how_to")).by.triage!.priority).toBe("P4");
  });

  it("churn risk rises with repeat contacts", async () => {
    const calm = (await fleetFor("billing_sync", 0)).by.churn_risk!.score as number;
    const repeat = (await fleetFor("billing_sync", 3)).by.churn_risk!.score as number;
    expect(repeat).toBeGreaterThan(calm);
  });

  it("only runs enabled specialists", async () => {
    const { ctx } = await fleetFor("how_to");
    const results = await runFleet(ctx, { enabled: new Set(["triage", "diagnostic"]) });
    expect(results.map((r) => r.agent)).toEqual(["triage"]);
  });

  it("reply QA blocks a reply that quotes the wrong refund amount or claims a blocked action", async () => {
    const { ctx } = await fleetFor("outage_refund");
    const bad: FleetContext = { ...ctx, proposal: { ...ctx.proposal, customer_reply_draft: "Hi, we have refunded $99.00 to your card. Thanks!" } };
    const qa = replyQa(bad);
    expect(qa.verdict).toBe("block");
    expect(qa.issues.some((i) => i.message.includes("$99.00"))).toBe(true);
    const blocked: FleetContext = { ...bad, verdict: { ...bad.verdict, decision: "BLOCKED" } };
    expect(replyQa(blocked).issues.some((i) => i.message.includes("guard blocked"))).toBe(true);
  });

  it("sentiment lexicon", () => {
    expect(sentimentOf("This is UNACCEPTABLE, fix it NOW!!!")).toBe("angry");
    expect(sentimentOf("I'm still locked out after two days")).toBe("frustrated");
    expect(sentimentOf("Thanks, love the product")).toBe("positive");
  });
});

describe("incident radar", () => {
  const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
  const outage = (id: string, email: string, min: number): RadarTicket => ({
    ticket_id: id,
    subject: "API down",
    requester_email: email,
    status: "AWAITING_APPROVAL",
    category: "outage_credit",
    created_at: at(min),
    diagnostic_trace: [{ tool: "query_app_logs", output: { incidents_affecting_customer: [{ id: "INC-1", title: "API gateway outage" }] } }],
  });

  it("clusters tickets sharing an incident and flags a spike", () => {
    const clusters = clusterTickets([outage("a", "x@a.com", 0), outage("b", "y@b.com", 10), outage("c", "z@c.com", 30)]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]).toMatchObject({ kind: "incident", ref: "INC-1", spike: true, severity: "critical", customers: 3 });
  });

  it("ignores singletons and how-to questions", () => {
    const howTo = (id: string): RadarTicket => ({ ...outage(id, `${id}@q.com`, 0), category: "how_to", diagnostic_trace: [] });
    expect(clusterTickets([outage("a", "x@a.com", 0), howTo("h1"), howTo("h2")])).toHaveLength(0);
  });
});
