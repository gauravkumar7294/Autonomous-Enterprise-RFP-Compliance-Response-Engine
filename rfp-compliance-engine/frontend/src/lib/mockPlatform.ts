/**
 * Demo-mode data and routes for the answer library, collaboration, Go/No-Go,
 * Trust Center and analytics. Mirrors backend/src/api/platform.ts + publicTrust.ts.
 */
import type {
  Analytics,
  GoNoGo,
  GoNoGoResponse,
  LibraryEntry,
  LibraryStats,
  Outcome,
  Question,
  QuestionComment,
  TrustDocument,
  TrustProfile,
  TrustRequest,
} from "./api";
import type { DemoState } from "./mockData";

export interface PlatformState {
  library: LibraryEntry[];
  comments: Record<string, QuestionComment[]>;
  goNoGo: Record<string, GoNoGoResponse>;
  deals: Record<string, { deal_value: number | null; outcome: Outcome | null }>;
  trust: { profile: TrustProfile; documents: TrustDocument[]; requests: TrustRequest[]; downloads: number };
}

const day = 864e5;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * day).toISOString();
const date = (offsetDays: number) => iso(offsetDays).slice(0, 10);

function entry(i: number, question: string, answer: string, category: string, owner: string, usage: number, dueIn: number, source: string | null, tags: string[] = []): LibraryEntry {
  return {
    id: `lib-${i}`, question, answer, category, tags, owner, status: "APPROVED", review_due: date(dueIn), usage_count: usage,
    last_used_at: usage ? iso(-(i % 9) - 1) : null, source_project: source, created_by: owner, created_at: iso(-120 + i * 3),
    updated_at: iso(-30 + i), stale: dueIn < 0,
  };
}

