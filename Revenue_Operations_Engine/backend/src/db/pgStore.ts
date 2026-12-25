import { randomUUID } from "node:crypto";
import pg from "pg";
import type { LeadInput } from "../schemas/api.js";
import type { Booking, Channel, Conversation, EnrichmentProfile, HitlTask, Lead, Message, Sender } from "../schemas/domain.js";
import type { PoolStats } from "../core/metrics.js";
import type { LeadPatch, Store, StoreReader } from "./store.js";

type Row = Record<string, any>;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));

const toLead = (r: Row): Lead => ({
  id: r.id, email: r.email, phone: r.phone, fullName: r.full_name, title: r.title,
  companyName: r.company_name, companyDomain: r.company_domain, timezone: r.timezone,
  icpScore: r.icp_score, tier: r.tier, hubspotContactId: r.hubspot_contact_id, hubspotDealId: r.hubspot_deal_id,
  source: r.source, status: r.status, sequenceStep: r.sequence_step, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
});
const toConv = (r: Row): Conversation => ({
  id: r.id, leadId: r.lead_id, channel: r.channel, threadId: r.thread_id, aiPaused: r.ai_paused,
  pausedReason: r.paused_reason, lastIntent: r.last_intent, updatedAt: iso(r.updated_at),
});
const toMsg = (r: Row): Message => ({ id: r.id, conversationId: r.conversation_id, sender: r.sender, content: r.content, metadata: r.metadata, sentAt: iso(r.sent_at) });
const toBooking = (r: Row): Booking => ({
  id: r.id, leadId: r.lead_id, calBookingUid: r.cal_booking_uid, startTime: iso(r.start_time), endTime: iso(r.end_time), meetingUrl: r.meeting_url, status: r.status,
});
const toTask = (r: Row): HitlTask => ({
  id: r.id, leadId: r.lead_id, conversationId: r.conversation_id, reason: r.reason, intent: r.intent, confidence: r.confidence,
  draftReply: r.draft_reply, status: r.status, resolvedBy: r.resolved_by, createdAt: iso(r.created_at),
});

const LEAD_COLS: Record<keyof LeadPatch, string> = {
  icpScore: "icp_score", tier: "tier", hubspotContactId: "hubspot_contact_id", hubspotDealId: "hubspot_deal_id",
  status: "status", sequenceStep: "sequence_step", timezone: "timezone",
};

/** Anything that can run a query: a pg.Pool, or the round-robin over the replica pools. */
interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}

/** Spreads queries across the read replicas, one pool per call. */
class RoundRobin implements Queryable {
  private next = 0;
  constructor(private pools: pg.Pool[]) {}
  query(sql: string, params?: unknown[]) {
    const pool = this.pools[this.next++ % this.pools.length]!;
    return pool.query(sql, params) as unknown as Promise<{ rows: Row[] }>;
  }
}

/**
 * The pure reads. PgStore inherits them (running on the primary); PgStore.reader() returns an
 * instance bound to the replicas. Keep writes out of this class.
 */
class PgReads implements StoreReader {
  constructor(protected db: Queryable) {}

  protected async one(sql: string, params: unknown[]): Promise<Row | null> {
    return (await this.db.query(sql, params)).rows[0] ?? null;
  }

  async getLead(id: string) {
    const r = await this.one("SELECT * FROM leads WHERE id = $1", [id]);
    return r ? toLead(r) : null;
  }
  async listLeads(f: { status?: Lead["status"]; tier?: Lead["tier"] } = {}) {
    const rows = (await this.db.query(
      "SELECT * FROM leads WHERE ($1::lead_status IS NULL OR status = $1) AND ($2::lead_tier IS NULL OR tier = $2) ORDER BY created_at DESC LIMIT 500",
      [f.status ?? null, f.tier ?? null],
    )).rows;
    return rows.map(toLead);
  }
  async getEnrichment(leadId: string) {
    const r = await this.one("SELECT * FROM enrichment_profiles WHERE lead_id = $1", [leadId]);
    return r
      ? { leadId: r.lead_id, industry: r.industry, employeeCount: r.employee_count, fundingStage: r.funding_stage, seniority: r.seniority,
          techStack: r.tech_stack, recentNewsSummary: r.recent_news_summary, painPoints: r.pain_points, sources: r.sources }
      : null;
  }
  async listConversations(leadId: string) {
    return (await this.db.query("SELECT * FROM conversations WHERE lead_id = $1", [leadId])).rows.map(toConv);
  }
  async listMessages(conversationId: string, limit = 50) {
    const rows = (await this.db.query(
      "SELECT * FROM (SELECT * FROM messages WHERE conversation_id = $1 ORDER BY sent_at DESC LIMIT $2) m ORDER BY sent_at ASC",
      [conversationId, limit],
    )).rows;
    return rows.map(toMsg);
  }
  async listBookings(leadId: string) {
    return (await this.db.query("SELECT * FROM bookings WHERE lead_id = $1 ORDER BY start_time", [leadId])).rows.map(toBooking);
  }
  async listHitlTasks(status?: HitlTask["status"]) {
    return (await this.db.query("SELECT * FROM hitl_tasks WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT 200", [status ?? null])).rows.map(toTask);
  }
  async countHitlTasks(status: HitlTask["status"]) {
    const r = await this.one("SELECT count(*)::int AS n FROM hitl_tasks WHERE status = $1", [status]);
    return Number(r?.n ?? 0);
  }
}

