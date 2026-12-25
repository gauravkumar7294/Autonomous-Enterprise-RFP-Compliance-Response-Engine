/** Merges Apollo firmographics + Perplexity news into one research profile, then synthesises pain points. */
import { untrusted, type StructuredLlm } from "../core/llm.js";
import { ENRICHMENT_SYSTEM } from "../prompts/index.js";
import { EnrichmentSynthesis } from "../schemas/agents.js";
import type { EnrichmentProfile, Lead } from "../schemas/domain.js";
import type { EnrichmentService, Firmographics, NewsDigest } from "../services/enrichment.js";

const settle = async <T>(p: Promise<T>): Promise<T | null> => p.catch((err) => {
  console.warn(JSON.stringify({ msg: "enrichment source failed", error: err instanceof Error ? err.message : String(err) }));
  return null;
});

function heuristicPainPoints(f: Firmographics | null, news: NewsDigest | null): string[] {
  const pains: string[] = [];
  const stack = (f?.techStack ?? []).map((t) => t.toLowerCase());
  if (news && /hiring|sdr|account executive|\bae\b/i.test(news.summary)) pains.push("Ramping new reps quickly while keeping outreach personalised at scale");
  if (news && /raised|series|funding/i.test(news.summary)) pains.push("Post-funding pressure to grow pipeline fast without adding RevOps headcount");
  if (news && /expan|emea|apac|new market/i.test(news.summary)) pains.push("Covering new regions and time zones without losing lead response speed");
  if (stack.some((t) => /hubspot|salesforce|pipedrive/.test(t))) pains.push("CRM data going stale because reps update deal stages by hand");
  if (stack.includes("zapier")) pains.push("Brittle no-code automations that break as the sales process grows");
  if (pains.length === 0) pains.push("Slow follow-up on inbound leads", "Manual lead research before every outreach");
  return pains.slice(0, 4);
}

export async function enrichLead(lead: Lead, source: EnrichmentService, llm: StructuredLlm | null): Promise<EnrichmentProfile> {
  const [firmo, news] = await Promise.all([
    settle(source.firmographics({ email: lead.email, fullName: lead.fullName, companyDomain: lead.companyDomain, companyName: lead.companyName })),
    settle(source.news({ companyName: lead.companyName, companyDomain: lead.companyDomain })),
  ]);

  const base: EnrichmentProfile = {
    leadId: lead.id,
    industry: firmo?.industry ?? null,
    employeeCount: firmo?.employeeCount ?? null,
    fundingStage: firmo?.fundingStage ?? null,
    seniority: firmo?.seniority ?? null,
    techStack: firmo?.techStack ?? [],
    recentNewsSummary: news?.summary ?? "",
    painPoints: heuristicPainPoints(firmo, news),
    sources: [...(firmo ? ["apollo"] : []), ...(news ? ["perplexity", ...news.citations] : [])],
  };
  if (!llm || (!firmo?.industry && !news)) return base;

  try {
    const out = await llm.generate({
      schema: EnrichmentSynthesis,
      system: ENRICHMENT_SYSTEM,
      user: untrusted("prospect_data", JSON.stringify({ person: { name: lead.fullName, title: firmo?.title ?? lead.title }, company: lead.companyName, firmographics: firmo, news: news?.summary ?? null }, null, 2)),
    });
    return { ...base, recentNewsSummary: out.recent_news_summary || base.recentNewsSummary, painPoints: out.pain_points.slice(0, 4) };
  } catch (err) {
    console.warn(JSON.stringify({ msg: "enrichment synthesis fell back to heuristics", error: String(err) }));
    return base;
  }
}
