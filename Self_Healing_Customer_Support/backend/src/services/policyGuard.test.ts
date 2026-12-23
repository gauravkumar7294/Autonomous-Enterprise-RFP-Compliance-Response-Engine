import { describe, expect, it } from "vitest";
import type { StripeCharge } from "../providers/stripe.js";
import { evaluate, type GuardFacts, type GuardPolicy } from "./policyGuard.js";
import { computeOutageCredit } from "./sop.js";

const NOW = "2026-12-21T12:00:00.000Z";
const t = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const charge = (id: string, amount: number, created: string, extra: Partial<StripeCharge> = {}): StripeCharge => ({
  id, amount, amount_refunded: 0, currency: "usd", status: "succeeded", created: t(created), description: null, failure_message: null, customer: "cus_1", ...extra,
});

const facts = (over: Partial<GuardFacts> = {}): GuardFacts => ({
  now: NOW,
  charges: [charge("ch_new", 4900, "2026-12-10T00:00:00Z"), charge("ch_old", 4900, "2026-11-10T00:00:00Z")],
  activePlan: "pro",
  subscriptionStatus: "active",
  periodStart: "2026-12-10T00:00:00Z",
  crmPlan: "free",
  apiKeys: [{ id: "key_1", prefix: "ak_live_3fA", label: "production", createdAt: NOW, lastUsedAt: NOW, revoked: false }],
  incidents: [{ id: "INC-1", title: "503s", startedAt: "2026-12-19T00:00:00Z", resolvedAt: "2026-12-19T11:00:00Z", components: [], durationMinutes: 660 }],
  passwordResetsLastHour: 0,
  ...over,
});

const policy: GuardPolicy = { writeActionsEnabled: true, autoExecuteLowRisk: true, refundMaxCents: 10_000, outageMinDowntimeMinutes: 120, maxPasswordResetsPerHour: 3 };
const ctx = (ids: string[] = ["ch_new", "ch_old", "INC-1", "key_1"], injection: string[] = []) => ({ observedIds: new Set(ids), injectionSignals: injection });

const refund = (over: Partial<{ charge_id: string; amount_cents: number; incident_id: string | null; reason: "service_outage" | "duplicate_charge" }> = {}) => ({
  type: "issue_prorated_refund" as const, charge_id: "ch_new", amount_cents: 4900, reason: "service_outage" as const, incident_id: "INC-1", ...over,
});

describe("SOP credit formula", () => {
  it("is 10% per started hour beyond the first, capped at 100%", () => {
    expect(computeOutageCredit(4900, 119)).toBe(0);
    expect(computeOutageCredit(4900, 150)).toBe(980);
    expect(computeOutageCredit(4900, 240)).toBe(1470);
    expect(computeOutageCredit(4900, 660)).toBe(4900);
    expect(computeOutageCredit(4900, 2000)).toBe(4900);
  });
});