export interface PgStoreOptions {
  /** Read-replica pools (DATABASE_READ_URL). Empty = every read goes to the primary. */
  replicas?: pg.Pool[];
}

/**
 * Postgres store. Writes, transactions and every read the engine makes go to the primary pool;
 * only reader() (API GET endpoints, metrics gauges) is served by the replicas.
 */
export class PgStore extends PgReads implements Store {
  private replicas: pg.Pool[];
  private replicaReader: PgReads | null;

  constructor(private pool: pg.Pool, opts: PgStoreOptions = {}) {
    super(pool as unknown as Queryable);
    this.replicas = opts.replicas ?? [];
    this.replicaReader = this.replicas.length ? new PgReads(new RoundRobin(this.replicas)) : null;
    // An idle client dropping (failover, network blip) must not crash the process.
    for (const p of [pool, ...this.replicas]) {
      p.on("error", (err) => console.error(JSON.stringify({ msg: "postgres idle client error", error: err.message })));
    }
  }

  reader(): StoreReader {
    return this.replicaReader ?? this;
  }

  async ping() {
    await this.pool.query("SELECT 1");
  }

  poolStats(): PoolStats[] {
    const stats = (pools: pg.Pool[], pool: PoolStats["pool"]): PoolStats => ({
      pool,
      total: pools.reduce((n, p) => n + (p.totalCount ?? 0), 0),
      idle: pools.reduce((n, p) => n + (p.idleCount ?? 0), 0),
      waiting: pools.reduce((n, p) => n + (p.waitingCount ?? 0), 0),
    });
    return this.replicas.length ? [stats([this.pool], "primary"), stats(this.replicas, "replica")] : [stats([this.pool], "primary")];
  }

