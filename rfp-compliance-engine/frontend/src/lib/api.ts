export const API = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000") + "/api/v1";

export interface Citation {
  chunk_id: string;
  document: string;
  section: string | null;
  page: number | null;
  quote: string;
}

export type ReviewStatus = "PENDING" | "DRAFTING" | "AUTO_APPROVED" | "PENDING_SME" | "APPROVED" | "EDITED" | "FAILED";

export interface Question {
  id: string;
  sheet_name: string;
  row_number: number;
  question_cell: string;
  answer_cell: string;
  question_text: string;
  row_context: string;
  category: string | null;
  answer_format: string;
  draft_answer: string | null;
  final_answer: string | null;
  citations: Citation[];
  confidence_score: number | null;
  guardrail_notes: string | null;
  review_status: ReviewStatus;
  reviewed_by: string | null;
  assignee?: string | null;
}

export interface ProjectSummary {
  id: string;
  client_name: string;
  original_filename: string;
  status: string;
  error: string | null;
  created_at: string;
  has_output: boolean;
  total: number;
  done: number;
  pending_sme: number;
  avg_confidence: number | null;
  /** Demo-only extras; the real API may omit them. */
  owner?: string;
  due_at?: string;
  breakdown?: { auto: number; human: number; review: number; queued: number };
  deal_value?: number | null;
  outcome?: Outcome | null;
}

export type Outcome = "WON" | "LOST" | "NO_DECISION";

export interface KnowledgeDoc {
  id: string;
  filename: string;
  title: string;
  doc_type: string;
  domain: string;
  version: string;
  effective_at: string | null;
  expires_at: string | null;
  status: string;
  error: string | null;
  expired: boolean;
  chunk_count: number;
  summary?: string | null;
}

export interface ChunkDetail {
  id: string;
  content: string;
  section_title: string | null;
  page_number: number | null;
  document_title: string;
  version: string;
  expires_at: string | null;
}

/**
 * Demo mode serves an in-browser dataset (see mockData.ts) so the UI works with no backend.
 * NEXT_PUBLIC_DEMO_MODE=1 forces it; =0 disables it. Otherwise it switches on automatically
 * the first time the API cannot be reached.
 */
const DEMO_ENV = process.env.NEXT_PUBLIC_DEMO_MODE;
const FORCE_DEMO_KEY = "rfp-engine-force-demo";
// A user can also opt in from the UI ("Load demo data"), remembered in this browser.
let demo =
  DEMO_ENV === "1" || DEMO_ENV === "true" || (typeof window !== "undefined" && window.localStorage.getItem(FORCE_DEMO_KEY) === "1");
/** True when demo data was chosen by the user rather than forced by an unreachable API. */
export const demoChosen = () => typeof window !== "undefined" && window.localStorage.getItem(FORCE_DEMO_KEY) === "1";
/** Switch this browser between the demo dataset and the live API, then reload. */
export function setDemoChoice(on: boolean) {
  if (on) window.localStorage.setItem(FORCE_DEMO_KEY, "1");
  else window.localStorage.removeItem(FORCE_DEMO_KEY);
  window.location.reload();
}
const listeners = new Set<(d: boolean) => void>();

