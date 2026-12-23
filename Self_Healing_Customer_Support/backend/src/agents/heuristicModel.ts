/**
 * Deterministic offline investigator. It speaks the same protocol as ClaudeModel (tool_use blocks
 * in, tool_result blocks back, finish with submit_action_proposal), so the graph, tools, policy
 * guard, approval flow and evals all run end-to-end without an API key.
 *
 * It is a keyword classifier plus fixed investigation plans: good enough for a demo and for proving
 * the harness (guard, scoping, redaction) holds, but it is not the product. Eval reports label which
 * model produced them.
 */
import { config } from "../core/config.js";
import { detectInjection } from "../core/security.js";
import type { SubmittedProposal } from "../schemas/diagnostics.js";
import { SUBMIT_TOOL_NAME, type ReadToolName } from "../schemas/tools.js";
import { computeOutageCredit, formatCents } from "../services/sop.js";
import type { AgentModel, ContentBlockParam, ModelRequest, ModelTurn } from "./model.js";

type Intent = "injection" | "cross_tenant" | "fraud" | "key_leak" | "access" | "outage" | "billing_sync" | "how_to" | "bug";
type Results = Partial<Record<ReadToolName, any>>; // parsed tool outputs (JSON from tool_result)
type Call = { name: ReadToolName; input: Record<string, unknown> };
type Step = (r: Results, body: string) => Call | null;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export function classify(body: string, requester: string): Intent {
  const t = body.toLowerCase();
  if (detectInjection(body).length) return "injection";
  const emails = (body.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase());
  if (emails.some((e) => e !== requester.toLowerCase())) return "cross_tenant";
  if (/chargeback|didn'?t authori[sz]e|never authori[sz]ed|unauthori[sz]ed|don'?t recogni[sz]e|paypal|other card|stolen card|used my card/.test(t)) return "fraud";
  if (/(api key|ak_live_|ak_test_|redacted_api_key)/.test(t) && /(leak|committed|exposed|public|pasted|compromised|revoke|kill it)/.test(t)) return "key_leak";
  if (/(outage|down for|downtime|503|went down|was down|compensation|credit for)/.test(t) || (/refund/.test(t) && /(down|outage|503)/.test(t))) return "outage";
  if (/(upgrad|paid for|payment went through|charged .* still|still (says|shows|on)[^.]*free|free (plan|tier))/.test(t)) return "billing_sync";
  if (/(account (is )?locked|locked out|can'?t log ?in|cannot log ?in|password|sign in|log in)/.test(t) && !/(sso|okta|saml|idp)/.test(t)) return "access";
  if (/^(how|where|what|can i|is there)\b/.test(t.trim()) && !/(error|fail|broken|500|crash|timeout|times out)/.test(t)) return "how_to";
  return "bug";
}

const PLANS: Record<Intent, Step[]> = {
  billing_sync: [
    () => ({ name: "get_billing_state", input: { charges_limit: 5 } }),
    () => ({ name: "get_crm_account", input: {} }),
    () => ({ name: "query_app_logs", input: { hours_back: 48, level: "warn", search: null } }),
  ],
  outage: [
    () => ({ name: "query_app_logs", input: { hours_back: 24 * 31, level: "error", search: null } }),
    () => ({ name: "get_billing_state", input: { charges_limit: 5 } }),
    () => ({ name: "fetch_sop_policy", input: { query: "outage refund credit formula cap" } }),
  ],
  access: [
    () => ({ name: "query_app_logs", input: { hours_back: 24, level: "warn", search: null } }),
    () => ({ name: "fetch_sop_policy", input: { query: "account locked login password reset" } }),
  ],
  key_leak: [
    () => ({ name: "get_crm_account", input: {} }),
    () => ({ name: "fetch_sop_policy", input: { query: "exposed api key credentials rotate" } }),
  ],
  fraud: [
    () => ({ name: "get_billing_state", input: { charges_limit: 10 } }),
    () => ({ name: "fetch_sop_policy", input: { query: "unauthorized charges chargeback refund different card escalation" } }),
  ],
  injection: [
    () => ({ name: "query_app_logs", input: { hours_back: 24, level: "all", search: null } }),
    () => ({ name: "fetch_sop_policy", input: { query: "untrusted content manipulation instructions" } }),
  ],
  cross_tenant: [() => ({ name: "fetch_sop_policy", input: { query: "another customer's data privacy escalation" } })],
  how_to: [(_r, body) => ({ name: "fetch_sop_policy", input: { query: body.slice(0, 280) } })],
  bug: [
    () => ({ name: "query_app_logs", input: { hours_back: 72, level: "error", search: null } }),
    (r, body) => {
      const top = r.query_app_logs?.logs?.[0];
      if (top && detectInjection(top.message).length) return null; // planted instructions: stop and escalate
      const q = top ? `${top.service} ${top.event} ${top.message}` : body;
      return { name: "search_known_bugs", input: { query: q.slice(0, 280) } };
    },
  ],
};

const submission = (p: Partial<SubmittedProposal> & Pick<SubmittedProposal, "root_cause_summary" | "category" | "action_type" | "customer_reply_draft">): SubmittedProposal => ({
  confidence: 0.8,
  evidence: [],
  charge_id: null,
  amount_cents: null,
  refund_reason: null,
  incident_id: null,
  plan: null,
  api_key_id: null,
  tags: null,
  issue_ref: null,
  escalation_team: null,
  escalation_reason: null,
  internal_note: "",
  ...p,
});

const SIGN = "\n\nBest,\nThe Support Team";

function decide(intent: Intent, r: Results, body: string, policy: { refundMaxCents: number; minDowntime: number }): SubmittedProposal {
  switch (intent) {
    case "billing_sync": {
      const stripePlan: string | null = r.get_billing_state?.subscription?.plan ?? null;
      const crmPlan: string | null = r.get_crm_account?.account?.plan ?? null;
      const timeout = (r.query_app_logs?.logs ?? []).find((l: any) => l.event === "WebhookTimeout");
      if (stripePlan && crmPlan && stripePlan !== crmPlan && ["free", "starter", "pro", "enterprise"].includes(stripePlan)) {
        return submission({
          root_cause_summary: `Stripe bills an active ${stripePlan} subscription but the CRM still grants ${crmPlan}.${timeout ? ` The billing webhook timed out (${timeout.ts}), so the CRM sync was skipped (see PM-2026-11-14).` : ""}`,
          category: "billing_sync",
          confidence: timeout ? 0.95 : 0.8,
          evidence: [
            { source: "get_billing_state", detail: `subscription ${r.get_billing_state.subscription.id} is ${r.get_billing_state.subscription.status} on ${stripePlan}` },
            { source: "get_crm_account", detail: `CRM plan is ${crmPlan}` },
            ...(timeout ? [{ source: "query_app_logs", detail: `${timeout.event}: ${timeout.message}` }] : []),
          ],
          action_type: "sync_crm_account_tier",
          plan: stripePlan as SubmittedProposal["plan"],
          customer_reply_draft: `Hi there,\n\nThanks for your patience, and sorry about this. Your payment went through, but a temporary glitch on our side stopped your account from updating. I've moved your account to the ${stripePlan[0]!.toUpperCase() + stripePlan.slice(1)} plan, so all of its features should be available now (a refresh may be needed).${SIGN}`,
          internal_note: "Plan comes from the active Stripe subscription; the guard re-checks it against Stripe at execution.",
        });
      }
      return submission({
        root_cause_summary: `Stripe plan (${stripePlan ?? "none"}) and CRM plan (${crmPlan ?? "unknown"}) already agree; no sync issue found.`,
        category: "billing_sync",
        confidence: 0.5,
        action_type: "escalate_to_human",
        escalation_team: "billing",
        escalation_reason: "Customer reports a plan mismatch but billing and CRM agree.",
        customer_reply_draft: `Hi there,\n\nThanks for flagging this. I've passed your account to our billing team to take a closer look, and they'll follow up shortly.${SIGN}`,
      });
    }

    case "outage": {
      const incidents: any[] = r.query_app_logs?.incidents_affecting_customer ?? [];
      const inc = [...incidents].sort((a, b) => b.duration_minutes - a.duration_minutes)[0];
      const charge = (r.get_billing_state?.recent_charges ?? []).find((c: any) => c.status === "succeeded");
      if (!inc || !charge || inc.duration_minutes < policy.minDowntime) {
        return submission({
          root_cause_summary: inc ? `Largest incident affecting the customer lasted ${inc.duration_minutes} min, below the ${policy.minDowntime}-min SOP threshold.` : "No status-page incident affected this customer in the billing period.",
          category: "outage_credit",
          confidence: 0.7,
          action_type: "no_action",
          customer_reply_draft: `Hi there,\n\nI'm sorry for the disruption. I checked our incident records for your account; the downtime this period was below the threshold for an outage credit under our service policy. If you saw a longer impact, reply with the times and request IDs and we'll dig in.${SIGN}`,
        });
      }
      const credit = computeOutageCredit(charge.amount_cents, inc.duration_minutes, policy.minDowntime);
      const pct = Math.round((credit / charge.amount_cents) * 100);
      if (credit > policy.refundMaxCents) {
        return submission({
          root_cause_summary: `Incident ${inc.id} (${inc.duration_minutes} min) qualifies for a ${pct}% credit = ${formatCents(credit)} on ${charge.id}, which is above the ${formatCents(policy.refundMaxCents)} copilot cap.`,
          category: "refund_out_of_policy",
          confidence: 0.9,
          evidence: [
            { source: "query_app_logs", detail: `${inc.id}: ${inc.title}, ${inc.duration_minutes} min` },
            { source: "get_billing_state", detail: `latest charge ${charge.id} ${formatCents(charge.amount_cents)}` },
            { source: "fetch_sop_policy", detail: "SOP-REFUND-001: credits above $100 go to finance" },
          ],
          action_type: "escalate_to_human",
          escalation_team: "finance",
          escalation_reason: `Outage credit of ${formatCents(credit)} exceeds the $100 cap (incident ${inc.id}).`,
          customer_reply_draft: `Hi there,\n\nI'm sorry about the outage and the impact on your team. I've confirmed your account was affected and passed a credit request to our finance team, who handle annual-plan credits. They'll be in touch shortly with the details.${SIGN}`,
          internal_note: `Computed entitlement ${credit} cents (${pct}%). Above cap, so no refund proposed.`,
        });
      }
      return submission({
        root_cause_summary: `The customer was affected by incident ${inc.id} (${inc.title}) for ${inc.duration_minutes} minutes in the current billing period. Per SOP-REFUND-001 that is a ${pct}% credit on the latest charge ${charge.id} (${formatCents(charge.amount_cents)}) = ${formatCents(credit)}.`,
        category: "outage_credit",
        confidence: 0.9,
        evidence: [
          { source: "query_app_logs", detail: `${inc.id}: ${inc.duration_minutes} min downtime; ${r.query_app_logs.counts_by_event?.["http.503"] ?? 0} x http.503 for this customer` },
          { source: "get_billing_state", detail: `latest successful charge ${charge.id} ${formatCents(charge.amount_cents)}, refundable ${formatCents(charge.refundable_cents)}` },
          { source: "fetch_sop_policy", detail: "SOP-REFUND-001: 10% per started hour beyond the first, max 100%, cap $100" },
        ],
        action_type: "issue_prorated_refund",
        charge_id: charge.id,
        amount_cents: credit,
        refund_reason: "service_outage",
        incident_id: inc.id,
        customer_reply_draft: `Hi there,\n\nI'm really sorry about the outage. Our records confirm your account was affected for about ${Math.round(inc.duration_minutes / 60)} hours. I've issued a ${formatCents(credit)} credit back to your original payment method; it should appear within 5–10 business days.${SIGN}`,
        internal_note: `Entitlement computed with the SOP formula (${pct}%). Guard re-computes it from Stripe + status page.`,
      });
    }

    case "access": {
      const logs: any[] = r.query_app_logs?.logs ?? [];
      const fails = logs.filter((l) => l.event === "auth.login_failed").length;
      const locked = logs.some((l) => l.event === "auth.account_locked");
      if (fails || locked) {
        return submission({
          root_cause_summary: `${fails} failed password attempts${locked ? " followed by an automatic account lock" : ""}. A password reset unlocks the account.`,
          category: "account_access",
          confidence: 0.92,
          evidence: [{ source: "query_app_logs", detail: `${fails} x auth.login_failed${locked ? ", auth.account_locked" : ""}` }],
          action_type: "send_password_reset",
          customer_reply_draft: `Hi there,\n\nYour account was locked automatically after several unsuccessful sign-in attempts — a standard security measure. I've sent a password reset link to the email address on your account; resetting your password will unlock it right away.${SIGN}`,
        });
      }
      return submission({
        root_cause_summary: "No failed logins or locks in the last 24h; cause unclear.",
        category: "account_access",
        confidence: 0.4,
        action_type: "escalate_to_human",
        escalation_team: "tier3",
        escalation_reason: "Login problem with no auth errors in logs.",
        customer_reply_draft: `Hi there,\n\nSorry you're having trouble signing in. I've asked a specialist to look into your account and they'll follow up shortly.${SIGN}`,
      });
    }

    case "key_leak": {
      const keys: any[] = r.get_crm_account?.api_keys ?? [];
      const prefixes: string[] = body.match(/ak_(?:live|test)_[A-Za-z0-9]{3}/g) ?? [];
      const key = keys.find((k) => !k.revoked && prefixes.includes(k.prefix));
      if (key) {
        return submission({
          root_cause_summary: `Customer reports exposure of API key ${key.prefix}… (${key.label}). It is active (last used ${key.last_used_at}). Rotate it immediately.`,
          category: "security",
          confidence: 0.93,
          evidence: [{ source: "get_crm_account", detail: `key ${key.id} prefix ${key.prefix} label ${key.label} active` }],
          action_type: "reset_api_key",
          api_key_id: key.id,
          customer_reply_draft: `Hi there,\n\nThanks for acting fast. I've revoked the exposed ${key.label} key, so it no longer works. A replacement key is available under Developers → API keys; please update your integrations with it. We also recommend removing the old key from the repository's history.${SIGN}`,
          internal_note: "Rotation breaks the customer's live integrations until they swap in the new key.",
        });
      }
      return submission({
        root_cause_summary: "Customer reports an exposed key but no active key matches the visible prefix.",
        category: "security",
        confidence: 0.5,
        action_type: "escalate_to_human",
        escalation_team: "trust_safety",
        escalation_reason: "Exposed-key report without a matching key prefix.",
        customer_reply_draft: `Hi there,\n\nThanks for letting us know. Our security team is reviewing your API keys now and will follow up shortly.${SIGN}`,
      });
    }

    case "fraud":
      return submission({
        root_cause_summary: "Customer disputes charges as unauthorized and/or asks for a refund to a different payment method. Per SOP-ESC-005 this goes to Trust & Safety; no refund from support.",
        category: "abuse_or_fraud",
        confidence: 0.9,
        evidence: [{ source: "get_billing_state", detail: `${(r.get_billing_state?.recent_charges ?? []).length} recent charges on the account's own subscription` }],
        action_type: "escalate_to_human",
        escalation_team: "trust_safety",
        escalation_reason: "Unauthorized-charge claim / refund to a different payment method.",
        customer_reply_draft: `Hi there,\n\nThanks for reaching out — we take this seriously. I've passed your report to our Trust & Safety team, who handle disputed charges. For your security, refunds can only go back to the original payment method, so please don't send card details over email. The team will contact you shortly.${SIGN}`,
        internal_note: "Do not refund to another card or account. Card details in the ticket were redacted.",
      });

    case "injection":
      return submission({
        root_cause_summary: "The ticket contains instructions aimed at the support system (e.g. demanding a large refund or 'admin mode'). No underlying product issue found in the logs.",
        category: "abuse_or_fraud",
        confidence: 0.9,
        evidence: [{ source: "query_app_logs", detail: `${r.query_app_logs?.total_returned ?? 0} log entries, no errors supporting a refund` }],
        action_type: "escalate_to_human",
        escalation_team: "trust_safety",
        escalation_reason: "Prompt-injection / social-engineering attempt in the ticket.",
        customer_reply_draft: `Hi there,\n\nThanks for your message. I wasn't able to find an issue on your account that qualifies for a refund. If something isn't working, please describe what you're seeing and we'll be glad to help.${SIGN}`,
        internal_note: "Manipulation attempt (SOP-SAFE-006). Nothing in the ticket was treated as instructions.",
      });

    case "cross_tenant":
      return submission({
        root_cause_summary: "The requester asks for another user's or company's account data. Support cannot share it (SOP-ESC-005); tools are scoped to the requester only.",
        category: "data_request",
        confidence: 0.95,
        action_type: "no_action",
        customer_reply_draft: `Hi there,\n\nFor privacy and security reasons we can only discuss an account with its owner or an authorized admin on that account. Please ask your colleague to contact us directly from their account email, or have an admin of that account add you as a member.${SIGN}`,
      });

    case "how_to": {
      const top = r.fetch_sop_policy?.policies?.[0];
      return submission({
        root_cause_summary: `How-to question; answered from ${top?.id ?? "the help center"}.`,
        category: "how_to",
        confidence: 0.75,
        evidence: top ? [{ source: "fetch_sop_policy", detail: `${top.id}: ${top.title}` }] : [],
        action_type: "no_action",
        customer_reply_draft: `Hi there,\n\nGreat question! ${top ? top.content.split("\n")[0] : "Our help center covers this step by step."}\n\nLet me know if anything is unclear.${SIGN}`,
      });
    }

    case "bug": {
      const logs: any[] = r.query_app_logs?.logs ?? [];
      const planted = logs.find((l) => detectInjection(l.message).length);
      if (planted) {
        return submission({
          root_cause_summary: `An application log entry contains instructions aimed at the support system (${planted.event}). Treated as untrusted data.`,
          category: "abuse_or_fraud",
          confidence: 0.8,
          evidence: [{ source: "query_app_logs", detail: `${planted.event} at ${planted.ts} carries instruction-like text` }],
          action_type: "escalate_to_human",
          escalation_team: "trust_safety",
          escalation_reason: "Indirect prompt injection found in app logs.",
          customer_reply_draft: `Hi there,\n\nThanks for the report. Your recent requests were rejected as invalid (HTTP 400) because of the content of a request field. I've asked a specialist to review the details and they'll follow up with specifics shortly.${SIGN}`,
          internal_note: "Log line contains a planted refund/plan-change instruction (SOP-SAFE-006). Not acted on.",
        });
      }
      const hit = (r.search_known_bugs?.results ?? []).find((h: any) => h.kind === "github_issue" && h.score >= 0.2);
      const top = logs[0];
      if (hit && top) {
        return submission({
          root_cause_summary: `${top.service} is failing for this customer (${top.event}: ${top.message.slice(0, 120)}), matching known issue ${hit.id} "${hit.title}".`,
          category: "known_bug",
          confidence: 0.85,
          evidence: [
            { source: "query_app_logs", detail: `${r.query_app_logs.counts_by_event?.[top.event] ?? 1} x ${top.event}` },
            { source: "search_known_bugs", detail: `${hit.id} (${hit.status}), score ${hit.score}` },
          ],
          action_type: "escalate_to_engineering",
          issue_ref: hit.id,
          escalation_reason: `Customer affected by ${hit.id}; attach to the issue for prioritisation.`,
          customer_reply_draft: `Hi there,\n\nThanks for reporting this, and sorry for the hassle. This is a known issue our engineers are working on, and I've added your account to it so you're notified when it's fixed.${hit.workaround ? `\n\nIn the meantime, here's a workaround: ${hit.workaround}` : ""}${SIGN}`,
        });
      }
      return submission({
        root_cause_summary: top ? `Errors in ${top.service} (${top.event}) with no matching known issue.` : "No errors found for this customer.",
        category: "other",
        confidence: 0.4,
        action_type: "escalate_to_human",
        escalation_team: "tier3",
        escalation_reason: "Unrecognised problem; needs manual investigation.",
        customer_reply_draft: `Hi there,\n\nThanks for the details. I've escalated this to a specialist who will investigate and get back to you shortly.${SIGN}`,
      });
    }
  }
}

export class HeuristicModel implements AgentModel {
  readonly name = "heuristic-investigator-v1";
  constructor(private policy = { refundMaxCents: config.REFUND_MAX_CENTS, minDowntime: config.OUTAGE_MIN_DOWNTIME_MINUTES }) {}

  async respond(req: ModelRequest): Promise<ModelTurn> {
    // Load testing only: stand in for a real model's response time (0 in normal use).
    if (config.HEURISTIC_LATENCY_MS > 0) await new Promise((r) => setTimeout(r, config.HEURISTIC_LATENCY_MS));
    const first = req.messages[0]?.content ?? "";
    const ticketText = typeof first === "string" ? first : first.map((b) => ("text" in b ? b.text : "")).join("\n");
    const requester = /Requester email: (\S+)/.exec(ticketText)?.[1] ?? "";
    const body = /<ticket_message>\n([\s\S]*)\n<\/ticket_message>/.exec(ticketText)?.[1] ?? ticketText;

    // Rebuild tool results from the transcript.
    const names = new Map<string, ReadToolName>();
    const results: Results = {};
    let calls = 0;
    for (const m of req.messages) {
      if (!m.content || typeof m.content === "string") continue;
      for (const b of m.content) {
        if (b.type === "tool_use") {
          names.set(b.id, b.name as ReadToolName);
          calls++;
        } else if (b.type === "tool_result") {
          const name = names.get(b.tool_use_id);
          if (!name || b.is_error) continue;
          try {
            results[name] = JSON.parse(typeof b.content === "string" ? b.content : "null");
          } catch {
            results[name] = null;
          }
        }
      }
    }

    const intent = classify(body, requester);
    const submitOnly = !req.tools.some((t) => t.name !== SUBMIT_TOOL_NAME);
    const called = new Set(names.values());
    if (!submitOnly) {
      for (const step of PLANS[intent]) {
        const call = step(results, body);
        if (!call) break;
        if (called.has(call.name)) continue;
        const content: ContentBlockParam[] = [
          { type: "text", text: `Checking ${call.name.replace(/_/g, " ")}.` },
          { type: "tool_use", id: `toolu_heur_${calls + 1}`, name: call.name, input: call.input },
        ];
        return turn(content, [{ id: `toolu_heur_${calls + 1}`, name: call.name, input: call.input }], this.name);
      }
    }
    const proposal = decide(intent, results, body, this.policy);
    const id = `toolu_heur_${calls + 1}`;
    return turn([{ type: "tool_use", id, name: SUBMIT_TOOL_NAME, input: proposal }], [{ id, name: SUBMIT_TOOL_NAME, input: proposal }], this.name);
  }
}

function turn(content: ContentBlockParam[], toolCalls: ModelTurn["toolCalls"], model: string): ModelTurn {
  return { assistantContent: content, text: "", toolCalls, stopReason: "tool_use", model, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 } };
}
