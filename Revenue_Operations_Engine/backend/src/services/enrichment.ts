/**
 * Firmographics (Apollo.io People Enrichment) + live research (Perplexity Sonar). Each source fails
 * independently: a missing source lowers the data quality, it never stops the pipeline.
 */
import { config } from "../core/config.js";
import { httpJson, type Outbox } from "./http.js";

export interface Firmographics {
  title: string | null;
  seniority: string | null;
  industry: string | null;
  employeeCount: number | null;
  fundingStage: string | null;
  techStack: string[];
}
export interface NewsDigest { summary: string; citations: string[] }

export interface EnrichmentService {
  firmographics(q: { email: string; fullName: string; companyDomain: string | null; companyName: string }): Promise<Firmographics | null>;
  news(q: { companyName: string; companyDomain: string | null }): Promise<NewsDigest | null>;
}

export class LiveEnrichment implements EnrichmentService {
  async firmographics(q: { email: string; fullName: string; companyDomain: string | null; companyName: string }): Promise<Firmographics | null> {
    if (!config.APOLLO_API_KEY) return null;
    const res = await httpJson<any>("https://api.apollo.io/api/v1/people/match", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": config.APOLLO_API_KEY, "cache-control": "no-cache" },
      body: JSON.stringify({ email: q.email, name: q.fullName, domain: q.companyDomain ?? undefined, organization_name: q.companyName }),
    });
    const p = res.person;
    if (!p) return null;
    const org = p.organization ?? {};
    return {
      title: p.title ?? null,
      seniority: p.seniority ?? null,
      industry: org.industry ?? null,
      employeeCount: org.estimated_num_employees ?? null,
      fundingStage: org.latest_funding_stage ?? null,
      techStack: (org.current_technologies ?? []).map((t: any) => t.name).filter(Boolean).slice(0, 25),
    };
  }

  async news(q: { companyName: string; companyDomain: string | null }): Promise<NewsDigest | null> {
    if (!config.PERPLEXITY_API_KEY) return null;
    const res = await httpJson<any>("https://api.perplexity.ai/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.PERPLEXITY_API_KEY}` },
      timeoutMs: 30_000,
      body: JSON.stringify({
        model: "sonar",
        messages: [
          { role: "system", content: "You are a concise B2B research assistant. Answer in at most 5 bullet points with dates." },
          { role: "user", content: `What has ${q.companyName}${q.companyDomain ? ` (${q.companyDomain})` : ""} announced in the last 6 months: funding, product launches, hiring, leadership changes, expansion? Include notable posts by its leaders.` },
        ],
      }),
    });
    const summary = res.choices?.[0]?.message?.content;
    return summary ? { summary, citations: res.citations ?? [] } : null;
  }
}

/** Deterministic fixtures keyed by company domain, so the demo shows all three tiers. */
const FIXTURES: Record<string, { firmo: Firmographics; news: string }> = {
  "acmecloud.io": {
    firmo: { title: "VP of Sales", seniority: "vp", industry: "Computer Software", employeeCount: 240, fundingStage: "Series B", techStack: ["HubSpot", "Outreach", "Segment", "Slack", "AWS"] },
    news: "- Nov 2026: AcmeCloud raised a $40M Series B to expand into EMEA.\n- Oct 2026: Hiring 12 SDRs and 4 AEs across London and Austin.\n- Sep 2026: Launched AcmeCloud Insights, an analytics add-on.",
  },
  "brightledger.com": {
    firmo: { title: "Revenue Operations Manager", seniority: "manager", industry: "Financial Services", employeeCount: 85, fundingStage: "Seed", techStack: ["Pipedrive", "Gmail", "Zapier"] },
    news: "- Aug 2026: BrightLedger launched an invoicing API for SMB accountants.",
  },
  "cityparks.gov": {
    firmo: { title: "Program Coordinator", seniority: "entry", industry: "Government Administration", employeeCount: 9000, fundingStage: null, techStack: ["Microsoft 365"] },
    news: "",
  },
};

export class MockEnrichment implements EnrichmentService {
  constructor(private outbox: Outbox) {}
  async firmographics(q: { email: string; companyDomain: string | null }) {
    const domain = q.companyDomain ?? q.email.split("@")[1] ?? "";
    this.outbox.record("apollo", "people.match", { email: q.email, domain });
    return FIXTURES[domain]?.firmo ?? { title: null, seniority: null, industry: null, employeeCount: null, fundingStage: null, techStack: [] };
  }
  async news(q: { companyName: string; companyDomain: string | null }) {
    this.outbox.record("perplexity", "sonar.search", { company: q.companyName });
    const n = FIXTURES[q.companyDomain ?? ""]?.news;
    return n ? { summary: n, citations: [`https://news.example.com/${q.companyDomain}`] } : null;
  }
}
