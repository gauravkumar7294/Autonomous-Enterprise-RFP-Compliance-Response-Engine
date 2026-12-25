/** Typed client for the BFF (/api/*). Shapes mirror backend/src/db/repo.ts and the guard verdict. */

export type TicketStatus = "OPEN" | "DIAGNOSING" | "DIAGNOSED" | "AWAITING_APPROVAL" | "RESOLVED" | "ESCALATED" | "FAILED";
export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED" | "EXECUTED" | "FAILED" | "SUPERSEDED";
export type Risk = "LOW" | "HIGH";
export type Decision = "AUTO_EXECUTE" | "AWAITING_APPROVAL" | "BLOCKED" | "NO_ACTION";

export type TicketSummary = {
  id: string;
  source: "zendesk" | "intercom" | "mock";
  external_ticket_id: string;
  requester_email: string;
  subject: string;
  status: TicketStatus;
  updated_at: string;
  created_at: string;
  category: string | null;
  confidence: number | null;
  action_type: string | null;
  pending_approval_id: string | null;
  pending_risk: Risk | null;
  priority: "P1" | "P2" | "P3" | "P4" | null;
  sentiment: Sentiment | null;
  churn_risk: "low" | "medium" | "high" | null;
};

export type Sentiment = "angry" | "frustrated" | "neutral" | "positive";

export type Ticket = Pick<TicketSummary, "id" | "source" | "external_ticket_id" | "requester_email" | "subject" | "status" | "created_at" | "updated_at"> & {
  customer_id: string | null;
  latest_message: string;
  messages: { at: string; body: string }[];
};

export type ToolTrace = {
  step: number;
  tool: string;
  input: unknown;
  output: unknown;
  ok: boolean;
  error?: string;
  latencyMs: number;
  startedAt: string;
};

export type GuardVerdict = {
  decision: Decision;
  risk: Risk;
  violations: { rule: string; message: string }[];
  warnings: string[];
  computed: Record<string, unknown>;
};

export type ProposedAction = { type: string } & Record<string, unknown>;

export type Run = {
  id: string;
  ticket_id: string;
  model: string;
  root_cause_summary: string;
  category: string;
  confidence: number;
  diagnostic_trace: ToolTrace[];
  proposed_action: ProposedAction;
  guard_verdict: GuardVerdict;
  draft_reply: string;
  internal_note: string;
  flags: {
    injectionSignals?: string[];
    redactions?: Record<string, number>;
    circuitBreakerTripped?: boolean;
    fallbackProposal?: boolean;
    refusedToolCalls?: { name: string; input: unknown }[];
    evidence?: { source: string; detail: string }[];
  };
  steps: number;
  stop_reason: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number } | null;
  latency_ms: number;
  created_at: string;
};

export type Approval = {
  id: string;
  run_id: string;
  ticket_id: string;
  action_type: string;
  action_payload: ProposedAction;
  risk_level: Risk;
  status: ApprovalStatus;
  guard_verdict: GuardVerdict;
  reply_draft: string;
  final_reply: string | null;
  idempotency_key: string;
  execution_result: unknown;
  reviewed_by: string | null;
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  executed_at: string | null;
};

export type AuditEntry = {
  id: string;
  ticket_id: string | null;
  run_id: string | null;
  approval_id: string | null;
  actor: string;
  event: string;
  payload: unknown;
  created_at: string;
  external_ticket_id?: string | null;
  requester_email?: string | null;
};

export type TriageOutput = { priority: "P1" | "P2" | "P3" | "P4"; sentiment: Sentiment; urgency: string; language: string; intents: string[]; reasoning: string };
export type ReplyQaOutput = { score: number; verdict: "send" | "revise" | "block"; issues: { severity: "info" | "warn" | "critical"; message: string }[]; suggested_reply: string | null };
export type ChurnOutput = { risk: "low" | "medium" | "high"; score: number; drivers: string[]; retention_play: string };
export type SummaryOutput = { tldr: string; key_facts: string[]; next_steps: string[] };
export type KnowledgeGapOutput = { gap_found: boolean; title: string | null; outline: string[]; rationale: string };
export type InsightOutputs = {
  triage: TriageOutput;
  reply_qa: ReplyQaOutput;
  churn_risk: ChurnOutput;
  handoff_summary: SummaryOutput;
  knowledge_gap: KnowledgeGapOutput;
};
export type Insight = { id: string; run_id: string; agent: keyof InsightOutputs; model: string; output: unknown; latency_ms: number; created_at: string };

export type TicketDetail = { ticket: Ticket; runs: Run[]; approvals: Approval[]; audit: AuditEntry[]; insights: Insight[] };

export function insightOf<K extends keyof InsightOutputs>(d: TicketDetail | null, agent: K): (Insight & { output: InsightOutputs[K] }) | null {
  const i = d?.insights?.find((x) => x.agent === agent);
  return i ? (i as Insight & { output: InsightOutputs[K] }) : null;
}

