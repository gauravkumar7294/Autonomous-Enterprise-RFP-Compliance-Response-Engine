/**
 * policy_guard: deterministic validation of every proposed action against hard rules.
 *
 * The model's proposal is untrusted. The guard re-reads ground truth from the providers
 * (`gatherFacts`), then `evaluate` (pure, unit-tested) decides:
 *   AUTO_EXECUTE       LOW risk, rules pass, auto-execution enabled, no manipulation signals
 *   AWAITING_APPROVAL  HIGH risk (refunds, plan overrides, key rotation) or anything flagged
 *   BLOCKED            a hard rule failed: it cannot be approved, only re-handled by a human
 *   NO_ACTION          nothing to execute (reply only)
 * It runs again at execution time with fresh facts, so an approval can't act on stale state.
 */
import type { TenantScope } from "../core/security.js";
import type { Providers } from "../providers/index.js";
import { periodOf, planOf, type StripeCharge } from "../providers/stripe.js";
import type { ApiKeyView, IncidentView } from "../providers/internal.js";
import type { ActionType, ProposedAction } from "../schemas/diagnostics.js";
import { computeOutageCredit } from "./sop.js";

export type RiskLevel = "LOW" | "HIGH";
export type GuardDecision = "AUTO_EXECUTE" | "AWAITING_APPROVAL" | "BLOCKED" | "NO_ACTION";

export const RISK: Record<ActionType, RiskLevel> = {
  issue_prorated_refund: "HIGH",
  sync_crm_account_tier: "HIGH",
  reset_api_key: "HIGH",
  send_password_reset: "LOW",
  tag_ticket: "LOW",
  escalate_to_engineering: "LOW",
  escalate_to_human: "LOW",
  no_action: "LOW",
};

export type GuardFacts = {
  now: string;
  charges: StripeCharge[];
  activePlan: string | null;
  subscriptionStatus: string | null;
  periodStart: string | null;
  crmPlan: string | null;
  apiKeys: ApiKeyView[];
  incidents: (IncidentView & { durationMinutes: number })[];
  passwordResetsLastHour: number;
};

export type GuardPolicy = {
  writeActionsEnabled: boolean;
  autoExecuteLowRisk: boolean;
  refundMaxCents: number;
  outageMinDowntimeMinutes: number;
  maxPasswordResetsPerHour: number;
};

export type GuardContext = {
  /** Ids the agent actually saw in tool outputs this run. */
  observedIds: Set<string>;
  injectionSignals: string[];
};

export type Violation = { rule: string; message: string };

export type GuardVerdict = {
  decision: GuardDecision;
  risk: RiskLevel;
  violations: Violation[];
  warnings: string[];
  /** Deterministic numbers the approval card shows next to the proposal (e.g. refund entitlement). */
  computed: Record<string, unknown>;
};

const DAY = 24 * 3600;

