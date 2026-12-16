/**
 * In-browser implementation of the REST API over the demo dataset.
 * State persists to localStorage so approvals survive a reload.
 */
import type {
  AuthResponse,
  CopilotAnswer,
  DocAutoTag,
  InsightsResponse,
  KnowledgeDoc,
  ProjectInsights,
  ProjectSummary,
  Question,
  ReviewStatus,
  RewriteAction,
  RewriteResult,
  UserRow,
} from "./api";
import { getToken } from "./api";
import { buildQuestions, DEMO_CHUNKS, initialState, type DemoState } from "./mockData";
import { captureToLibrary, NOT_HANDLED, platformRoute } from "./mockPlatform";

const KEY = "rfp-engine-demo-state";
const DRAFT_MS_PER_ROW = 450;
const THRESHOLD = 0.75;
const REVIEWER = "you@northwind.io";

let state: (DemoState & { redrafts?: Record<string, number> }) | null = null;

function load() {
  if (state) return state;
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(KEY);
      const parsed = raw ? (JSON.parse(raw) as DemoState) : null;
      if (parsed && parsed.version === initialState().version) state = parsed;
    } catch {
      /* ignore corrupted state */
    }
  }
  state ??= initialState();
  return state;
}

function save() {
  if (typeof window !== "undefined" && state) window.localStorage.setItem(KEY, JSON.stringify(state));
}

export function resetDemo() {
  state = initialState();
  save();
}

const DONE: ReviewStatus[] = ["AUTO_APPROVED", "APPROVED", "EDITED"];
const isReview = (q: Question) => q.review_status === "PENDING_SME" || q.review_status === "FAILED";

/** Advance simulated work (drafting, re-drafts, indexing) based on wall-clock time. */
function tick(s: DemoState & { redrafts?: Record<string, number> }) {
  const now = Date.now();
  let changed = false;
  for (const p of s.projects) {
    if (p.draft_started_at == null) continue;
    const qs = s.questions[p.id] ?? [];
    if ((now - p.draft_started_at) / DRAFT_MS_PER_ROW >= qs.length) {
      p.draft_started_at = null;
      p.status = qs.some(isReview) ? "IN_REVIEW" : "COMPLETED";
      s.activity.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(), actor: "Drafting agent", action: `finished drafting ${qs.length} answers for`, target: p.client_name, project_id: p.id });
      changed = true;
    }
  }
  for (const [qid, until] of Object.entries(s.redrafts ?? {})) {
    if (now < until) continue;
    for (const qs of Object.values(s.questions)) {
      const q = qs.find((x) => x.id === qid);
      if (!q) continue;
      const conf = Math.min(0.97, (q.confidence_score ?? 0.3) + 0.12);
      q.confidence_score = Math.round(conf * 100) / 100;
      q.review_status = conf >= THRESHOLD && q.citations.length ? "AUTO_APPROVED" : "PENDING_SME";
      if (q.review_status === "AUTO_APPROVED") q.final_answer = q.draft_answer;
    }
    delete s.redrafts![qid];
    changed = true;
  }
  for (const d of s.docs) {
    if (d.processing_until && now >= d.processing_until) {
      d.status = "READY";
      d.chunk_count = 4 + Math.floor(Math.random() * 30);
      // Simulates the auto-tag automation writing a summary after indexing.
      d.summary ??= `${d.title}: ${d.doc_type.toLowerCase().replace("_", " ")} covering ${d.domain.toLowerCase()} controls, indexed into ${d.chunk_count} passages.`;
      delete d.processing_until;
      changed = true;
    }
  }
  if (changed) save();
}

/** Questions as the API would currently report them (rows not yet drafted are masked). */
function visibleQuestions(s: DemoState, projectId: string): Question[] {
  const p = s.projects.find((x) => x.id === projectId);
  const qs = s.questions[projectId] ?? [];
  if (!p?.draft_started_at) return qs;
  const done = Math.floor((Date.now() - p.draft_started_at) / DRAFT_MS_PER_ROW);
  return qs.map((q, i) =>
    i < done
      ? q
      : { ...q, review_status: i === done ? "DRAFTING" : "PENDING", draft_answer: null, final_answer: null, citations: [], confidence_score: null, guardrail_notes: null, reviewed_by: null },
  );
}

