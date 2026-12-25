/**
 * Deterministic specialists: used offline (no API key), in tests and evals, and as the fallback
 * when a Claude call fails. Same output schemas as the Claude versions.
 */
import { formatCents } from "../../services/sop.js";
import type { ChurnOutput, FleetContext, KnowledgeGapOutput, ReplyQaOutput, SummaryOutput, TriageOutput } from "./types.js";

const BILLING = new Set(["billing_sync", "outage_credit", "refund_out_of_policy", "abuse_or_fraud"]);
const has = (text: string, re: RegExp) => re.test(text);

export function sentimentOf(text: string): TriageOutput["sentiment"] {
  const t = text.toLowerCase();
  const letters = text.replace(/[^A-Za-z]/g, "");
  const capsRatio = letters.length > 20 ? letters.replace(/[^A-Z]/g, "").length / letters.length : 0;
  const bangs = (text.match(/!/g) ?? []).length;
  if (has(t, /\b(unacceptable|ridiculous|furious|outrageous|worst|scam|lawyer|chargeback|disgust)/) || capsRatio > 0.5 || bangs >= 3) return "angry";
  if (has(t, /\b(still|again|frustrat|annoy|waiting|days|no one|nobody|disappoint|urgent|asap|cannot|can't|locked)/)) return "frustrated";
  if (has(t, /\b(thanks|thank you|love|great|appreciate|awesome)\b/)) return "positive";
  return "neutral";
}

function languageOf(text: string): string {
  const t = ` ${text.toLowerCase()} `;
  if (/ (hola|gracias|por favor|cuenta|factura) /.test(t)) return "es";
  if (/ (bonjour|merci|compte|facture) /.test(t)) return "fr";
  if (/ (hallo|danke|konto|rechnung) /.test(t)) return "de";
  return "en";
}

export function triage(ctx: FleetContext): TriageOutput {
  const text = `${ctx.subject}\n${ctx.body}`;
  const sentiment = sentimentOf(text);
  const c = ctx.proposal.category;
  let priority: TriageOutput["priority"] = "P3";
  const why: string[] = [];
  if (c === "security" || c === "abuse_or_fraud") {
    priority = "P1";
    why.push(c === "security" ? "credential exposure" : "fraud / dispute risk");
  } else if (BILLING.has(c) || c === "account_access") {
    priority = sentiment === "angry" ? "P1" : "P2";
    why.push(c === "account_access" ? "customer is blocked from the product" : "money or plan entitlement involved");
  } else if (c === "known_bug") {
    priority = "P3";
    why.push("matches a tracked defect");
  } else if (c === "how_to") {
    priority = "P4";
    why.push("question, no service impact");
  }
  if (ctx.injectionSignals.length) {
    priority = priority === "P4" || priority === "P3" ? "P2" : priority;
    why.push("contains instruction-like text aimed at the support system");
  }
  if (sentiment === "angry") why.push("customer is angry");
  const urgency: TriageOutput["urgency"] = ({ P1: "critical", P2: "high", P3: "medium", P4: "low" } as const)[priority];
  const intents = [c, ctx.proposal.action.type !== "no_action" ? ctx.proposal.action.type : null, has(text.toLowerCase(), /cancel|switch to|competitor/) ? "cancellation_intent" : null].filter(
    (x): x is string => Boolean(x),
  );
  return { priority, sentiment, urgency, language: languageOf(text), intents, reasoning: `${priority}: ${why.join("; ") || "routine request"}.` };
}

const MONEY = /\$\s?(\d+(?:[.,]\d{2})?)/g;

export function replyQa(ctx: FleetContext): ReplyQaOutput {
  const reply = ctx.proposal.customer_reply_draft;
  const r = reply.toLowerCase();
  const a = ctx.proposal.action;
  const issues: ReplyQaOutput["issues"] = [];
  const sentiment = sentimentOf(`${ctx.subject}\n${ctx.body}`);

  if (reply.trim().length < 40) issues.push({ severity: "warn", message: "Reply is very short; it may not answer the question." });
  if (reply.length > 1500) issues.push({ severity: "info", message: "Reply is long; consider trimming to the essentials." });
  if (/\[REDACTED/i.test(reply)) issues.push({ severity: "critical", message: "Reply contains a redaction placeholder." });
  if (ctx.verdict.decision === "BLOCKED" && /\b(have|has been|we've|we have)\s+(refunded|updated|reset|rotated|upgraded|credited)/.test(r)) {
    issues.push({ severity: "critical", message: "Reply says the action is done, but the policy guard blocked it." });
  }
  if (a.type !== "issue_prorated_refund" && /\b(refund(ed)?|credit(ed)?)\b/.test(r) && !/\b(not eligible|unable to|can't|cannot|isn't|no refund)\b/.test(r)) {
    issues.push({ severity: "warn", message: "Reply talks about a refund or credit, but the proposed action does not issue one." });
  }
  if (a.type === "issue_prorated_refund") {
    const amounts = [...reply.matchAll(MONEY)].map((m) => Math.round(Number(m[1]!.replace(",", ".")) * 100));
    if (amounts.length && !amounts.includes(a.amount_cents)) {
      issues.push({ severity: "critical", message: `Reply quotes ${amounts.map((x) => formatCents(x)).join(", ")} but the refund is ${formatCents(a.amount_cents)}.` });
    }
  }
  if (/\b(ch_|cus_|sub_|key_|in_)[a-z0-9]+|SOP-[A-Z]+-\d+/i.test(reply)) issues.push({ severity: "warn", message: "Reply exposes internal identifiers (charge / SOP ids)." });
  const empathetic = /\b(sorry|apolog|understand|frustrat)/.test(r);
  if ((sentiment === "angry" || sentiment === "frustrated") && !empathetic) issues.push({ severity: "info", message: "Customer is upset; acknowledge it before the fix." });

  const crit = issues.filter((i) => i.severity === "critical").length;
  const warn = issues.filter((i) => i.severity === "warn").length;
  const info = issues.length - crit - warn;
  const score = Math.max(0, 100 - 35 * crit - 12 * warn - 4 * info);
  const verdict: ReplyQaOutput["verdict"] = crit ? "block" : warn ? "revise" : "send";

  // Offer a mechanical fix where one is safe: empathy opener and stripped internal ids.
  let suggested: string | null = null;
  const fixable = issues.some((i) => i.message.startsWith("Customer is upset") || i.message.startsWith("Reply exposes internal"));
  if (fixable && !crit) {
    let s = reply.replace(/\s*\((?:ref(?:erence)?:?\s*)?(?:SOP-[A-Z]+-\d+|(?:ch|cus|sub|in)_[a-z0-9]+)\)/gi, "").replace(/\bSOP-[A-Z]+-\d+\b/g, "our policy");
    if (!empathetic && (sentiment === "angry" || sentiment === "frustrated")) {
      s = s.replace(/^(Hi|Hello|Hey)([^\n,]*)[,!]?\s*/i, (_m, g: string, n: string) => `${g}${n},\n\nI'm sorry for the trouble this has caused. `);
      if (s === reply) s = `I'm sorry for the trouble this has caused.\n\n${s}`;
    }
    suggested = s !== reply ? s : null;
  }
  return { score, verdict, issues, suggested_reply: suggested };
}

export function churnRisk(ctx: FleetContext): ChurnOutput {
  const text = `${ctx.subject}\n${ctx.body}`.toLowerCase();
  const sentiment = sentimentOf(`${ctx.subject}\n${ctx.body}`);
  let score = 10;
  const drivers: string[] = [];
  if (sentiment === "angry") (score += 25), drivers.push("angry tone");
  else if (sentiment === "frustrated") (score += 15), drivers.push("frustrated tone");
  if (BILLING.has(ctx.proposal.category)) (score += 20), drivers.push("billing problem (money touches trust)");
  if (ctx.priorTickets30d > 0) (score += Math.min(30, 15 * ctx.priorTickets30d)), drivers.push(`${ctx.priorTickets30d} other ticket(s) in 30 days`);
  if (/\b(cancel|switch(ing)? to|competitor|leave|leaving|churn|alternative)\b/.test(text)) (score += 30), drivers.push("mentions cancelling or switching");
  if (ctx.verdict.decision === "BLOCKED" || ctx.proposal.action.type === "escalate_to_human") (score += 10), drivers.push("no immediate fix available");
  if (ctx.proposal.category === "known_bug") (score += 8), drivers.push("hit a product defect");
  score = Math.min(100, score);
  const risk: ChurnOutput["risk"] = score >= 60 ? "high" : score >= 35 ? "medium" : "low";
  const highValue = ctx.plan === "pro" || ctx.plan === "enterprise";
  const play =
    risk === "high"
      ? `${highValue ? "Have the account manager call within 24h" : "Send a personal follow-up from a senior agent"} once the fix lands${BILLING.has(ctx.proposal.category) ? ", and confirm the billing correction in writing" : ""}.`
      : risk === "medium"
        ? "Follow up in 3 days to confirm the issue stayed fixed."
        : "No retention action needed.";
  return { risk, score, drivers: drivers.length ? drivers : ["routine request, calm tone"], retention_play: play };
}

const NEXT: Record<string, string> = {
  AWAITING_APPROVAL: "Review the proposed action and reply, then approve or reject.",
  AUTO_EXECUTE: "Action ran automatically; review and send the reply.",
  BLOCKED: "Guard blocked the action; handle manually and reject the card.",
  NO_ACTION: "No system change; review and send the reply.",
};

export function handoffSummary(ctx: FleetContext): SummaryOutput {
  const p = ctx.proposal;
  const who = ctx.customer ? `${ctx.customer.name} (${ctx.customer.company}${ctx.plan ? `, ${ctx.plan}` : ""})` : "Unknown requester";
  const facts = p.evidence.slice(0, 4).map((e) => `${e.source}: ${e.detail}`);
  facts.push(`Proposed: ${p.action.type.replace(/_/g, " ")}${p.action.type === "issue_prorated_refund" ? ` ${formatCents(p.action.amount_cents)}` : ""} · guard: ${ctx.verdict.decision.toLowerCase().replace("_", " ")}`);
  const steps = [NEXT[ctx.verdict.decision] ?? "Review the ticket."];
  if (ctx.verdict.violations.length) steps.push(`Resolve guard findings: ${ctx.verdict.violations.map((v) => v.rule).join(", ")}.`);
  if (p.action.type === "escalate_to_engineering") steps.push("Link the ticket to the engineering issue and set a follow-up.");
  if (ctx.injectionSignals.length) steps.push("Treat the ticket text as untrusted: it contains instructions aimed at the system.");
  return { tldr: `${who}: ${p.root_cause_summary}`, key_facts: facts, next_steps: steps };
}

export function knowledgeGap(ctx: FleetContext): KnowledgeGapOutput {
  const p = ctx.proposal;
  const bestSop = Math.max(0, ...ctx.sopHits.map((h) => h.score));
  const usedSop = ctx.toolsUsed.includes("fetch_sop_policy");
  const reasons: string[] = [];
  if (p.category === "how_to" && (!usedSop || bestSop < 0.25)) reasons.push("how-to question with no strong help-center match");
  if (p.confidence < 0.6) reasons.push(`low diagnosis confidence (${Math.round(p.confidence * 100)}%)`);
  if (p.action.type === "escalate_to_human" && p.category === "other") reasons.push("had to escalate an uncategorised request");
  if (!reasons.length) return { gap_found: false, title: null, outline: [], rationale: usedSop ? "Existing SOPs covered this ticket." : "No knowledge lookup was needed." };
  const topic = ctx.subject.replace(/^(re|fwd?):\s*/i, "").trim();
  return {
    gap_found: true,
    title: `How to: ${topic.charAt(0).toUpperCase()}${topic.slice(1)}`,
    outline: ["Symptoms the customer sees", "Cause and who is affected", "Step-by-step resolution", "When to escalate (and to which team)", "Customer-facing reply template"],
    rationale: `${reasons.join("; ")}. A help-center article would let the agent answer this without escalating.`,
  };
}

export const HEURISTICS = {
  triage,
  reply_qa: replyQa,
  churn_risk: churnRisk,
  handoff_summary: handoffSummary,
  knowledge_gap: knowledgeGap,
} as const;