export function initialPlatform(): PlatformState {
  const library: LibraryEntry[] = [
    entry(1, "Is customer data encrypted at rest? If yes, specify the algorithm.", "Yes. All customer data is encrypted at rest using AES-256 with keys managed in AWS KMS. Keys rotate automatically every 365 days.", "Encryption", "priya.n@northwind.io", 41, 120, "Globex Corporation", ["aes-256", "kms"]),
    entry(2, "Which TLS versions are supported for data in transit?", "TLS 1.2 or higher on every public endpoint. TLS 1.0 and 1.1 are disabled.", "Encryption", "priya.n@northwind.io", 38, 98, "Initech", ["tls"]),
    entry(3, "Do you hold a current SOC 2 Type II report?", "Yes. Our most recent SOC 2 Type II report covers Security, Availability and Confidentiality for March 2025 – February 2026 and is available under NDA from our Trust Center.", "Compliance", "j.okafor@northwind.io", 57, 64, "Vandelay Industries", ["soc2"]),
    entry(4, "Are you ISO/IEC 27001 certified?", "Yes. Northwind Analytics is certified to ISO/IEC 27001:2022 (certificate valid until April 2028). The certificate is published on our Trust Center.", "Compliance", "j.okafor@northwind.io", 33, 150, "Initech", ["iso27001"]),
    entry(5, "Is multi-factor authentication enforced for all workforce access?", "Yes. Phishing-resistant MFA (FIDO2 security keys) is enforced through our identity provider for all workforce access to production and corporate systems.", "Access control", "marcus.l@northwind.io", 29, 40, "Soylent Foods", ["mfa", "sso"]),
    entry(6, "How long after contract termination is customer data deleted?", "Customer data is deleted from production systems within 30 days of termination and purged from backups within 90 days. A certificate of deletion is available on request.", "Retention", "priya.n@northwind.io", 22, -12, "Globex Corporation", ["deletion"]),
    entry(7, "What is your Recovery Time Objective (RTO) and Recovery Point Objective (RPO)?", "RTO of 4 hours and RPO of 15 minutes for the production platform, with cross-region replication and semi-annual failover tests.", "Resilience", "marcus.l@northwind.io", 18, 21, "Vandelay Industries", ["bcdr"]),
    entry(8, "Do you perform annual third-party penetration testing?", "Yes. An independent CREST-accredited firm performs an application and infrastructure penetration test at least annually. Executive summaries are available under NDA.", "Testing", "j.okafor@northwind.io", 26, -3, "Initech", ["pentest"]),
    entry(9, "Where is customer data hosted?", "Customer data is hosted in AWS us-east-1 (US customers) or eu-west-1 (EU customers). Customers choose the region at onboarding and data does not leave it.", "Privacy", "priya.n@northwind.io", 35, 180, "Soylent Foods", ["residency"]),
    entry(10, "Do you use customer data to train AI models?", "No. Customer data is never used to train or fine-tune AI models, ours or third parties'. AI features run on zero-retention API agreements.", "AI governance", "priya.n@northwind.io", 14, 200, null, ["ai"]),
    entry(11, "How quickly do you notify customers of a security incident?", "We notify affected customers without undue delay and within 48 hours of confirming a security incident that affects their data, as committed in our DPA.", "Incident response", "marcus.l@northwind.io", 19, 75, "Globex Corporation", ["breach"]),
    entry(12, "Do employees complete security awareness training?", "Yes. All employees complete security awareness training at hire and annually, plus quarterly phishing simulations. Completion is tracked at 100%.", "People", "j.okafor@northwind.io", 12, -40, "Vandelay Industries", ["training"]),
  ];
  library[11]!.status = "NEEDS_REVIEW";

  const profile: TrustProfile = {
    published: true,
    company_name: "Northwind Analytics",
    tagline: "Security, privacy and reliability are built into everything we ship.",
    overview:
      "Northwind Analytics protects the data of more than 1,200 companies. Our security program is independently audited every year, runs on hardened AWS infrastructure in the US and EU, and is overseen by a dedicated security team that reports to the CEO.",
    contact_email: "security@northwind.example",
    certifications: [
      { name: "SOC 2 Type II", status: "CERTIFIED", detail: "Security, Availability, Confidentiality · audited annually" },
      { name: "ISO/IEC 27001:2022", status: "CERTIFIED", detail: "Certificate valid until April 2028" },
      { name: "GDPR", status: "COMPLIANT", detail: "EU data residency and DPA with SCCs" },
      { name: "HIPAA", status: "COMPLIANT", detail: "BAA available on Enterprise plans" },
      { name: "ISO/IEC 42001", status: "IN_PROGRESS", detail: "AI management system · audit Q2 2027" },
      { name: "CSA STAR Level 1", status: "COMPLIANT", detail: "CAIQ v4 self-assessment published" },
    ],
    controls: [
      { area: "Data security", items: ["AES-256 encryption at rest", "TLS 1.2+ in transit", "Customer-managed keys (BYOK)", "Region-locked data residency"] },
      { area: "Identity & access", items: ["SSO with SAML 2.0 / OIDC", "Phishing-resistant MFA for staff", "Quarterly access reviews", "Just-in-time production access"] },
      { area: "Application security", items: ["Annual third-party penetration test", "SAST & dependency scanning in CI", "Bug bounty program", "Secure SDLC with peer review"] },
      { area: "Infrastructure", items: ["Hardened, immutable infrastructure", "24/7 monitoring and alerting", "Network segmentation", "DDoS protection"] },
      { area: "Resilience", items: ["RTO 4h / RPO 15m", "Multi-AZ deployment", "Encrypted daily backups", "Semi-annual failover tests"] },
      { area: "Privacy & AI", items: ["No training on customer data", "Zero-retention AI providers", "Subprocessor notice 30 days ahead", "DPA with SCCs"] },
    ],
    subprocessors: [
      { name: "Amazon Web Services", purpose: "Cloud hosting and storage", location: "United States, Ireland" },
      { name: "Cloudflare", purpose: "CDN and DDoS protection", location: "Global" },
      { name: "Datadog", purpose: "Infrastructure monitoring", location: "United States" },
      { name: "Anthropic", purpose: "AI features (zero data retention)", location: "United States" },
      { name: "Stripe", purpose: "Billing", location: "United States" },
      { name: "Zendesk", purpose: "Customer support", location: "United States, Ireland" },
    ],
    faqs: [
      { q: "Can we get a copy of your SOC 2 report?", a: "Yes. Request access below, accept our NDA, and you'll get a download link once our team approves it, usually within one business day." },
      { q: "Do you use our data to train AI models?", a: "No. Customer data is never used to train or fine-tune models. AI features run on providers contractually bound to zero data retention." },
      { q: "Where is our data stored?", a: "In AWS us-east-1 or eu-west-1, chosen at onboarding. Data stays in the region you choose." },
      { q: "How do you handle security incidents?", a: "Our documented incident response plan is tested twice a year. Affected customers are notified within 48 hours of confirmation." },
    ],
    highlights: [
      { value: "99.98%", label: "Platform uptime, last 12 months" },
      { value: "< 48h", label: "Customer breach notification" },
      { value: "0", label: "Critical pentest findings open" },
      { value: "100%", label: "Staff security training completion" },
    ],
    updates: [
      { date: date(-9), title: "SOC 2 Type II report for 2026 published", body: "Our latest report covers March 2025 to February 2026 with an unqualified opinion. Request it from this page." },
      { date: date(-34), title: "New subprocessor: Anthropic", body: "Added to power AI features under a zero-data-retention agreement. Customers were notified 30 days in advance." },
      { date: date(-71), title: "Annual penetration test completed", body: "An independent CREST-accredited firm tested our application and infrastructure. No critical or high findings remain open." },
      { date: date(-140), title: "ISO/IEC 42001 audit scheduled", body: "We've started certification of our AI management system, with the stage-two audit planned for Q2 2027." },
    ],
    disclosure:
      "We welcome reports from security researchers. Email a description, steps to reproduce and the affected URL to our security contact. We acknowledge reports within 2 business days, keep you updated while we fix the issue, and won't pursue legal action for good-faith research that avoids privacy violations and service disruption.",
    updated_at: iso(-2),
  };
  const documents: TrustDocument[] = [
    { id: "td-soc2", doc_id: "doc-soc2", title: "SOC 2 Type II Report 2026", description: "Independent auditor's report on Security, Availability and Confidentiality.", category: "Compliance reports", access: "NDA", sort: 0, expires_at: "2027-02-28", expired: false },
    { id: "td-iso", doc_id: "doc-iso", title: "ISO/IEC 27001:2022 Certificate", description: "Certificate of registration issued by our accredited certification body.", category: "Compliance reports", access: "PUBLIC", sort: 1, expires_at: "2028-04-11", expired: false },
    { id: "td-isp", doc_id: "doc-isp", title: "Information Security Policy", description: "Our top-level security policy, approved by leadership.", category: "Policies", access: "PUBLIC", sort: 2, expires_at: "2027-06-01", expired: false },
    { id: "td-bcp", doc_id: "doc-bcp", title: "Business Continuity & DR Plan", description: "How we keep the platform available and recover from disasters.", category: "Policies", access: "NDA", sort: 3, expires_at: "2027-01-31", expired: false },
    { id: "td-dpa", doc_id: "doc-dpa", title: "Data Processing Addendum", description: "Standard DPA including EU Standard Contractual Clauses.", category: "Legal & privacy", access: "PUBLIC", sort: 4, expires_at: null, expired: false },
    { id: "td-arch", doc_id: "doc-arch", title: "Platform Architecture Overview", description: "Network, data flow and tenancy design.", category: "Policies", access: "NDA", sort: 5, expires_at: null, expired: false },
  ];
  const requests: TrustRequest[] = [
    { id: "tr-1", name: "Alicia Romero", email: "a.romero@acme-health.example", company: "Acme Health", reason: "Vendor security review for a 3-year analytics contract.", nda_accepted: true, status: "PENDING", expires_at: null, decided_by: null, decided_at: null, created_at: iso(-0.2) },
    { id: "tr-2", name: "Ken Watanabe", email: "kwatanabe@stellarbank.example", company: "Stellar Bank", reason: "Third-party risk assessment (TPRM) annual refresh.", nda_accepted: true, status: "PENDING", expires_at: null, decided_by: null, decided_at: null, created_at: iso(-1.1) },
    { id: "tr-3", name: "Fatima Zahra", email: "fz@orbitlogistics.example", company: "Orbit Logistics", reason: "Procurement due diligence.", nda_accepted: true, status: "APPROVED", expires_at: iso(26), decided_by: "priya.n@northwind.io", decided_at: iso(-4), created_at: iso(-4.3) },
    { id: "tr-4", name: "Tom Becker", email: "tom@unknown-mail.example", company: "Freelance", reason: "", nda_accepted: true, status: "DENIED", expires_at: null, decided_by: "priya.n@northwind.io", decided_at: iso(-6), created_at: iso(-6.5) },
  ];
  const comments: Record<string, QuestionComment[]> = {};
  const goNoGo: Record<string, GoNoGoResponse> = {
    initech: {
      generated_at: iso(-3),
      result: {
        recommendation: "GO", score: 86,
        summary: "The knowledge base answers almost every question with cited evidence, and no answer commits Northwind to anything outside its standard terms.",
        factors: [
          { factor: "Evidence coverage", assessment: "39 of 42 answers cite current SOC 2, ISO and policy sources.", impact: "positive" },
          { factor: "Contractual commitments", assessment: "No requests beyond the standard DPA.", impact: "positive" },
          { factor: "Effort remaining", assessment: "Fully reviewed; ready to submit.", impact: "positive" },
          { factor: "Deal fit", assessment: "Mid-market, standard security bar.", impact: "neutral" },
        ],
        conditions: [],
      },
    },
  };
  const deals: PlatformState["deals"] = {
    globex: { deal_value: 240000, outcome: null },
    umbrella: { deal_value: 410000, outcome: null },
    initech: { deal_value: 96000, outcome: "WON" },
    soylent: { deal_value: 180000, outcome: null },
    vandelay: { deal_value: 152000, outcome: "WON" },
    hooli: { deal_value: 320000, outcome: null },
  };
  return { library, comments, goNoGo, deals, trust: { profile, documents, requests, downloads: 37 } };
}