function summarize(s: DemoState): ProjectSummary[] {
  return [...s.projects]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((p) => {
      const qs = visibleQuestions(s, p.id);
      const drafted = qs.filter((q) => q.confidence_score != null);
      return {
        id: p.id,
        client_name: p.client_name,
        original_filename: p.original_filename,
        status: p.status,
        error: p.error,
        created_at: p.created_at,
        has_output: !!p.output_file_key,
        total: qs.length,
        done: qs.filter((q) => q.review_status !== "PENDING" && q.review_status !== "DRAFTING").length,
        pending_sme: qs.filter(isReview).length,
        avg_confidence: drafted.length ? drafted.reduce((a, q) => a + (q.confidence_score ?? 0), 0) / drafted.length : null,
        owner: p.owner,
        due_at: p.due_at,
        deal_value: s.platform.deals[p.id]?.deal_value ?? null,
        outcome: s.platform.deals[p.id]?.outcome ?? null,
        breakdown: {
          auto: qs.filter((q) => q.review_status === "AUTO_APPROVED").length,
          human: qs.filter((q) => q.review_status === "APPROVED" || q.review_status === "EDITED").length,
          review: qs.filter(isReview).length,
          queued: qs.filter((q) => q.review_status === "PENDING" || q.review_status === "DRAFTING").length,
        },
      };
    });
}

class HttpError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function mockApi<T>(path: string, init?: RequestInit): Promise<T> {
  await delay(120 + Math.random() * 180); // feel like a network
  const s = load();
  tick(s);
  const method = (init?.method ?? "GET").toUpperCase();
  const body = init?.body;
  const json = typeof body === "string" ? (JSON.parse(body) as Record<string, unknown>) : {};
  const form = body instanceof FormData ? body : null;
  let m: RegExpMatchArray | null;

  // ---- library, collaboration, go/no-go, trust center, analytics
  const handled = platformRoute(s, s.platform, path, method, json, REVIEWER, (msg, status = 400) => {
    throw new HttpError(msg, status);
  });
  if (handled !== NOT_HANDLED) {
    save();
    return handled as T;
  }

