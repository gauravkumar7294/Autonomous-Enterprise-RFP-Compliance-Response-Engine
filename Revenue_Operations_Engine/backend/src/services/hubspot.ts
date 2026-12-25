/**
 * HubSpot CRM v3. Contact properties revops_status / revops_icp_score / revops_tier are custom
 * properties (create them once in Settings > Properties); deal stages use the default pipeline ids.
 */
import { config } from "../core/config.js";
import { HttpError, httpJson, type Outbox } from "./http.js";

export const DEAL_STAGE = {
  NEW: "appointmentscheduled",
  QUALIFIED: "qualifiedtobuy",
  MEETING_BOOKED: "presentationscheduled",
  CLOSED_LOST: "closedlost",
} as const;

export interface CrmContact { email: string; firstname: string; lastname: string; company: string; jobtitle?: string | null; phone?: string | null }

export interface HubspotService {
  upsertContact(c: CrmContact): Promise<string>;
  updateContact(id: string, props: Record<string, string | number>): Promise<void>;
  createDeal(contactId: string, d: { name: string; stage: string; priority: "high" | "medium" | "low" }): Promise<string>;
  updateDealStage(dealId: string, stage: string): Promise<void>;
  addNote(contactId: string, body: string): Promise<void>;
}

const BASE = "https://api.hubapi.com";

export class LiveHubspot implements HubspotService {
  private headers = { authorization: `Bearer ${config.HUBSPOT_ACCESS_TOKEN}`, "content-type": "application/json" };

  async upsertContact(c: CrmContact): Promise<string> {
    const properties = { email: c.email, firstname: c.firstname, lastname: c.lastname, company: c.company, ...(c.jobtitle ? { jobtitle: c.jobtitle } : {}), ...(c.phone ? { phone: c.phone } : {}) };
    try {
      const res = await httpJson<{ id: string }>(`${BASE}/crm/v3/objects/contacts`, { method: "POST", headers: this.headers, body: JSON.stringify({ properties }) });
      return res.id;
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 409) throw err;
      // Already exists: update it by email instead.
      const res = await httpJson<{ id: string }>(`${BASE}/crm/v3/objects/contacts/${encodeURIComponent(c.email)}?idProperty=email`, {
        method: "PATCH", headers: this.headers, body: JSON.stringify({ properties }),
      });
      return res.id;
    }
  }
  async updateContact(id: string, props: Record<string, string | number>) {
    await httpJson(`${BASE}/crm/v3/objects/contacts/${id}`, { method: "PATCH", headers: this.headers, body: JSON.stringify({ properties: props }) });
  }
  async createDeal(contactId: string, d: { name: string; stage: string; priority: "high" | "medium" | "low" }) {
    const res = await httpJson<{ id: string }>(`${BASE}/crm/v3/objects/deals`, {
      method: "POST",
      headers: this.headers,
      body: JSON.stringify({
        properties: { dealname: d.name, dealstage: d.stage, pipeline: config.HUBSPOT_PIPELINE_ID, hs_priority: d.priority },
        // 3 = deal-to-contact (HUBSPOT_DEFINED).
        associations: [{ to: { id: contactId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 3 }] }],
      }),
    });
    return res.id;
  }
  async updateDealStage(dealId: string, stage: string) {
    await httpJson(`${BASE}/crm/v3/objects/deals/${dealId}`, { method: "PATCH", headers: this.headers, body: JSON.stringify({ properties: { dealstage: stage } }) });
  }
  async addNote(contactId: string, body: string) {
    await httpJson(`${BASE}/crm/v3/objects/notes`, {
      method: "POST",
      headers: this.headers,
      body: JSON.stringify({
        properties: { hs_note_body: body.slice(0, 65_000), hs_timestamp: new Date().toISOString() },
        // 202 = note-to-contact (HUBSPOT_DEFINED).
        associations: [{ to: { id: contactId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 202 }] }],
      }),
    });
  }
}

export class MockHubspot implements HubspotService {
  private n = 1000;
  contacts = new Map<string, Record<string, unknown>>();
  deals = new Map<string, Record<string, unknown>>();
  constructor(private outbox: Outbox) {}
  async upsertContact(c: CrmContact) {
    const existing = [...this.contacts.entries()].find(([, v]) => v.email === c.email);
    const id = existing?.[0] ?? String(++this.n);
    this.contacts.set(id, { ...(existing?.[1] ?? {}), ...c });
    this.outbox.record("hubspot", "contact.upsert", { id, email: c.email });
    return id;
  }
  async updateContact(id: string, props: Record<string, string | number>) {
    this.contacts.set(id, { ...(this.contacts.get(id) ?? {}), ...props });
    this.outbox.record("hubspot", "contact.update", { id, ...props });
  }
  async createDeal(contactId: string, d: { name: string; stage: string; priority: string }) {
    const id = `D${++this.n}`;
    this.deals.set(id, { contactId, ...d });
    this.outbox.record("hubspot", "deal.create", { id, contactId, ...d });
    return id;
  }
  async updateDealStage(dealId: string, stage: string) {
    this.deals.set(dealId, { ...(this.deals.get(dealId) ?? {}), stage });
    this.outbox.record("hubspot", "deal.stage", { dealId, stage });
  }
  async addNote(contactId: string, body: string) {
    this.outbox.record("hubspot", "note.create", { contactId, body });
  }
}