  async upsertLead(i: LeadInput) {
    const existing = await this.findLeadByContact({ email: i.email, phone: i.phone });
    if (existing) return { lead: existing, created: false };
    // ON CONFLICT DO NOTHING covers two concurrent submissions of the same lead.
    const row = await this.one(
      `INSERT INTO leads (id, email, phone, full_name, title, company_name, company_domain, timezone, source, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ENRICHING') ON CONFLICT DO NOTHING RETURNING *`,
      [randomUUID(), i.email, i.phone ?? null, i.fullName, i.title ?? null, i.companyName, i.companyDomain ?? null, i.timezone, i.source],
    );
    if (row) return { lead: toLead(row), created: true };
    const raced = await this.findLeadByContact({ email: i.email, phone: i.phone });
    if (!raced) throw new Error("lead insert conflicted but no existing lead found");
    return { lead: raced, created: false };
  }
  async findLeadByContact(c: { email?: string; phone?: string }) {
    const r = await this.one(
      "SELECT * FROM leads WHERE ($1::text IS NOT NULL AND email = lower($1)) OR ($2::text IS NOT NULL AND phone = $2) ORDER BY (email = lower($1)) DESC NULLS LAST LIMIT 1",
      [c.email ?? null, c.phone ?? null],
    );
    return r ? toLead(r) : null;
  }
  async updateLead(id: string, patch: LeadPatch) {
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [k, v] of Object.entries(patch)) {
      const col = LEAD_COLS[k as keyof LeadPatch];
      if (!col || v === undefined) continue;
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    }
    const r = await this.one(`UPDATE leads SET ${[...sets, "updated_at = now()"].join(", ")} WHERE id = $1 RETURNING *`, params);
    if (!r) throw new Error("lead not found");
    return toLead(r);
  }

  async saveEnrichment(p: EnrichmentProfile) {
    await this.pool.query(
      `INSERT INTO enrichment_profiles (lead_id, industry, employee_count, funding_stage, seniority, tech_stack, recent_news_summary, pain_points, sources)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (lead_id) DO UPDATE SET industry=EXCLUDED.industry, employee_count=EXCLUDED.employee_count, funding_stage=EXCLUDED.funding_stage,
         seniority=EXCLUDED.seniority, tech_stack=EXCLUDED.tech_stack, recent_news_summary=EXCLUDED.recent_news_summary,
         pain_points=EXCLUDED.pain_points, sources=EXCLUDED.sources`,
      [p.leadId, p.industry, p.employeeCount, p.fundingStage, p.seniority, JSON.stringify(p.techStack), p.recentNewsSummary, JSON.stringify(p.painPoints), JSON.stringify(p.sources)],
    );
  }

  async getOrCreateConversation(leadId: string, channel: Channel, threadId?: string) {
    const r = await this.one(
      `INSERT INTO conversations (id, lead_id, channel, thread_id) VALUES ($1,$2,$3,$4)
       ON CONFLICT (lead_id, channel) DO UPDATE SET lead_id = EXCLUDED.lead_id RETURNING *`,
      [randomUUID(), leadId, channel, threadId ?? randomUUID()],
    );
    return toConv(r!);
  }
  async getConversation(id: string) {
    const r = await this.one("SELECT * FROM conversations WHERE id = $1", [id]);
    return r ? toConv(r) : null;
  }
  async updateConversation(id: string, p: Partial<Pick<Conversation, "aiPaused" | "pausedReason" | "lastIntent">>) {
    const r = await this.one(
      `UPDATE conversations SET
         ai_paused = COALESCE($2, ai_paused),
         paused_reason = CASE WHEN $3::boolean THEN $4 ELSE paused_reason END,
         last_intent = COALESCE($5, last_intent),
         updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, p.aiPaused ?? null, "pausedReason" in p, p.pausedReason ?? null, p.lastIntent ?? null],
    );
    if (!r) throw new Error("conversation not found");
    return toConv(r);
  }
  async pauseAllConversations(leadId: string, reason: string) {
    await this.pool.query("UPDATE conversations SET ai_paused = true, paused_reason = $2, updated_at = now() WHERE lead_id = $1", [leadId, reason]);
  }

  async addMessage(conversationId: string, sender: Sender, content: string, metadata: Record<string, unknown> = {}) {
    const r = await this.one(
      "INSERT INTO messages (id, conversation_id, sender, content, metadata) VALUES ($1,$2,$3,$4,$5) RETURNING *",
      [randomUUID(), conversationId, sender, content, JSON.stringify(metadata)],
    );
    return toMsg(r!);
  }

  async upsertBooking(b: Omit<Booking, "id">) {
    const r = await this.one(
      `INSERT INTO bookings (id, lead_id, cal_booking_uid, start_time, end_time, meeting_url, status) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (cal_booking_uid) DO UPDATE SET start_time=EXCLUDED.start_time, end_time=EXCLUDED.end_time,
         meeting_url=COALESCE(EXCLUDED.meeting_url, bookings.meeting_url), status=EXCLUDED.status RETURNING *`,
      [randomUUID(), b.leadId, b.calBookingUid, b.startTime, b.endTime, b.meetingUrl, b.status],
    );
    return toBooking(r!);
  }

  async createHitlTask(t: Omit<HitlTask, "id" | "status" | "resolvedBy" | "createdAt">) {
    const r = await this.one(
      "INSERT INTO hitl_tasks (id, lead_id, conversation_id, reason, intent, confidence, draft_reply) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
      [randomUUID(), t.leadId, t.conversationId, t.reason, t.intent, t.confidence, t.draftReply],
    );
    return toTask(r!);
  }
  async getHitlTask(id: string) {
    const r = await this.one("SELECT * FROM hitl_tasks WHERE id = $1", [id]);
    return r ? toTask(r) : null;
  }
  async resolveHitlTask(id: string, status: "APPROVED" | "REJECTED", by: string) {
    const r = await this.one("UPDATE hitl_tasks SET status = $2, resolved_by = $3 WHERE id = $1 AND status = 'PENDING' RETURNING *", [id, status, by]);
    return r ? toTask(r) : null;
  }

  async claimIdempotency(key: string) {
    const r = await this.one("INSERT INTO idempotency_keys (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key", [key]);
    if (r) return { claimed: true as const };
    const existing = await this.one("SELECT result FROM idempotency_keys WHERE key = $1", [key]);
    return { claimed: false as const, result: existing?.result ?? null };
  }
  async completeIdempotency(key: string, result: unknown) {
    await this.pool.query("UPDATE idempotency_keys SET result = $2 WHERE key = $1", [key, JSON.stringify(result ?? null)]);
  }
  async releaseIdempotency(key: string) {
    await this.pool.query("DELETE FROM idempotency_keys WHERE key = $1", [key]);
  }
  async close() {
    await Promise.all([this.pool, ...this.replicas].map((p) => p.end()));
  }
}