  // ---- projects
  if (path === "/rfps" && method === "GET") return summarize(s) as T;
  if (path === "/rfps" && method === "POST") {
    const file = form?.get("file");
    const id = `p-${Date.now().toString(36)}`;
    const name = String(form?.get("client_name") || "New client");
    s.projects.unshift({
      id, client_name: name, original_filename: file instanceof File && file.name ? file.name : "questionnaire.xlsx",
      status: "DRAFTING", error: null, created_at: new Date().toISOString(), output_file_key: null,
      draft_started_at: Date.now() + 1500, owner: "You", due_at: new Date(Date.now() + 7 * 864e5).toISOString(),
    });
    s.questions[id] = buildQuestions(id, 24, "fresh");
    s.activity.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(), actor: "You", action: "uploaded a questionnaire for", target: name, project_id: id });
    save();
    return { id } as T;
  }
  if ((m = path.match(/^\/rfps\/([^/]+)$/)) && method === "GET") {
    const p = s.projects.find((x) => x.id === m![1]);
    if (!p) throw new HttpError("Project not found");
    return { project: { ...p, ...s.platform.deals[p.id] }, questions: visibleQuestions(s, p.id) } as T;
  }
  if ((m = path.match(/^\/rfps\/([^/]+)\/export$/))) {
    const p = s.projects.find((x) => x.id === m![1]);
    if (!p) throw new HttpError("Project not found");
    p.output_file_key = `${p.id}.xlsx`;
    s.activity.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(), actor: "You", action: "exported approved answers for", target: p.client_name, project_id: p.id });
    save();
    return { ok: true } as T;
  }

  // ---- questions
  if ((m = path.match(/^\/questions\/([^/]+)\/(review|redraft)$/))) {
    const qid = m[1]!;
    const pid = Object.keys(s.questions).find((k) => s.questions[k]!.some((q) => q.id === qid));
    const q = pid ? s.questions[pid]!.find((x) => x.id === qid) : undefined;
    if (!q || !pid) throw new HttpError("Question not found");
    if (m[2] === "redraft") {
      q.review_status = "DRAFTING";
      (s.redrafts ??= {})[qid] = Date.now() + 2500;
    } else {
      const edit = json.action === "edit";
      q.final_answer = edit ? String(json.answer ?? "") : q.draft_answer;
      q.review_status = edit ? "EDITED" : "APPROVED";
      q.reviewed_by = REVIEWER;
      captureToLibrary(s.platform, s, q, pid, REVIEWER);
      const p = s.projects.find((x) => x.id === pid)!;
      if (!s.questions[pid]!.some(isReview) && p.status === "IN_REVIEW") {
        p.status = "COMPLETED";
        p.output_file_key = `${p.id}.xlsx`;
        s.activity.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(), actor: "Export", action: "wrote the completed workbook for", target: p.client_name, project_id: p.id });
      }
    }
    save();
    return { ok: true } as T;
  }

  // ---- knowledge
  if (path === "/knowledge" && method === "GET") return s.docs as T;
  if (path === "/knowledge" && method === "POST") {
    const file = form?.get("file");
    const filename = file instanceof File && file.name ? file.name : "document.pdf";
    const exp = String(form?.get("expires_at") || "") || null;
    const doc: KnowledgeDoc & { processing_until?: number } = {
      id: `doc-${Date.now().toString(36)}`, filename,
      title: String(form?.get("title") || "") || filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
      doc_type: String(form?.get("doc_type") || "OTHER"), domain: String(form?.get("domain") || "Security"),
      version: "1.0", effective_at: String(form?.get("effective_at") || "") || new Date().toISOString().slice(0, 10),
      expires_at: exp, status: "PROCESSING", error: null, expired: !!exp && new Date(exp) < new Date(), chunk_count: 0,
      processing_until: Date.now() + 3500,
    };
    s.docs.unshift(doc);
    save();
    return doc as T;
  }
  if ((m = path.match(/^\/knowledge\/([^/]+)$/))) {
    const idx = s.docs.findIndex((d) => d.id === m![1]);
    if (idx < 0) throw new HttpError("Document not found");
    if (method === "DELETE") {
      s.docs.splice(idx, 1);
      save();
      return undefined as T;
    }
    const d = s.docs[idx]!;
    d.expires_at = (json.expires_at as string | null) ?? null;
    d.expired = !!d.expires_at && new Date(d.expires_at) < new Date();
    save();
    return d as T;
  }
  if ((m = path.match(/^\/chunks\/([^/]+)$/))) {
    const c = DEMO_CHUNKS[m[1]!];
    if (!c) throw new HttpError("Chunk not found");
    return c as T;
  }
  // (activity is served by platformRoute)

  // ---- auth (demo: real credential checks against the demo accounts; sessions are "demo:<userId>")
  const me = () => {
    const id = getToken()?.replace(/^demo:/, "");
    const u = s.users.find((x) => x.id === id && x.active);
    if (!u) throw new HttpError("Not signed in", 401);
    return u;
  };
  const pub = (u: UserRow) => ({ id: u.id, email: u.email, name: u.name, role: u.role });
  if (path === "/auth/setup-status") return { needsSetup: false } as T;
  if (path === "/auth/login" || path === "/auth/setup") {
    const email = String(json.email ?? "").trim().toLowerCase();
    const u = s.users.find((x) => x.email === email);
    if (!u || !u.active || s.passwords[email] !== String(json.password ?? "")) throw new HttpError("Invalid email or password", 401);
    u.last_login_at = new Date().toISOString();
    save();
    return { token: `demo:${u.id}`, user: pub(u) } satisfies AuthResponse as T;
  }
  if (path === "/auth/me") return pub(me()) as T;
  if (path === "/auth/change-password") {
    const u = me();
    if (s.passwords[u.email] !== String(json.current ?? "")) throw new HttpError("Current password is incorrect");
    const weak = weakPassword(String(json.next ?? ""));
    if (weak) throw new HttpError(weak);
    s.passwords[u.email] = String(json.next);
    save();
    return { token: `demo:${u.id}` } as T;
  }
  if (path === "/auth/forgot-password") {
    const email = String(json.email ?? "").trim().toLowerCase();
    const base = { channel: "email", destination: null as string | null, expires_in_minutes: 10, resend_after_seconds: 60 };
    const u = s.users.find((x) => x.email === email && x.active);
    if (!u) return base as T; // never reveal whether an account exists
    const prev = s.resets[email];
    if (prev && Date.now() - prev.sent < 60_000) throw new HttpError(`Please wait ${Math.ceil((60_000 - (Date.now() - prev.sent)) / 1000)}s before requesting another code.`, 429);
    const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
    s.resets[email] = { code, expires: Date.now() + 10 * 60_000, attempts: 0, sent: Date.now() };
    save();
    const [local = "", domain = ""] = email.split("@");
    return { ...base, destination: `${local.slice(0, 2)}•••@${domain}`, dev_code: code } as T;
  }
  if (path === "/auth/reset-password") {
    const email = String(json.email ?? "").trim().toLowerCase();
    const weak = weakPassword(String(json.password ?? ""));
    if (weak) throw new HttpError(weak);
    const r = s.resets[email];
    if (!r || r.expires < Date.now() || r.attempts >= 5) throw new HttpError("That code is invalid or has expired. Request a new one.");
    r.attempts++;
    if (r.code !== String(json.code ?? "").trim()) {
      save();
      const left = 5 - r.attempts;
      throw new HttpError(left > 0 ? `Incorrect code. ${left} attempt${left === 1 ? "" : "s"} left.` : "Too many incorrect attempts. Request a new code.");
    }
    delete s.resets[email];
    s.passwords[email] = String(json.password);
    save();
    return { ok: true } as T;
  }
  if (path === "/users" && method === "GET") return s.users as T;
  if (path === "/users" && method === "POST") {
    const email = String(json.email ?? "").trim().toLowerCase();
    if (s.users.some((u) => u.email === email)) throw new HttpError("A user with that email already exists");
    const weak = weakPassword(String(json.password ?? ""));
    if (weak) throw new HttpError(weak);
    const u: UserRow = { id: `u-${Date.now().toString(36)}`, email, name: String(json.name ?? email), role: (json.role as UserRow["role"]) ?? "REVIEWER", active: true, created_at: new Date().toISOString(), last_login_at: null };
    s.users.push(u);
    s.passwords[email] = String(json.password);
    save();
    return u as T;
  }
  if ((m = path.match(/^\/users\/([^/]+)$/))) {
    const u = s.users.find((x) => x.id === m![1]);
    if (!u) throw new HttpError("User not found");
    if (u.id === me().id && (json.active === false || (json.role && json.role !== "ADMIN"))) throw new HttpError("You cannot demote or deactivate yourself");
    Object.assign(u, Object.fromEntries(Object.entries(json).filter(([k]) => ["role", "active", "name"].includes(k))));
    save();
    return u as T;
  }

  // ---- AI
  if (path === "/ai/status")
    return { enabled: true, provider: "anthropic", chat_model: "claude-opus-5-5", fast_model: "claude-haiku-5-5", embedding_model: "text-embedding-3-small", reranker: "rerank-v3.5", confidence_threshold: THRESHOLD } as T;
  if (path === "/ai/usage") {
    const days = Array.from({ length: 30 }, (_, i) => {
      const d = new Date(Date.now() - (29 - i) * 864e5);
      const calls = Math.round(18 + 14 * Math.sin(i / 3) + (i % 7 < 5 ? 22 : 2) + (i > 24 ? 30 : 0));
      return { day: d.toISOString().slice(0, 10), calls, tokens: calls * 2900 };
    });
    return { by_feature: s.usage, daily: days } as T;
  }
  if (path === "/settings" && method === "GET") return s.settings as T;
  if (path === "/settings") {
    Object.assign(s.settings, json);
    save();
    return s.settings as T;
  }
  if (path === "/ai/copilot") {
    await delay(700);
    return demoCopilot(String(json.question ?? "")) as T;
  }
  if ((m = path.match(/^\/questions\/([^/]+)\/assist$/))) {
    await delay(600);
    const q = Object.values(s.questions).flat().find((x) => x.id === m![1]);
    if (!q) throw new HttpError("Question not found");
    return demoRewrite(String(json.text ?? q.final_answer ?? q.draft_answer ?? ""), json.action as RewriteAction, String(json.language ?? "Spanish"), q) as T;
  }
  if ((m = path.match(/^\/rfps\/([^/]+)\/insights$/))) {
    const pid = m[1]!;
    if (method === "GET") return (s.insights[pid] ?? { insights: null, generated_at: null }) as T;
    await delay(1200);
    const p = s.projects.find((x) => x.id === pid);
    if (!p) throw new HttpError("Project not found");
    const res: InsightsResponse = { insights: demoInsights(p.client_name, visibleQuestions(s, pid)), generated_at: new Date().toISOString() };
    s.insights[pid] = res;
    s.activity.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(), actor: "AI analyst", action: "generated insights for", target: p.client_name, project_id: pid });
    save();
    return res as T;
  }
  if ((m = path.match(/^\/rfps\/([^/]+)\/redraft-flagged$/))) {
    const qs = s.questions[m[1]!] ?? [];
    const flagged = qs.filter(isReview);
    flagged.forEach((q, i) => ((s.redrafts ??= {})[q.id] = Date.now() + 1200 + i * 500));
    flagged.forEach((q) => (q.review_status = "DRAFTING"));
    save();
    return { requeued: flagged.length } as T;
  }
  if ((m = path.match(/^\/knowledge\/([^/]+)\/autotag$/))) {
    await delay(900);
    const d = s.docs.find((x) => x.id === m![1]);
    if (!d) throw new HttpError("Document not found");
    const tag: DocAutoTag = {
      title: d.title, doc_type: d.doc_type, domain: d.domain, version: d.version, effective_at: d.effective_at, expires_at: d.expires_at,
      summary: d.summary ?? `${d.title} (${d.doc_type}, v${d.version}) covering ${d.domain.toLowerCase()} controls. Indexed into ${d.chunk_count} passages.`,
    };
    d.summary = tag.summary;
    save();
    return tag as T;
  }

  throw new HttpError(`Demo API: no handler for ${method} ${path}`);
}