export const isDemo = () => demo;
export function onDemoChange(fn: (d: boolean) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
function enableDemo() {
  if (demo) return;
  demo = true;
  listeners.forEach((fn) => fn(true));
}

// ---------------------------------------------------------------- session token

const TOKEN_KEY = "rfp-engine-token";
export const getToken = () => (typeof window === "undefined" ? null : window.localStorage.getItem(TOKEN_KEY));
export function setToken(token: string | null) {
  if (typeof window === "undefined") return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}
/** Fired when the API rejects the session, so the auth layer can send the user to /login. */
export const UNAUTHORIZED_EVENT = "rfp-engine:unauthorized";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  if (demo) return (await import("./mockApi")).mockApi<T>(path, init);
  let res: Response;
  const token = getToken();
  try {
    res = await fetch(`${API}${path}`, {
      cache: "no-store",
      ...init,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init?.headers ?? {}) },
    });
  } catch (err) {
    // Network failure: API not running. Fall back to the demo dataset unless disabled.
    if (DEMO_ENV === "0" || DEMO_ENV === "false") throw err;
    enableDemo();
    return (await import("./mockApi")).mockApi<T>(path, init);
  }
  if (res.status === 401 && !path.startsWith("/auth/")) {
    setToken(null);
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError((body as { error?: string }).error ?? `Request failed (${res.status})`, res.status);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** Download the completed workbook (in demo mode, a CSV of the answers). */
export async function downloadProject(id: string, name: string) {
  let blob: Blob;
  let filename: string;
  if (demo) {
    blob = (await import("./mockApi")).demoExportCsv(id);
    filename = `${name.replace(/\W+/g, "_")}_completed.csv`;
  } else {
    // fetch (not a plain link) so the Authorization header is sent.
    const res = await fetch(`${API}/rfps/${id}/download`, { headers: { Authorization: `Bearer ${getToken() ?? ""}` } });
    if (!res.ok) throw new ApiError(`Download failed (${res.status})`, res.status);
    blob = await res.blob();
    filename = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `${name}_completed.xlsx`;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const postJson = <T,>(path: string, body: unknown) =>
  api<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// ---------------------------------------------------------------- auth + AI types

export type Role = "ADMIN" | "REVIEWER" | "VIEWER";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface UserRow extends AuthUser {
  active: boolean;
  phone?: string | null;
  created_at: string;
  last_login_at: string | null;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface CopilotAnswer {
  answer: string;
  citations: Citation[];
  confidence_score: number;
  follow_up_questions: string[];
}

export type RewriteAction = "shorten" | "expand" | "formal" | "plain" | "yes_no_first" | "translate";

export interface RewriteResult {
  rewritten: string;
  added_unsupported_facts: boolean;
  note: string;
}

export interface ProjectInsights {
  executive_summary: string;
  risk_flags: { title: string; severity: "high" | "medium" | "low"; detail: string; question_refs: string[] }[];
  knowledge_gaps: { topic: string; suggested_document: string; doc_type: string; questions_affected: number }[];
  win_themes: string[];
}

export interface InsightsResponse {
  insights: ProjectInsights | null;
  generated_at: string | null;
}

export interface AutomationSettings {
  auto_redraft_on_kb_update: boolean;
  auto_tag_documents: boolean;
  auto_export_on_complete: boolean;
  auto_insights: boolean;
  expiry_alert_days: number;
  auto_capture_library: boolean;
  library_review_days: number;
}

export interface AiStatus {
  enabled: boolean;
  provider: "openai" | "anthropic";
  chat_model: string;
  fast_model: string;
  embedding_model: string;
  reranker: string | null;
  confidence_threshold: number;
}

export interface AiUsage {
  by_feature: { feature: string; model: string; calls: number; input_tokens: number; output_tokens: number; failures: number }[];
  daily: { day: string; calls: number; tokens: number }[];
}

export interface DocAutoTag {
  title: string;
  doc_type: string;
  domain: string;
  version: string | null;
  effective_at: string | null;
  expires_at: string | null;
  summary: string;
}

const RANK: Record<Role, number> = { VIEWER: 0, REVIEWER: 1, ADMIN: 2 };
export const hasRole = (user: AuthUser | null, min: Role) => !!user && RANK[user.role] >= RANK[min];

// ---------------------------------------------------------------- answer library

export type LibraryStatus = "APPROVED" | "NEEDS_REVIEW" | "ARCHIVED";
export interface LibraryEntry {
  id: string;
  question: string;
  answer: string;
  category: string;
  tags: string[];
  owner: string | null;
  status: LibraryStatus;
  review_due: string | null;
  usage_count: number;
  last_used_at: string | null;
  source_project: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  stale: boolean;
}
export interface LibraryStats {
  total: number;
  stale: number;
  needs_review: number;
  reuse: number;
}

// ---------------------------------------------------------------- collaboration

export interface Person {
  email: string;
  name: string;
  role: Role;
}
export interface QuestionComment {
  id: string;
  question_id: string;
  author: string;
  body: string;
  created_at: string;
}

// ---------------------------------------------------------------- go / no-go

export interface GoNoGo {
  recommendation: "GO" | "GO_WITH_CONDITIONS" | "NO_GO";
  score: number;
  summary: string;
  factors: { factor: string; assessment: string; impact: "positive" | "negative" | "neutral" }[];
  conditions: string[];
}
export interface GoNoGoResponse {
  result: GoNoGo | null;
  generated_at: string | null;
}

// ---------------------------------------------------------------- trust center

export type CertStatus = "CERTIFIED" | "IN_PROGRESS" | "COMPLIANT";
export interface TrustProfile {
  published: boolean;
  company_name: string;
  tagline: string;
  overview: string;
  contact_email: string;
  certifications: { name: string; status: CertStatus; detail: string }[];
  controls: { area: string; items: string[] }[];
  subprocessors: { name: string; purpose: string; location: string }[];
  faqs: { q: string; a: string }[];
  highlights: { value: string; label: string }[];
  updates: { date: string; title: string; body: string }[];
  disclosure: string;
  updated_at: string | null;
}
export interface TrustDocument {
  id: string;
  doc_id: string;
  title: string;
  description: string;
  category: string;
  access: "PUBLIC" | "NDA";
  sort: number;
  expires_at: string | null;
  expired: boolean;
}
export interface TrustRequest {
  id: string;
  name: string;
  email: string;
  company: string;
  reason: string;
  nda_accepted: boolean;
  status: "PENDING" | "APPROVED" | "DENIED";
  expires_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}
export interface TrustAdmin {
  profile: TrustProfile;
  documents: TrustDocument[];
  requests: TrustRequest[];
  stats: { pending: number; approved: number; downloads: number };
  downloads: { id: string; title: string; downloads: number }[];
}
export interface PublicTrust {
  profile: TrustProfile;
  documents: Pick<TrustDocument, "id" | "title" | "description" | "category" | "access">[];
}

// ---------------------------------------------------------------- analytics

export interface Analytics {
  totals: {
    projects: number; questions: number; auto: number; human: number; open: number;
    won: number; lost: number; no_decision: number; won_value: number; avg_turnaround_hours: number | null;
  };
  hours_saved: number;
  automation_rate: number;
  win_rate: number | null;
  monthly: { month: string; questions: number; auto: number; projects: number }[];
  categories: { category: string; total: number; auto: number; avg_confidence: number | null }[];
  reviewers: { reviewer: string; reviewed: number }[];
  workload: { assignee: string; open: number }[];
}

export interface Integrations {
  llm: { enabled: boolean; provider: "openai" | "anthropic" };
  embeddings: { enabled: boolean };
  slack: { enabled: boolean; channel: string };
  otp: { provider: "console" | "twilio" };
  auth: { enabled: boolean };
}

export const sendJson = <T,>(method: "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) =>
  api<T>(path, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
