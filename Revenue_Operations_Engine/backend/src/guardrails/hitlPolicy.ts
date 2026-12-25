/**
 * Decides whether a reply may be sent automatically or must wait for a human. Deterministic
 * keyword rules run alongside the classifier's own needs_human flag and confidence, so a
 * model that is confidently wrong about an enterprise-pricing question still gets caught.
 */
import { config } from "../core/config.js";
import type { Intent } from "../schemas/domain.js";

const SENSITIVE: Array<[RegExp, string]> = [
  [/\b(enterprise|custom|volume|bulk)\s+(pricing|price|quote|plan|deal|contract)\b/i, "custom or enterprise pricing request"],
  [/\b(discount|cheaper|lower (the )?price|negotiat|price match)/i, "discount or negotiation"],
  [/\b(contract|msa|dpa|nda|sla|legal|lawyer|terms (and|&) conditions|liabilit|indemn)/i, "legal or contract terms"],
  [/\b(soc ?2|gdpr|hipaa|security (review|questionnaire)|pen ?test|iso ?27001)\b/i, "security or compliance review"],
  [/\b(scam|spam|harass|report you|angry|furious|ridiculous|wtf|annoy|how did you get my)/i, "frustrated or hostile prospect"],
  [/\b(confus|don'?t understand|what is this|who are you)\b/i, "confused prospect"],
];

export interface HitlDecision { requiresHuman: boolean; reasons: string[] }

export function evaluateHitl(text: string, c: { intent: Intent; confidence: number; needsHuman: boolean; reason?: string | null }): HitlDecision {
  const reasons: string[] = [];
  for (const [re, why] of SENSITIVE) if (re.test(text)) reasons.push(why);
  if (c.needsHuman) reasons.push(`classifier: ${c.reason || "flagged for review"}`);
  if (c.confidence < config.HITL_CONFIDENCE_THRESHOLD) reasons.push(`low classification confidence (${c.confidence.toFixed(2)} < ${config.HITL_CONFIDENCE_THRESHOLD})`);
  return { requiresHuman: reasons.length > 0, reasons: [...new Set(reasons)] };
}