export type Agent = {
  id: string;
  number: string;
  name: string;
  tagline: string;
  description: string;
  kind: "llm" | "deterministic" | "hybrid";
  core: boolean;
  stage: "intake" | "diagnosis" | "guardrail" | "review" | "insight";
  outputs: string[];
  enabled: boolean;
  model: string;
  stats: { runs: number; avg_latency_ms: number; last_run_at: string | null; fallbacks?: number; blocked?: number };
};

export type Metrics = {
  tickets: { total: number; by_status: Record<string, number>; resolved: number; awaiting: number; escalated: number };
  approvals: { pending: number; auto_executed: number; human_executed: number; replies_sent: number; rejected: number; failed: number; refunded_cents: number; avg_review_seconds: number };
  guard: { decisions: Record<string, number>; blocked_at_execution: number };
  agent: { runs: number; avg_latency_ms: number; avg_steps: number };
  categories: { key: string; n: number }[];
  actions: { key: string; n: number }[];
  daily: { day: string; created: number; resolved: number }[];
  priority: Record<string, number>;
  sentiment: Record<string, number>;
  churn: Record<string, number>;
};

export type Cluster = {
  signature: string;
  kind: "incident" | "known_bug" | "category";
  ref: string;
  title: string;
  tickets: { id: string; subject: string; requester_email: string; status: TicketStatus; created_at: string }[];
  customers: number;
  first_seen: string;
  last_seen: string;
  spike: boolean;
  severity: "critical" | "high" | "medium" | "low";
};

export type KbDoc = { id: string; title: string; category?: string; content: string; score: number | null; kind?: string; status?: string; url?: string; workaround?: string | null };
export type KnowledgeResult = {
  query: string;
  sops: KbDoc[];
  known_issues: KbDoc[];
  suggestions: { ticket_id: string; subject: string; external_ticket_id: string; output: KnowledgeGapOutput; model: string; created_at: string }[];
};

export type PolicyInfo = {
  policy: { writeActionsEnabled: boolean; autoExecuteLowRisk: boolean; refundMaxCents: number; outageMinDowntimeMinutes: number; maxPasswordResetsPerHour: number };
  risk: Record<string, Risk>;
  rules: { rule: string; applies: string; description: string }[];
  agent: { model: string; effort: string; max_steps: number; fleet_effort: string };
  queue: { debounce_ms: number; lock_ttl_ms: number };
};

export type RecentInsight = { id: string; agent: keyof InsightOutputs; model: string; output: unknown; latency_ms: number; created_at: string; ticket_id: string; subject: string; external_ticket_id: string };

export type Preset = { id: string; category: string; label: string; subject: string; body: string; requesterEmail: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: { error?: string; message?: string; details?: unknown } & Record<string, unknown>,
  ) {
    super(body.message ?? body.error ?? `HTTP ${status}`);
  }
}

async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  const json = text ? (JSON.parse(text) as unknown) : {};
  if (!res.ok) throw new ApiError(res.status, json as ApiError["body"]);
  return json as T;
}

export const api = {
  tickets: () => call<{ tickets: TicketSummary[] }>("tickets?limit=100").then((r) => r.tickets),
  ticket: (id: string) => call<TicketDetail>(`tickets/${id}`),
  approve: (id: string, body: { reply?: string; amount_cents?: number }) =>
    call<{ approval: Approval; outcome: unknown; verdict: GuardVerdict }>(`approvals/${id}/approve`, { method: "POST", body }),
  reject: (id: string, note?: string) => call<{ approval: Approval }>(`approvals/${id}/reject`, { method: "POST", body: note ? { note } : {} }),
  audit: (before?: string) => call<{ entries: AuditEntry[] }>(`audit?limit=100${before ? `&before=${before}` : ""}`).then((r) => r.entries),
  me: () => call<{ operator: string }>("me"),
  presets: () => call<{ presets: Preset[] }>("mock/_presets").then((r) => r.presets),
  compose: (t: { subject: string; body: string; requesterEmail: string }) => call<{ ticket: { id: number } }>("mock/zendesk/_compose", { method: "POST", body: t }),
  followup: (zendeskId: string, body: string) => call(`mock/zendesk/_compose/${zendeskId}/followup`, { method: "POST", body: { body } }),
  resetMock: () => call("mock/_reset", { method: "POST", body: {} }),
  agents: () => call<{ fleet_enabled: boolean; agents: Agent[] }>("agents"),
  toggleAgent: (id: string, enabled: boolean) => call<{ id: string; enabled: boolean }>(`agents/${id}`, { method: "POST", body: { enabled } }),
  metrics: () => call<Metrics>("metrics"),
  incidents: (hours: number) => call<{ enabled: boolean; hours: number; clusters: Cluster[] }>(`incidents?hours=${hours}`),
  knowledge: (q: string) => call<KnowledgeResult>(`knowledge${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  policy: () => call<PolicyInfo>("policy"),
  recentInsights: (limit = 20) => call<{ insights: RecentInsight[] }>(`insights/recent?limit=${limit}`).then((r) => r.insights),
};