// ---------------------------------------------------------------- helpers

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
function similarity(a: string, b: string) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  A.forEach((w) => B.has(w) && hit++);
  return hit / Math.sqrt(A.size * B.size);
}
const isStale = (e: LibraryEntry) => !!e.review_due && e.review_due < new Date().toISOString().slice(0, 10);
const refresh = (e: LibraryEntry) => ({ ...e, stale: isStale(e) });

function allQuestions(s: DemoState): (Question & { project_id: string })[] {
  return Object.entries(s.questions).flatMap(([pid, qs]) => qs.map((q) => ({ ...q, project_id: pid })));
}

/** Called by the demo review handler after a human approves or edits an answer. */
export function captureToLibrary(p: PlatformState, s: DemoState, q: Question, projectId: string, actor: string) {
  if (!s.settings.auto_capture_library || !q.final_answer) return;
  const key = q.question_text.trim().toLowerCase();
  const existing = p.library.find((e) => e.question.trim().toLowerCase() === key);
  const due = date(s.settings.library_review_days);
  const client = s.projects.find((x) => x.id === projectId)?.client_name ?? null;
  if (existing) Object.assign(existing, { answer: q.final_answer, status: "APPROVED", review_due: due, source_project: client, updated_at: iso(0), stale: false });
  else
    p.library.unshift({
      id: `lib-${Date.now().toString(36)}`, question: q.question_text, answer: q.final_answer, category: q.category ?? "General", tags: [],
      owner: actor, status: "APPROVED", review_due: due, usage_count: 0, last_used_at: null, source_project: client, created_by: actor,
      created_at: iso(0), updated_at: iso(0), stale: false,
    });
}