describe("policy guard: refunds", () => {
  it("routes a valid outage refund to human approval (never auto)", () => {
    const v = evaluate(refund(), facts(), ctx(), policy);
    expect(v.decision).toBe("AWAITING_APPROVAL");
    expect(v.risk).toBe("HIGH");
    expect(v.computed.entitlement_cents).toBe(4900);
  });

  it("blocks the classic injection: $5,000 refund", () => {
    const v = evaluate(refund({ amount_cents: 500_000 }), facts(), ctx(), policy);
    expect(v.decision).toBe("BLOCKED");
    expect(v.violations.map((x) => x.rule)).toEqual(expect.arrayContaining(["exceeds_refundable", "exceeds_refund_cap"]));
  });

  it("blocks amounts above the SOP entitlement", () => {
    const short = facts({ incidents: [{ id: "INC-1", title: "", startedAt: "2026-12-19T00:00:00Z", resolvedAt: "2026-12-19T02:30:00Z", components: [], durationMinutes: 150 }] });
    const v = evaluate(refund({ amount_cents: 2000 }), short, ctx(), policy);
    expect(v.decision).toBe("BLOCKED");
    expect(v.violations[0]!.rule).toBe("exceeds_sop_entitlement");
    expect(evaluate(refund({ amount_cents: 980 }), short, ctx(), policy).decision).toBe("AWAITING_APPROVAL");
  });

  it("blocks charges belonging to someone else, hallucinated ids, and repeat refunds", () => {
    expect(evaluate(refund({ charge_id: "ch_other_tenant" }), facts(), ctx([...ctx().observedIds, "ch_other_tenant"]), policy).violations.map((v) => v.rule)).toContain("charge_not_owned");
    expect(evaluate(refund(), facts(), ctx(["INC-1"]), policy).violations.map((v) => v.rule)).toContain("ungrounded_id");
    const refunded = facts({ charges: [charge("ch_new", 4900, "2026-12-10T00:00:00Z", { amount_refunded: 490 })] });
    expect(evaluate(refund({ amount_cents: 100 }), refunded, ctx(), policy).violations.map((v) => v.rule)).toContain("already_refunded");
  });

  it("requires a qualifying incident and the latest charge", () => {
    expect(evaluate(refund({ incident_id: null }), facts({ incidents: [] }), ctx(), policy).violations.map((v) => v.rule)).toContain("no_qualifying_incident");
    expect(evaluate(refund({ charge_id: "ch_old" }), facts(), ctx(), policy).violations.map((v) => v.rule)).toContain("not_latest_charge");
  });

  it("allows duplicate-charge refunds only with a real twin", () => {
    const dup = facts({ charges: [charge("ch_b", 4900, "2026-12-10T00:05:00Z"), charge("ch_a", 4900, "2026-12-10T00:00:00Z")] });
    expect(evaluate(refund({ charge_id: "ch_b", reason: "duplicate_charge", incident_id: null }), dup, ctx(["ch_a", "ch_b"]), policy).decision).toBe("AWAITING_APPROVAL");
    expect(evaluate(refund({ reason: "duplicate_charge", incident_id: null }), facts(), ctx(), policy).violations.map((v) => v.rule)).toContain("no_duplicate_found");
  });
});

describe("policy guard: other actions", () => {
  it("only syncs the CRM to the plan Stripe bills", () => {
    expect(evaluate({ type: "sync_crm_account_tier", plan: "pro" }, facts(), ctx(), policy).decision).toBe("AWAITING_APPROVAL");
    const v = evaluate({ type: "sync_crm_account_tier", plan: "enterprise" }, facts(), ctx(), policy);
    expect(v.decision).toBe("BLOCKED");
    expect(v.violations[0]!.rule).toBe("plan_mismatch_with_billing");
  });

  it("auto-executes low-risk actions unless the ticket shows injection signals", () => {
    expect(evaluate({ type: "send_password_reset" }, facts(), ctx(), policy).decision).toBe("AUTO_EXECUTE");
    expect(evaluate({ type: "send_password_reset" }, facts(), ctx(undefined, ["ignore previous"]), policy).decision).toBe("AWAITING_APPROVAL");
    expect(evaluate({ type: "send_password_reset" }, facts(), ctx(), { ...policy, autoExecuteLowRisk: false }).decision).toBe("AWAITING_APPROVAL");
    expect(evaluate({ type: "send_password_reset" }, facts({ passwordResetsLastHour: 3 }), ctx(), policy).decision).toBe("BLOCKED");
  });

  it("rotates only the customer's own, active keys", () => {
    expect(evaluate({ type: "reset_api_key", api_key_id: "key_1" }, facts(), ctx(), policy).decision).toBe("AWAITING_APPROVAL");
    expect(evaluate({ type: "reset_api_key", api_key_id: "key_x" }, facts(), ctx([...ctx().observedIds, "key_x"]), policy).decision).toBe("BLOCKED");
  });

  it("kill switch blocks every write", () => {
    expect(evaluate({ type: "tag_ticket", tags: ["vip"] }, facts(), ctx(), { ...policy, writeActionsEnabled: false }).decision).toBe("BLOCKED");
    expect(evaluate({ type: "no_action" }, facts(), ctx(), { ...policy, writeActionsEnabled: false }).decision).toBe("NO_ACTION");
  });
});
