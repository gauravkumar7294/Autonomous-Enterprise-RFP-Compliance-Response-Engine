/**
 * Scores a lead 0-100 against the ICP rubric. The tier is ALWAYS derived from the score by fixed
 * thresholds in code, never taken from the model, so routing stays auditable and tunable.
 */
import { config } from "../core/config.js";
import { untrusted, type StructuredLlm } from "../core/llm.js";
import { ICP_SYSTEM } from "../prompts/index.js";
import { IcpScore } from "../schemas/agents.js";
import type { EnrichmentProfile, Lead, Tier } from "../schemas/domain.js";

export function tierFor(score: number): Tier {
  if (score >= config.TIER1_MIN_SCORE) return "TIER_1_HOT";
  if (score >= config.TIER2_MIN_SCORE) return "TIER_2_WARM";
  return "TIER_3_NURTURE";
}

/** Deterministic implementation of the same rubric the prompt describes. */
export function heuristicScore(lead: Lead, p: EnrichmentProfile): IcpScore {
  const reasons: string[] = [];
  const industry = (p.industry ?? "").toLowerCase();
  let ind = 8;
  if (/software|saas|internet|fintech|financial|e-?commerce|information technology/.test(industry)) ind = 25;
  else if (/marketing|advertis|agency|consult/.test(industry)) ind = 15;
  else if (/government|education|non-?profit/.test(industry)) ind = 3;
  reasons.push(`Industry "${p.industry ?? "unknown"}" scores ${ind}/25`);

  const n = p.employeeCount;
  const size = n == null ? 8 : n >= 50 && n <= 1000 ? 25 : (n >= 20 && n < 50) || (n > 1000 && n <= 5000) ? 14 : 4;
  reasons.push(`${n ?? "Unknown"} employees scores ${size}/25`);

  const title = `${lead.title ?? ""} ${p.seniority ?? ""}`.toLowerCase();
  let sen = 6;
  if (/\b(vp|vice president|head|chief|cro|ceo|founder|c_suite|director)\b/.test(title)) sen = 25;
  else if (/\b(manager|lead|senior)\b/.test(title)) sen = 15;
  else if (/\b(coordinator|associate|intern|assistant|entry)\b/.test(title)) sen = 3;
  reasons.push(`Seniority "${lead.title ?? p.seniority ?? "unknown"}" scores ${sen}/25`);

  const stack = p.techStack.map((t) => t.toLowerCase());
  const crm = stack.some((t) => /hubspot|salesforce|pipedrive/.test(t));
  const outbound = stack.some((t) => /outreach|salesloft|apollo|lemlist|segment/.test(t));
  const tech = (crm ? 10 : 0) + (outbound ? 5 : 0);
  reasons.push(`Tech stack ${crm ? "has" : "lacks"} a CRM${outbound ? " plus outbound tooling" : ""}: ${tech}/15`);

  const news = p.recentNewsSummary.toLowerCase();
  const signals = ["raised", "series", "hiring", "launch", "expan"].filter((s) => news.includes(s)).length;
  const sig = Math.min(10, signals * 4);
  if (sig) reasons.push(`${signals} buying signal(s) in recent news: ${sig}/10`);

  const known = [p.industry, p.employeeCount, p.seniority ?? lead.title].filter((v) => v != null).length;
  return {
    score: Math.min(100, ind + size + sen + tech + sig),
    pain_point_hypothesis: p.painPoints[0] ?? "Slow, manual follow-up on new leads",
    reasons,
    confidence: known === 3 ? 0.85 : known === 2 ? 0.6 : 0.35,
  };
}

export async function scoreLead(lead: Lead, profile: EnrichmentProfile, llm: StructuredLlm | null): Promise<IcpScore & { tier: Tier; scoredBy: string }> {
  let result: IcpScore | null = null;
  let scoredBy = "heuristic";
  if (llm) {
    try {
      result = await llm.generate({
        schema: IcpScore,
        system: ICP_SYSTEM,
        user: untrusted("prospect_data", JSON.stringify({ name: lead.fullName, title: lead.title, company: lead.companyName, source: lead.source, profile }, null, 2)),
      });
      scoredBy = llm.model;
    } catch (err) {
      console.warn(JSON.stringify({ msg: "ICP scoring fell back to heuristics", error: String(err) }));
    }
  }
  result ??= heuristicScore(lead, profile);
  const score = Math.max(0, Math.min(100, Math.round(result.score)));
  return { ...result, score, tier: tierFor(score), scoredBy };
}
