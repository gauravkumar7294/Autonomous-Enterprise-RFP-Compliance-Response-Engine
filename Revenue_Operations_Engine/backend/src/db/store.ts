/**
 * Persistence contract. MemoryStore backs the demo and the tests; PgStore backs production.
 * Both implement exactly this interface, so the pipeline never knows which one it has.
 */
import type { Booking, Channel, Conversation, EnrichmentProfile, HitlTask, Intent, Lead, LeadStatus, Message, Sender, Tier } from "../schemas/domain.js";
import type { LeadInput } from "../schemas/api.js";
import type { PoolStats } from "../core/metrics.js";

export type LeadPatch = Partial<Pick<Lead, "icpScore" | "tier" | "hubspotContactId" | "hubspotDealId" | "status" | "sequenceStep" | "timezone">>;

export interface Store {
  /** Inserts the lead, or returns the existing one (matched on email, then phone) with created=false. */
  upsertLead(input: LeadInput): Promise<{ lead: Lead; created: boolean }>;
  getLead(id: string): Promise<Lead | null>;
  findLeadByContact(contact: { email?: string; phone?: string }): Promise<Lead | null>;
  updateLead(id: string, patch: LeadPatch): Promise<Lead>;
  listLeads(filter?: { status?: LeadStatus; tier?: Tier }): Promise<Lead[]>;

  saveEnrichment(profile: EnrichmentProfile): Promise<void>;
  getEnrichment(leadId: string): Promise<EnrichmentProfile | null>;

  getOrCreateConversation(leadId: string, channel: Channel, threadId?: string): Promise<Conversation>;
  getConversation(id: string): Promise<Conversation | null>;
  listConversations(leadId: string): Promise<Conversation[]>;
  updateConversation(id: string, patch: Partial<Pick<Conversation, "aiPaused" | "pausedReason" | "lastIntent">>): Promise<Conversation>;
  /** Pauses every conversation of the lead (opt-out, human takeover). */
  pauseAllConversations(leadId: string, reason: string): Promise<void>;

  addMessage(conversationId: string, sender: Sender, content: string, metadata?: Record<string, unknown>): Promise<Message>;
  listMessages(conversationId: string, limit?: number): Promise<Message[]>;

  upsertBooking(b: Omit<Booking, "id">): Promise<Booking>;
  listBookings(leadId: string): Promise<Booking[]>;

  createHitlTask(t: Omit<HitlTask, "id" | "status" | "resolvedBy" | "createdAt">): Promise<HitlTask>;
  getHitlTask(id: string): Promise<HitlTask | null>;
  resolveHitlTask(id: string, status: "APPROVED" | "REJECTED", by: string): Promise<HitlTask | null>;
  listHitlTasks(status?: HitlTask["status"]): Promise<HitlTask[]>;

  /**
   * Claims an idempotency key. Returns { claimed: true } for the first caller; later callers get
   * { claimed: false, result } with whatever the first caller stored via completeIdempotency.
   */
  claimIdempotency(key: string): Promise<{ claimed: true } | { claimed: false; result: unknown }>;
  completeIdempotency(key: string, result: unknown): Promise<void>;
  releaseIdempotency(key: string): Promise<void>;

  /** Number of HITL tasks in a status (used by the revops_hitl_tasks_pending gauge). Served by a read replica when one is set. */
  countHitlTasks(status: HitlTask["status"]): Promise<number>;

  /**
   * Read-only view for API GET endpoints. PgStore routes it to the read replicas (DATABASE_READ_URL)
   * when configured, otherwise it is the store itself. The pipeline (engine) never uses it: its
   * read-then-write flows always read from the primary, so replica lag can never affect a decision.
   */
  reader(): StoreReader;

  /** Readiness probe: resolves when the primary can serve queries, rejects otherwise. */
  ping(): Promise<void>;

  /** Connection pool sizes for revops_db_pool_connections (PgStore only). */
  poolStats?(): PoolStats[];

  close(): Promise<void>;
}

/** The pure reads that may be served by a replica (slightly stale data is acceptable for these). */
export type StoreReader = Pick<
  Store,
  "getLead" | "listLeads" | "getEnrichment" | "listConversations" | "listMessages" | "listBookings" | "listHitlTasks" | "countHitlTasks"
>;

export type { Intent };