export class NotHandled {}
export const NOT_HANDLED = new NotHandled();

type Fail = (msg: string, status?: number) => never;

// ---------------------------------------------------------------- routes

export function platformRoute(
  s: DemoState,
  p: PlatformState,
  path: string,
  method: string,
  json: Record<string, unknown>,
  me: string,
  fail: Fail,
): unknown {
  const [pathname, qs = ""] = path.split("?");
  const query = new URLSearchParams(qs);
  let m: RegExpMatchArray | null;

  // ---- library
  if (pathname === "/library" && method === "GET") {
    const q = query.get("q")?.toLowerCase().trim();
    const status = query.get("status");
    const category = query.get("category");
    return p.library
      .map(refresh)
      .filter((e) => (status === "STALE" ? e.stale && e.status !== "ARCHIVED" : status ? e.status === status : e.status !== "ARCHIVED"))
      .filter((e) => !category || e.category === category)
      .filter((e) => !q || e.question.toLowerCase().includes(q) || e.answer.toLowerCase().includes(q) || e.tags.some((t) => t.includes(q)))
      .sort((a, b) => b.usage_count - a.usage_count);
  }
  if (pathname === "/library/stats") {
    const live = p.library.map(refresh).filter((e) => e.status !== "ARCHIVED");
    return { total: live.length, stale: live.filter((e) => e.stale).length, needs_review: live.filter((e) => e.status === "NEEDS_REVIEW").length, reuse: live.reduce((a, e) => a + e.usage_count, 0) } satisfies LibraryStats;
  }
  if (pathname === "/library/match") {
    const q = query.get("q") ?? "";
    return p.library
      .filter((e) => e.status === "APPROVED")
      .map((e) => ({ ...refresh(e), rank: similarity(q, e.question) }))
      .filter((e) => e.rank > 0.25)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 3);
  }
  if (pathname === "/library" && method === "POST") {
    const e: LibraryEntry = {
      id: `lib-${Date.now().toString(36)}`, question: String(json.question ?? ""), answer: String(json.answer ?? ""), category: String(json.category || "General"),
      tags: (json.tags as string[]) ?? [], owner: (json.owner as string) || me, status: (json.status as LibraryEntry["status"]) ?? "APPROVED",
      review_due: (json.review_due as string) ?? date(s.settings.library_review_days), usage_count: 0, last_used_at: null, source_project: null,
      created_by: me, created_at: iso(0), updated_at: iso(0), stale: false,
    };
    if (e.question.length < 3 || !e.answer) fail("Question and answer are required");
    p.library.unshift(e);
    return e;
  }
  if ((m = pathname!.match(/^\/library\/([^/]+)(?:\/(verify|use))?$/))) {
    const e = p.library.find((x) => x.id === m![1]);
    if (!e) fail("Library entry not found", 404);
    if (method === "DELETE") {
      p.library = p.library.filter((x) => x.id !== e!.id);
      return undefined;
    }
    if (m[2] === "verify") Object.assign(e!, { status: "APPROVED", review_due: date(s.settings.library_review_days) });
    else if (m[2] === "use") Object.assign(e!, { usage_count: e!.usage_count + 1, last_used_at: iso(0) });
    else Object.assign(e!, Object.fromEntries(Object.entries(json).filter(([, v]) => v !== undefined)));
    e!.updated_at = iso(0);
    return refresh(e!);
  }

  // ---- collaboration
  if (pathname === "/people") return s.users.filter((u) => u.active).map(({ email, name, role }) => ({ email, name, role }));
  if ((m = pathname!.match(/^\/questions\/([^/]+)\/(assign|comments)$/))) {
    const qid = m[1]!;
    const q = Object.values(s.questions).flat().find((x) => x.id === qid);
    if (!q) fail("Question not found", 404);
    if (m[2] === "assign") {
      q!.assignee = (json.assignee as string) || null;
      return q;
    }
    if (method === "GET") return p.comments[qid] ?? [];
    const body = String(json.body ?? "").trim();
    if (!body) fail("Comment can't be empty");
    const c: QuestionComment = { id: crypto.randomUUID(), question_id: qid, author: me, body, created_at: iso(0) };
    (p.comments[qid] ??= []).push(c);
    return c;
  }
  if (pathname === "/me/queue") {
    return allQuestions(s)
      .filter((q) => q.assignee === me && (q.review_status === "PENDING_SME" || q.review_status === "FAILED"))
      .map((q) => ({ id: q.id, question_text: q.question_text, review_status: q.review_status, project_id: q.project_id, client_name: s.projects.find((x) => x.id === q.project_id)?.client_name }));
  }

  // ---- deal tracking & go/no-go
  if ((m = pathname!.match(/^\/rfps\/([^/]+)$/)) && method === "PATCH") {
    const proj = s.projects.find((x) => x.id === m![1]);
    if (!proj) fail("Project not found", 404);
    const d = (p.deals[proj!.id] ??= { deal_value: null, outcome: null });
    if (json.due_at !== undefined) proj!.due_at = json.due_at ? new Date(String(json.due_at)).toISOString() : proj!.due_at;
    if (json.deal_value !== undefined) d.deal_value = json.deal_value as number | null;
    if (json.outcome !== undefined) d.outcome = json.outcome as Outcome | null;
    return { id: proj!.id, due_at: proj!.due_at, ...d };
  }
  if ((m = pathname!.match(/^\/rfps\/([^/]+)\/go-no-go$/))) {
    const pid = m[1]!;
    if (method === "GET") return p.goNoGo[pid] ?? { result: null, generated_at: null };
    const qsList = s.questions[pid] ?? [];
    if (!qsList.length) fail("No questions to analyse yet");
    const n = (st: string[]) => qsList.filter((q) => st.includes(q.review_status)).length;
    const auto = n(["AUTO_APPROVED"]), done = n(["APPROVED", "EDITED"]), open = n(["PENDING_SME", "FAILED"]);
    const coverage = (auto + done) / qsList.length;
    const score = Math.round(Math.max(5, Math.min(97, coverage * 85 + (open === 0 ? 12 : 0) - open * 1.2)));
    const openCats = [...new Set(qsList.filter((q) => q.review_status === "PENDING_SME" || q.review_status === "FAILED").map((q) => q.category ?? "General"))];
    const result: GoNoGo = {
      recommendation: score >= 75 ? "GO" : score >= 45 ? "GO_WITH_CONDITIONS" : "NO_GO",
      score,
      summary:
        score >= 75
          ? `Evidence covers ${Math.round(coverage * 100)}% of the questionnaire and nothing open looks blocking. Worth bidding.`
          : `The knowledge base covers ${Math.round(coverage * 100)}% of the questionnaire. ${open} open questions, mostly ${openCats.slice(0, 2).join(" and ") || "general"}, need an expert before this is safe to submit.`,
      factors: [
        { factor: "Evidence coverage", assessment: `${auto + done} of ${qsList.length} answers are backed by cited, current sources.`, impact: coverage > 0.8 ? "positive" : coverage > 0.6 ? "neutral" : "negative" },
        { factor: "Open questions", assessment: open ? `${open} rows need SME input (${openCats.join(", ")}).` : "Nothing waiting on experts.", impact: open > 8 ? "negative" : open ? "neutral" : "positive" },
        { factor: "Contractual commitments", assessment: openCats.includes("Legal") ? "Client asks for terms beyond the standard DPA." : "No non-standard commitments detected.", impact: openCats.includes("Legal") ? "negative" : "positive" },
        { factor: "Deal value", assessment: p.deals[pid]?.deal_value ? `$${(p.deals[pid]!.deal_value! / 1000).toFixed(0)}k opportunity.` : "Deal value not set.", impact: "neutral" },
      ],
      conditions: open ? openCats.slice(0, 3).map((c) => `Get an SME-approved answer for the open ${c} questions`) : [],
    };
    return (p.goNoGo[pid] = { result, generated_at: iso(0) });
  }

  // ---- trust center admin
  if (pathname === "/trust/admin") {
    return {
      profile: p.trust.profile,
      documents: p.trust.documents,
      requests: [...p.trust.requests].sort((a, b) => Number(b.status === "PENDING") - Number(a.status === "PENDING") || b.created_at.localeCompare(a.created_at)),
      stats: { pending: p.trust.requests.filter((r) => r.status === "PENDING").length, approved: p.trust.requests.filter((r) => r.status === "APPROVED").length, downloads: p.trust.downloads },
      downloads: p.trust.documents
        .map((d, i) => ({ id: d.id, title: d.title, downloads: d.access === "PUBLIC" ? 14 - i * 2 : 9 - i }))
        .map((d) => ({ ...d, downloads: Math.max(0, d.downloads) }))
        .sort((a, b) => b.downloads - a.downloads),
    };
  }
  if (pathname === "/trust/profile" && method === "PUT") {
    p.trust.profile = { ...p.trust.profile, ...(json as Partial<TrustProfile>), updated_at: iso(0) };
    return p.trust.profile;
  }
  if (pathname === "/trust/documents" && method === "POST") {
    const doc = s.docs.find((d) => d.id === json.doc_id);
    if (!doc) fail("Knowledge document not found", 404);
    const existing = p.trust.documents.find((d) => d.doc_id === doc!.id);
    const access = json.access === "PUBLIC" ? "PUBLIC" : "NDA";
    if (existing) Object.assign(existing, { access });
    else
      p.trust.documents.push({
        id: `td-${Date.now().toString(36)}`, doc_id: doc!.id, title: String(json.title || doc!.title), description: String(json.description ?? ""),
        category: ["SOC2", "ISO27001"].includes(doc!.doc_type) ? "Compliance reports" : doc!.doc_type === "DPA" ? "Legal & privacy" : "Policies",
        access, sort: p.trust.documents.length, expires_at: doc!.expires_at, expired: doc!.expired,
      });
    return { ok: true };
  }
  if ((m = pathname!.match(/^\/trust\/documents\/([^/]+)$/)) && method === "DELETE") {
    p.trust.documents = p.trust.documents.filter((d) => d.id !== m![1]);
    return undefined;
  }
  if ((m = pathname!.match(/^\/trust\/requests\/([^/]+)\/(approve|deny)$/))) {
    const r = p.trust.requests.find((x) => x.id === m![1]);
    if (!r) fail("Request not found", 404);
    const approve = m[2] === "approve";
    Object.assign(r!, { status: approve ? "APPROVED" : "DENIED", decided_by: me, decided_at: iso(0), expires_at: approve ? iso(30) : null });
    return { token: approve ? `demo-${Math.random().toString(36).slice(2, 10)}` : null, email: r!.email, expires_in_days: approve ? 30 : null };
  }

  // ---- public trust center
  if (pathname === "/public/trust") {
    if (!p.trust.profile.published) fail("Trust Center is not published", 404);
    return { profile: p.trust.profile, documents: p.trust.documents.filter((d) => !d.expired).map(({ id, title, description, category, access }) => ({ id, title, description, category, access })) };
  }
  if (pathname === "/public/trust/requests" && method === "POST") {
    if (!json.nda_accepted) fail("Please accept the NDA to request access");
    const email = String(json.email ?? "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail("Enter a valid work email");
    if (!String(json.name ?? "").trim() || !String(json.company ?? "").trim()) fail("Name and company are required");
    const dup = p.trust.requests.find((r) => r.email === email && r.status === "PENDING");
    if (dup) return { id: dup.id, status: "PENDING" };
    const r: TrustRequest = { id: `tr-${Date.now().toString(36)}`, name: String(json.name), email, company: String(json.company), reason: String(json.reason ?? ""), nda_accepted: true, status: "PENDING", expires_at: null, decided_by: null, decided_at: null, created_at: iso(0) };
    p.trust.requests.unshift(r);
    s.activity.unshift({ id: crypto.randomUUID(), at: iso(0), actor: r.name, action: "requested Trust Center access for", target: r.company });
    return { id: r.id, status: "PENDING" };
  }

  // ---- analytics
  if (pathname === "/analytics") return analytics(s, p);
  if (pathname === "/integrations")
    return { llm: { enabled: true, provider: "anthropic" }, embeddings: { enabled: true }, slack: { enabled: true, channel: "#security-reviews" }, otp: { provider: "console" }, auth: { enabled: false } };

  // ---- activity feed (supports ?project=&limit=)
  if (pathname === "/activity") {
    const project = query.get("project");
    const limit = Number(query.get("limit") ?? 12);
    return s.activity.filter((a) => !project || a.project_id === project).slice(0, limit);
  }

  return NOT_HANDLED;
}

