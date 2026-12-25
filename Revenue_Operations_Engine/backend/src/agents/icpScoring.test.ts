import { describe, expect, it } from "vitest";
import { makeEngine, PERSONAS } from "../testing/harness.js";
import { heuristicScore, scoreLead, tierFor } from "./icpScorer.js";
import type { StructuredLlm } from "../core/llm.js";
import type { EnrichmentProfile, Lead } from "../schemas/domain.js";

describe("ICP scoring across mock personas", () => {
  it("routes a funded SaaS VP of Sales to Tier 1, a RevOps manager to Tier 2, a government coordinator to Tier 3", async () => {
    const { engine } = makeEngine();
    const hot = await engine.ingestLead(PERSONAS.hot);
    const warm = await engine.ingestLead(PERSONAS.warm);
    const cold = await engine.ingestLead(PERSONAS.cold);
    expect([hot.tier, warm.tier, cold.tier]).toEqual(["TIER_1_HOT", "TIER_2_WARM", "TIER_3_NURTURE"]);
    expect(hot.score!).toBeGreaterThanOrEqual(80);
    expect(warm.score!).toBeGreaterThanOrEqual(50);
    expect(warm.score!).toBeLessThan(80);
    expect(cold.score!).toBeLessThan(50);
  });

  it("explains every score with reasons tied to data points", async () => {
    const { engine } = makeEngine();
    const r = await engine.ingestLead(PERSONAS.hot);
    expect(r.reasons?.some((x) => x.includes("240 employees"))).toBe(true);
    expect(r.reasons?.some((x) => x.includes("buying signal"))).toBe(true);
  });

  it("has lower confidence when enrichment found nothing", () => {
    const lead = { title: null } as unknown as Lead;
    const empty: EnrichmentProfile = { leadId: "x", industry: null, employeeCount: null, fundingStage: null, seniority: null, techStack: [], recentNewsSummary: "", painPoints: [], sources: [] };
    expect(heuristicScore(lead, empty).confidence).toBeLessThan(0.5);
  });

  it("derives the tier from the score with fixed thresholds", () => {
    expect([tierFor(100), tierFor(80), tierFor(79), tierFor(50), tierFor(49), tierFor(0)]).toEqual([
      "TIER_1_HOT", "TIER_1_HOT", "TIER_2_WARM", "TIER_2_WARM", "TIER_3_NURTURE", "TIER_3_NURTURE",
    ]);
  });

  it("clamps an out-of-range model score and never trusts a model-chosen tier", async () => {
    const llm: StructuredLlm = { model: "fake", generate: async () => ({ score: 140, pain_point_hypothesis: "x", reasons: [], confidence: 0.9, tier: "TIER_3_NURTURE" }) as any };
    const r = await scoreLead({ id: "1" } as Lead, {} as EnrichmentProfile, llm);
    expect(r.score).toBe(100);
    expect(r.tier).toBe("TIER_1_HOT");
    expect(r.scoredBy).toBe("fake");
  });

  it("falls back to the heuristic rubric when the model errors", async () => {
    const llm: StructuredLlm = { model: "fake", generate: async () => { throw new Error("529 overloaded"); } };
    const { engine } = makeEngine({ llm });
    const r = await engine.ingestLead(PERSONAS.hot);
    expect(r.tier).toBe("TIER_1_HOT");
  });
});

describe("channel routing", () => {
  it("Tier 1 with a phone gets an instant WhatsApp hook and a high-priority HubSpot deal", async () => {
    const { engine, outbox, store } = makeEngine();
    const r = await engine.ingestLead(PERSONAS.hot);
    expect(r.nextAction).toBe("WHATSAPP_SENT");
    const [wa] = outbox.of("whatsapp", "template");
    expect(wa!.payload.to).toBe("whatsapp:+447700900123");
    expect(String(wa!.payload.body)).toMatch(/Series B/);
    expect(String(wa!.payload.body).split(/(?<=[.?])\s+/).length).toBe(2);
    expect(outbox.of("hubspot", "deal.create")[0]!.payload.priority).toBe("high");
    expect((await store.getLead(r.leadId))!.status).toBe("CONTACTED");
  });

  it("Tier 1 without a phone falls back to the email sequence", async () => {
    const { engine, outbox } = makeEngine();
    const r = await engine.ingestLead({ ...PERSONAS.hot, phone: undefined, email: "maya2@acmecloud.io" });
    expect(r.tier).toBe("TIER_1_HOT");
    expect(r.nextAction).toBe("START_EMAIL_SEQUENCE");
    expect(outbox.of("whatsapp")).toHaveLength(0);
  });

  it("Tier 2 is enrolled in the sequence, Tier 3 is tagged for nurture, neither is messaged at ingest", async () => {
    const { engine, outbox } = makeEngine();
    expect((await engine.ingestLead(PERSONAS.warm)).nextAction).toBe("START_EMAIL_SEQUENCE");
    expect((await engine.ingestLead(PERSONAS.cold)).nextAction).toBe("NURTURE");
    expect(outbox.of("email")).toHaveLength(0);
    expect(outbox.of("hubspot", "contact.update").some((e) => e.payload.revops_status === "NURTURE")).toBe(true);
  });

  it("deduplicates a lead submitted twice (same email, different case)", async () => {
    const { engine, outbox } = makeEngine();
    const a = await engine.ingestLead(PERSONAS.hot);
    const b = await engine.ingestLead({ ...PERSONAS.hot, email: "MAYA@acmecloud.io".toLowerCase() });
    expect(b.duplicate).toBe(true);
    expect(b.leadId).toBe(a.leadId);
    expect(outbox.of("whatsapp")).toHaveLength(1);
  });
});