/** Same rule as the backend's validatePasswordStrength. */
function weakPassword(pw: string): string | null {
  if (pw.length < 10) return "Password must be at least 10 characters";
  if (!/[a-z]/i.test(pw) || !/\d/.test(pw)) return "Password must contain letters and numbers";
  return null;
}

// ---------------------------------------------------------------- simulated AI

const STOP = new Set("the a an of to in for and or is are do does you your we our with on at by be it this that what how which when who any all".split(" "));
const words = (t: string) => t.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => w.length > 2 && !STOP.has(w)) ?? [];

function demoCopilot(question: string): CopilotAnswer {
  const qw = new Set(words(question));
  const ranked = Object.values(DEMO_CHUNKS)
    .map((c) => ({ c, score: words(`${c.section_title} ${c.content}`).filter((w) => qw.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);
  if (!ranked.length) {
    return {
      answer: "I couldn't find anything about that in the approved, unexpired knowledge base. Consider uploading a policy or report that covers it.",
      citations: [],
      confidence_score: 0,
      follow_up_questions: ["How is customer data encrypted?", "What are our RTO and RPO?", "Which sub-processors do we use?"],
    };
  }
  const sentences = (t: string) => t.match(/[^.!?]+[.!?]+/g) ?? [t];
  const pick = (t: string) => sentences(t).map((x) => x.trim()).filter((x) => words(x).some((w) => qw.has(w))).slice(0, 2);
  const parts = ranked.flatMap(({ c }) => pick(c.content));
  const answer = parts.length ? parts.join(" ") : sentences(ranked[0]!.c.content).slice(0, 2).join(" ");
  return {
    answer,
    citations: ranked.map(({ c }) => ({ chunk_id: c.id, document: c.document_title, section: c.section_title, page: c.page_number, quote: (pick(c.content)[0] ?? sentences(c.content)[0] ?? "").trim() })),
    confidence_score: Math.min(0.95, 0.55 + ranked[0]!.score * 0.08),
    follow_up_questions: ["Is this covered in our SOC 2 report?", "When does this document expire?", "How should we phrase this for a procurement team?"],
  };
}

function demoRewrite(text: string, action: RewriteAction, language: string, q: Question): RewriteResult {
  const sentences = text.match(/[^.!?]+[.!?]+/g)?.map((x) => x.trim()) ?? [text];
  const yes = /^(yes|no)\b/i.test(text);
  switch (action) {
    case "shorten":
      return { rewritten: sentences[0] ?? text, added_unsupported_facts: false, note: "Trimmed to the key commitment." };
    case "expand": {
      const extra = q.citations[0] ? DEMO_CHUNKS[q.citations[0].chunk_id]?.content.match(/[^.!?]+[.!?]+/g)?.map((x) => x.trim()).find((x) => !text.includes(x)) : undefined;
      return { rewritten: extra ? `${text} ${extra}` : text, added_unsupported_facts: false, note: extra ? "Added supporting detail from the cited source." : "The cited source has no further detail to add." };
    }
    case "formal":
      return { rewritten: `${text.replace(/\bwe\b/gi, "Northwind").replace(/don't/g, "do not").replace(/can't/g, "cannot")} Supporting evidence is available upon request under NDA.`, added_unsupported_facts: false, note: "Formal register; referenced evidence availability." };
    case "plain":
      return { rewritten: text.replace(/AES-256/g, "strong (AES-256)").replace(/TLS 1\.2/g, "modern TLS 1.2").replace(/\bRTO\b/g, "recovery time (RTO)").replace(/\bRPO\b/g, "maximum data loss window (RPO)"), added_unsupported_facts: false, note: "Explained technical terms in plain language." };
    case "yes_no_first":
      return { rewritten: yes ? text : `${q.citations.length ? "Yes." : "No."} ${text}`, added_unsupported_facts: false, note: yes ? "Already starts with Yes/No." : "Leads with a direct Yes/No." };
    case "translate":
      return { rewritten: `[${language}] ${text}`, added_unsupported_facts: false, note: `Demo mode shows a placeholder; connect an AI provider for a real ${language} translation.` };
  }
}

function demoInsights(client: string, qs: Question[]): ProjectInsights {
  const flagged = qs.filter(isReview);
  const ref = (q: Question) => q.row_context.split("|")[0]!.trim();
  const auto = qs.filter((q) => q.review_status === "AUTO_APPROVED").length;
  const gaps = new Map<string, { doc: string; type: string; n: number }>();
  for (const q of flagged.filter((x) => !x.citations.length)) {
    const key = q.category ?? "General";
    const doc = key === "AI Governance" ? "AI / ML data usage policy" : key === "Cryptography" ? "Cryptography roadmap (incl. post-quantum)" : `${key} policy`;
    const g = gaps.get(key) ?? { doc, type: "POLICY", n: 0 };
    g.n++;
    gaps.set(key, g);
  }
  return {
    executive_summary: `${client}'s questionnaire has ${qs.length} questions; ${auto} were answered automatically from current evidence (${Math.round((auto / Math.max(1, qs.length)) * 100)}%). The posture is strong on encryption (AES-256, TLS 1.2+), access control (FIDO2 MFA, quarterly reviews) and independent assurance (SOC 2 Type II, ISO 27001). ${flagged.length} answers still need a human decision, mostly around notification timelines, evidence sharing and emerging-technology commitments.`,
    risk_flags: flagged.slice(0, 5).map((q) => ({
      title: q.category === "Incident Resp." ? "Notification window deviates from client ask" : !q.citations.length ? `Unanswered: ${q.category}` : `Low confidence: ${q.category}`,
      severity: !q.citations.length ? ("high" as const) : (q.confidence_score ?? 0) < 0.65 ? ("medium" as const) : ("low" as const),
      detail: q.guardrail_notes ?? "Needs SME confirmation before submission.",
      question_refs: [ref(q)],
    })),
    knowledge_gaps: [...gaps.entries()].map(([topic, g]) => ({ topic, suggested_document: g.doc, doc_type: g.type, questions_affected: g.n })),
    win_themes: ["Phishing-resistant FIDO2 MFA with just-in-time production access", "Clean SOC 2 Type II opinion and ISO 27001:2022 certification", "4h RTO / 15m RPO with semi-annual failover tests", "Customer-managed keys (BYOK) on Enterprise"],
  };
}

/** Build a CSV of the project's answers (demo stand-in for the .xlsx download). */
export function demoExportCsv(projectId: string): Blob {
  const s = load();
  const qs = s.questions[projectId] ?? [];
  const esc = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const lines = [["Sheet", "Cell", "Question", "Answer", "Status", "Confidence", "Sources"].map(esc).join(",")];
  for (const q of qs) {
    const ok = DONE.includes(q.review_status);
    lines.push(
      [q.sheet_name, q.answer_cell, q.question_text, ok ? q.final_answer : "", q.review_status, q.confidence_score, q.citations.map((c) => `${c.document} §${c.section ?? ""}`).join("; ")]
        .map(esc)
        .join(","),
    );
  }
  return new Blob([lines.join("\n")], { type: "text/csv" });
}