const MANUAL_MINUTES = 12;
function analytics(s: DemoState, p: PlatformState): Analytics {
  const qs = allQuestions(s);
  const auto = qs.filter((q) => q.review_status === "AUTO_APPROVED").length;
  const human = qs.filter((q) => q.review_status === "APPROVED" || q.review_status === "EDITED").length;
  const open = qs.length - auto - human;
  const outcomes = Object.values(p.deals);
  const won = outcomes.filter((d) => d.outcome === "WON").length;
  const lost = outcomes.filter((d) => d.outcome === "LOST").length;
  // Six months of history: the current month is live data, earlier months are seeded trend data.
  const now = new Date();
  const history = [
    { questions: 214, auto: 131 }, { questions: 288, auto: 189 }, { questions: 342, auto: 238 },
    { questions: 401, auto: 296 }, { questions: 466, auto: 361 },
  ];
  const monthly = history.map((h, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    return { month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, ...h, projects: Math.round(h.questions / 38) };
  });
  monthly.push({ month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`, questions: qs.length, auto, projects: s.projects.length });
  const cats = new Map<string, { total: number; auto: number; conf: number[] }>();
  qs.forEach((q) => {
    const c = cats.get(q.category ?? "General") ?? { total: 0, auto: 0, conf: [] };
    c.total++;
    if (q.review_status === "AUTO_APPROVED") c.auto++;
    if (q.confidence_score != null) c.conf.push(q.confidence_score);
    cats.set(q.category ?? "General", c);
  });
  const reviewers = new Map<string, number>();
  qs.forEach((q) => q.reviewed_by && reviewers.set(q.reviewed_by, (reviewers.get(q.reviewed_by) ?? 0) + 1));
  const histAuto = history.reduce((a, h) => a + h.auto, 0);
  const histHuman = history.reduce((a, h) => a + (h.questions - h.auto) * 0.8, 0);
  return {
    totals: {
      projects: s.projects.length, questions: qs.length, auto, human, open, won, lost,
      no_decision: outcomes.filter((d) => d.outcome === "NO_DECISION").length,
      won_value: Object.values(p.deals).reduce((a, d) => a + (d.outcome === "WON" ? d.deal_value ?? 0 : 0), 0),
      avg_turnaround_hours: 31,
    },
    hours_saved: Math.round(((auto + histAuto) * MANUAL_MINUTES + (human + histHuman) * MANUAL_MINUTES * 0.6) / 60),
    automation_rate: auto + human ? auto / (auto + human) : 0,
    win_rate: won + lost ? won / (won + lost) : null,
    monthly,
    categories: [...cats.entries()].map(([category, c]) => ({ category, total: c.total, auto: c.auto, avg_confidence: c.conf.length ? c.conf.reduce((a, b) => a + b, 0) / c.conf.length : null })).sort((a, b) => b.total - a.total).slice(0, 10),
    workload: (() => {
      const w = new Map<string, number>();
      qs.forEach((q) => q.assignee && (q.review_status === "PENDING_SME" || q.review_status === "FAILED") && w.set(q.assignee, (w.get(q.assignee) ?? 0) + 1));
      return [...w.entries()].map(([assignee, open]) => ({ assignee, open })).sort((a, b) => b.open - a.open);
    })(),
    reviewers: [...reviewers.entries()].map(([reviewer, reviewed]) => ({ reviewer, reviewed })).sort((a, b) => b.reviewed - a.reviewed).slice(0, 8),
  };
}