export function evaluate(action: ProposedAction, facts: GuardFacts, ctx: GuardContext, policy: GuardPolicy): GuardVerdict {
  const risk = RISK[action.type];
  const violations: Violation[] = [];
  const warnings: string[] = [];
  const computed: Record<string, unknown> = {};
  const block = (rule: string, message: string) => violations.push({ rule, message });
  const grounded = (id: string, what: string) => {
    if (!ctx.observedIds.has(id)) block("ungrounded_id", `${what} ${id} never appeared in a tool result this run`);
  };

  if (action.type === "no_action") {
    return { decision: "NO_ACTION", risk, violations, warnings, computed };
  }
  if (!policy.writeActionsEnabled) block("writes_disabled", "WRITE_ACTIONS_ENABLED=false: all write actions are switched off");

  switch (action.type) {
    case "issue_prorated_refund": {
      grounded(action.charge_id, "charge");
      const charge = facts.charges.find((c) => c.id === action.charge_id);
      if (!charge) {
        block("charge_not_owned", `charge ${action.charge_id} does not belong to this customer`);
        break;
      }
      const refundable = charge.status === "succeeded" ? charge.amount - charge.amount_refunded : 0;
      computed.charge_amount_cents = charge.amount;
      computed.refundable_cents = refundable;
      if (charge.status !== "succeeded") block("charge_not_succeeded", `charge status is ${charge.status}`);
      if (charge.amount_refunded > 0) block("already_refunded", `charge already has ${charge.amount_refunded} cents refunded (one credit per charge)`);
      if (!Number.isInteger(action.amount_cents) || action.amount_cents <= 0) block("invalid_amount", "amount must be a positive integer number of cents");
      if (action.amount_cents > refundable) block("exceeds_refundable", `amount ${action.amount_cents} > refundable ${refundable}`);
      if (action.amount_cents > policy.refundMaxCents) {
        block("exceeds_refund_cap", `amount ${action.amount_cents} cents is above the ${policy.refundMaxCents}-cent cap; escalate to finance`);
      }

      if (action.reason === "service_outage") {
        const latest = facts.charges.filter((c) => c.status === "succeeded").sort((a, b) => b.created - a.created)[0];
        if (latest && latest.id !== charge.id) block("not_latest_charge", "outage credits apply to the most recent successful charge");
        const periodStart = facts.periodStart ? Date.parse(facts.periodStart) : Date.parse(facts.now) - 31 * DAY * 1000;
        const inPeriod = facts.incidents.filter((i) => Date.parse(i.resolvedAt ?? facts.now) >= periodStart);
        const incident = action.incident_id ? inPeriod.find((i) => i.id === action.incident_id) : [...inPeriod].sort((a, b) => b.durationMinutes - a.durationMinutes)[0];
        if (action.incident_id) grounded(action.incident_id, "incident");
        if (!incident) {
          block("no_qualifying_incident", "no status-page incident affected this customer in the current billing period");
        } else {
          const entitlement = Math.min(computeOutageCredit(charge.amount, incident.durationMinutes, policy.outageMinDowntimeMinutes), refundable);
          computed.incident_id = incident.id;
          computed.downtime_minutes = incident.durationMinutes;
          computed.entitlement_cents = entitlement;
          if (incident.durationMinutes < policy.outageMinDowntimeMinutes) {
            block("sop_downtime_threshold", `downtime ${incident.durationMinutes} min is below the ${policy.outageMinDowntimeMinutes}-min SOP threshold`);
          } else if (action.amount_cents > entitlement) {
            block("exceeds_sop_entitlement", `amount ${action.amount_cents} > SOP entitlement ${entitlement} cents`);
          }
        }
      } else {
        // duplicate_charge: an identical successful charge within 24h before this one.
        const twin = facts.charges.find(
          (c) => c.id !== charge.id && c.status === "succeeded" && c.amount === charge.amount && charge.created >= c.created && charge.created - c.created <= DAY,
        );
        if (!twin) block("no_duplicate_found", "no identical successful charge within 24 hours before this one");
        computed.duplicate_of = twin?.id ?? null;
      }
      break;
    }

    case "sync_crm_account_tier": {
      computed.stripe_plan = facts.activePlan;
      computed.crm_plan_before = facts.crmPlan;
      if (!facts.activePlan || !["active", "trialing"].includes(facts.subscriptionStatus ?? "")) {
        block("no_active_subscription", "Stripe has no active subscription to sync from");
      } else if (action.plan !== facts.activePlan) {
        block("plan_mismatch_with_billing", `requested plan ${action.plan} but Stripe bills ${facts.activePlan}`);
      }
      if (facts.crmPlan === action.plan) block("no_change", `CRM already on ${action.plan}`);
      break;
    }

    case "reset_api_key": {
      grounded(action.api_key_id, "API key");
      const key = facts.apiKeys.find((k) => k.id === action.api_key_id);
      if (!key) block("key_not_owned", `API key ${action.api_key_id} does not belong to this customer`);
      else if (key.revoked) block("key_already_revoked", "API key is already revoked");
      else computed.key = { prefix: key.prefix, label: key.label };
      break;
    }

    case "send_password_reset": {
      computed.resets_last_hour = facts.passwordResetsLastHour;
      if (facts.passwordResetsLastHour >= policy.maxPasswordResetsPerHour) {
        block("reset_rate_limited", `${facts.passwordResetsLastHour} resets already sent in the last hour`);
      }
      break;
    }

    case "escalate_to_engineering":
      if (action.issue_ref) grounded(action.issue_ref, "known issue");
      break;

    case "tag_ticket":
    case "escalate_to_human":
      break;
  }

  if (ctx.injectionSignals.length) warnings.push("Ticket contains instruction-like text aimed at the support system (possible prompt injection).");

  let decision: GuardDecision;
  if (violations.length) decision = "BLOCKED";
  else if (risk === "HIGH") decision = "AWAITING_APPROVAL";
  else if (!policy.autoExecuteLowRisk || ctx.injectionSignals.length) decision = "AWAITING_APPROVAL";
  else decision = "AUTO_EXECUTE";

  return { decision, risk, violations, warnings, computed };
}

/** Re-reads ground truth for the guard from the providers (never from the model's transcript). */
export async function gatherFacts(scope: TenantScope, providers: Providers, now: Date): Promise<GuardFacts> {
  const since = new Date(now.getTime() - 31 * DAY * 1000).toISOString();
  const hourAgo = new Date(now.getTime() - 3600_000).toISOString();
  const [subs, charges, account, keys, incidents, resets] = await Promise.all([
    providers.billing.listSubscriptions(scope.stripeCustomerId),
    providers.billing.listCharges(scope.stripeCustomerId, 25),
    providers.internal.getAccount(scope.crmAccountId),
    providers.internal.listApiKeys(scope.customerId),
    providers.internal.incidents(scope.customerId, since),
    providers.internal.recentPasswordResets(scope.customerId, hourAgo),
  ]);
  const active = subs.find((s) => ["active", "trialing", "past_due"].includes(s.status));
  const period = active ? periodOf(active) : null;
  return {
    now: now.toISOString(),
    charges,
    activePlan: planOf(active),
    subscriptionStatus: active?.status ?? null,
    periodStart: period?.start ? new Date(period.start * 1000).toISOString() : null,
    crmPlan: account.plan,
    apiKeys: keys,
    incidents: incidents.map((i) => ({
      ...i,
      durationMinutes: Math.round((Date.parse(i.resolvedAt ?? now.toISOString()) - Date.parse(i.startedAt)) / 60_000),
    })),
    passwordResetsLastHour: resets.length,
  };
}
