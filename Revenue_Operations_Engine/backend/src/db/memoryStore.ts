import { randomUUID } from "node:crypto";
import type { LeadInput } from "../schemas/api.js";
import type { Booking, Channel, Conversation, EnrichmentProfile, HitlTask, Lead, Message, Sender } from "../schemas/domain.js";
import type { LeadPatch, Store, StoreReader } from "./store.js";

const now = () => new Date().toISOString();
const must = <T>(v: T | undefined, what: string): T => {
  if (v === undefined) throw new Error(`${what} not found`);
  return v;
};

/** In-process store for the demo and tests. Same semantics as PgStore, no durability. */
export class MemoryStore implements Store {
  leads = new Map<string, Lead>();
  enrichment = new Map<string, EnrichmentProfile>();
  conversations = new Map<string, Conversation>();
  messages: Message[] = [];
  bookings = new Map<string, Booking>();
  hitl = new Map<string, HitlTask>();
  idem = new Map<string, { result: unknown }>();

  async upsertLead(input: LeadInput) {
    const existing = await this.findLeadByContact({ email: input.email, phone: input.phone });
    if (existing) return { lead: existing, created: false };
    const lead: Lead = {
      id: randomUUID(),
      email: input.email,
      phone: input.phone ?? null,
      fullName: input.fullName,
      title: input.title ?? null,
      companyName: input.companyName,
      companyDomain: input.companyDomain ?? null,
      timezone: input.timezone,
      icpScore: null,
      tier: null,
      hubspotContactId: null,
      hubspotDealId: null,
      source: input.source,
      status: "ENRICHING",
      sequenceStep: 0,
      createdAt: now(),
      updatedAt: now(),
    };
    this.leads.set(lead.id, lead);
    return { lead: { ...lead }, created: true };
  }
  async getLead(id: string) {
    const l = this.leads.get(id);
    return l ? { ...l } : null;
  }
  async findLeadByContact(c: { email?: string; phone?: string }) {
    const email = c.email?.toLowerCase();
    for (const l of this.leads.values()) if (email && l.email === email) return { ...l };
    for (const l of this.leads.values()) if (c.phone && l.phone === c.phone) return { ...l };
    return null;
  }
  async updateLead(id: string, patch: LeadPatch) {
    const l = must(this.leads.get(id), "lead");
    Object.assign(l, patch, { updatedAt: now() });
    return { ...l };
  }
  async listLeads(f: { status?: Lead["status"]; tier?: Lead["tier"] } = {}) {
    return [...this.leads.values()].filter((l) => (!f.status || l.status === f.status) && (!f.tier || l.tier === f.tier)).map((l) => ({ ...l }));
  }

  async saveEnrichment(p: EnrichmentProfile) {
    this.enrichment.set(p.leadId, structuredClone(p));
  }
  async getEnrichment(leadId: string) {
    const p = this.enrichment.get(leadId);
    return p ? structuredClone(p) : null;
  }

  async getOrCreateConversation(leadId: string, channel: Channel, threadId?: string) {
    for (const c of this.conversations.values()) if (c.leadId === leadId && c.channel === channel) return { ...c };
    const c: Conversation = { id: randomUUID(), leadId, channel, threadId: threadId ?? randomUUID(), aiPaused: false, pausedReason: null, lastIntent: null, updatedAt: now() };
    this.conversations.set(c.id, c);
    return { ...c };
  }
  async getConversation(id: string) {
    const c = this.conversations.get(id);
    return c ? { ...c } : null;
  }
  async listConversations(leadId: string) {
    return [...this.conversations.values()].filter((c) => c.leadId === leadId).map((c) => ({ ...c }));
  }
  async updateConversation(id: string, patch: Partial<Pick<Conversation, "aiPaused" | "pausedReason" | "lastIntent">>) {
    const c = must(this.conversations.get(id), "conversation");
    Object.assign(c, patch, { updatedAt: now() });
    return { ...c };
  }
  async pauseAllConversations(leadId: string, reason: string) {
    for (const c of this.conversations.values()) if (c.leadId === leadId) Object.assign(c, { aiPaused: true, pausedReason: reason, updatedAt: now() });
  }

  async addMessage(conversationId: string, sender: Sender, content: string, metadata: Record<string, unknown> = {}) {
    const m: Message = { id: randomUUID(), conversationId, sender, content, metadata, sentAt: now() };
    this.messages.push(m);
    return { ...m };
  }
  async listMessages(conversationId: string, limit = 50) {
    return this.messages.filter((m) => m.conversationId === conversationId).slice(-limit).map((m) => ({ ...m }));
  }

  async upsertBooking(b: Omit<Booking, "id">) {
    const existing = [...this.bookings.values()].find((x) => x.calBookingUid === b.calBookingUid);
    const booking: Booking = { ...b, id: existing?.id ?? randomUUID() };
    this.bookings.set(booking.id, booking);
    return { ...booking };
  }
  async listBookings(leadId: string) {
    return [...this.bookings.values()].filter((b) => b.leadId === leadId).map((b) => ({ ...b }));
  }

  async createHitlTask(t: Omit<HitlTask, "id" | "status" | "resolvedBy" | "createdAt">) {
    const task: HitlTask = { ...t, id: randomUUID(), status: "PENDING", resolvedBy: null, createdAt: now() };
    this.hitl.set(task.id, task);
    return { ...task };
  }
  async getHitlTask(id: string) {
    const t = this.hitl.get(id);
    return t ? { ...t } : null;
  }
  async resolveHitlTask(id: string, status: "APPROVED" | "REJECTED", by: string) {
    const t = this.hitl.get(id);
    // Only a PENDING task can be resolved: a double-click on the Slack button is a no-op.
    if (!t || t.status !== "PENDING") return null;
    Object.assign(t, { status, resolvedBy: by });
    return { ...t };
  }
  async listHitlTasks(status?: HitlTask["status"]) {
    return [...this.hitl.values()].filter((t) => !status || t.status === status).map((t) => ({ ...t }));
  }

  async claimIdempotency(key: string) {
    const hit = this.idem.get(key);
    if (hit) return { claimed: false as const, result: hit.result };
    this.idem.set(key, { result: null });
    return { claimed: true as const };
  }
  async completeIdempotency(key: string, result: unknown) {
    this.idem.set(key, { result });
  }
  async releaseIdempotency(key: string) {
    this.idem.delete(key);
  }
  async countHitlTasks(status: HitlTask["status"]) {
    let n = 0;
    for (const t of this.hitl.values()) if (t.status === status) n++;
    return n;
  }
  reader(): StoreReader {
    return this;
  }
  /** Always ready: there is nothing to connect to. */
  async ping() {}

  async close() {}
}
