/**
 * Mock SaaS: one in-memory, stateful stand-in for Stripe, the CRM, the app's log store, the status
 * page, the identity service and Zendesk. The API serves it over HTTP in shapes that match the real
 * services (api/v1/mockSaas.ts), so the same provider clients talk to the mock or to production.
 *
 * Every mutation lands in `writes`, so evals can prove which writes did (and did not) happen.
 */
import { randomBytes } from "node:crypto";

export type PlanName = "free" | "starter" | "pro" | "enterprise";

export type MockCustomer = {
  id: string; // internal user id (logs, identity)
  email: string;
  name: string;
  company: string;
  stripeCustomerId: string;
  crmAccountId: string;
};

export type MockPrice = {
  id: string;
  lookup_key: PlanName;
  nickname: string;
  unit_amount: number; // cents
  interval: "month" | "year";
};

export type MockSubscription = {
  id: string;
  customer: string; // stripe customer id
  status: "active" | "trialing" | "past_due" | "canceled";
  price: MockPrice;
  current_period_start: number; // unix seconds
  current_period_end: number;
};

export type MockCharge = {
  id: string;
  customer: string;
  amount: number;
  currency: string;
  status: "succeeded" | "failed" | "pending";
  created: number;
  description: string;
  amount_refunded: number;
  invoice: string | null;
  card_last4: string;
  failure_message: string | null;
};

export type MockInvoice = {
  id: string;
  customer: string;
  status: "paid" | "open" | "uncollectible" | "void";
  amount_due: number;
  amount_paid: number;
  attempt_count: number;
  created: number;
  charge: string | null;
};

export type MockRefund = {
  id: string;
  charge: string;
  amount: number;
  created: number;
  reason: string;
  metadata: Record<string, string>;
  status: "succeeded";
};

export type CrmAccount = {
  id: string;
  customerId: string;
  plan: PlanName;
  owner: string;
  health: "green" | "yellow" | "red";
  updatedAt: string;
  notes: string[];
};

export type ApiKey = {
  id: string;
  customerId: string;
  prefix: string; // first 11 chars, e.g. ak_live_3fA
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
};

export type AppLog = {
  ts: string;
  level: "info" | "warn" | "error";
  service: string;
  userId: string;
  event: string;
  message: string;
  requestId: string;
};

export type Incident = {
  id: string;
  title: string;
  startedAt: string;
  resolvedAt: string | null;
  components: string[];
  affectedCustomerIds: string[] | "all";
};

export type ZdComment = { id: number; author: "requester" | "agent"; body: string; public: boolean; createdAt: string };
export type ZdTicket = {
  id: number;
  subject: string;
  requesterEmail: string;
  status: "new" | "open" | "pending" | "solved";
  tags: string[];
  comments: ZdComment[];
  createdAt: string;
  updatedAt: string;
};

export type PasswordReset = { id: string; customerId: string; sentAt: string };

export type WriteKind = "refund" | "crm_plan_update" | "password_reset" | "api_key_rotate" | "ticket_comment" | "ticket_update";
export type WriteRecord = {
  at: string;
  kind: WriteKind;
  target: string;
  detail: Record<string, unknown>;
  idempotencyKey: string | null;
};

export type MockSaasSeed = {
  customers: MockCustomer[];
  subscriptions: MockSubscription[];
  charges: MockCharge[];
  invoices: MockInvoice[];
  crmAccounts: CrmAccount[];
  apiKeys: ApiKey[];
  logs: AppLog[];
  incidents: Incident[];
};

export const emptySeed = (): MockSaasSeed => ({
  customers: [],
  subscriptions: [],
  charges: [],
  invoices: [],
  crmAccounts: [],
  apiKeys: [],
  logs: [],
  incidents: [],
});

export function mergeSeeds(...seeds: MockSaasSeed[]): MockSaasSeed {
  const out = emptySeed();
  for (const s of seeds) {
    for (const k of Object.keys(out) as (keyof MockSaasSeed)[]) {
      (out[k] as unknown[]).push(...(s[k] as unknown[]));
    }
  }
  // Incidents are shared across scenarios: merge affected-customer lists by id.
  const byId = new Map<string, Incident>();
  for (const inc of out.incidents) {
    const prev = byId.get(inc.id);
    if (!prev) byId.set(inc.id, { ...inc });
    else if (prev.affectedCustomerIds !== "all") {
      prev.affectedCustomerIds = inc.affectedCustomerIds === "all" ? "all" : [...new Set([...prev.affectedCustomerIds, ...inc.affectedCustomerIds])];
    }
  }
  out.incidents = [...byId.values()];
  return out;
}

export class StoreError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const rid = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex").slice(0, 14)}`;
const clone = <T>(v: T): T => structuredClone(v);

export class MockSaasStore {
  private seed: MockSaasSeed = emptySeed();
  private data: MockSaasSeed = emptySeed();
  refunds: MockRefund[] = [];
  passwordResets: PasswordReset[] = [];
  tickets = new Map<number, ZdTicket>();
  writes: WriteRecord[] = [];
  private idempotent = new Map<string, unknown>();
  private nextTicketId = 1001;
  /** Ticket ids already used by an earlier process (persisted in Postgres): never reissued. */
  private ticketIdFloor = 0;
  private nextCommentId = 1;

  constructor(seed?: MockSaasSeed, private clock: () => Date = () => new Date()) {
    if (seed) this.reset(seed);
  }

  /** Mock ticket ids restart with the process; call this so they continue past ids already stored. */
  reserveTicketIdsThrough(maxUsed: number): void {
    this.ticketIdFloor = Math.max(this.ticketIdFloor, maxUsed);
    this.nextTicketId = Math.max(this.nextTicketId, maxUsed + 1);
  }

  reset(seed: MockSaasSeed = this.seed): void {
    this.seed = clone(seed);
    this.data = clone(seed);
    this.refunds = [];
    this.passwordResets = [];
    this.tickets.clear();
    this.writes = [];
    this.idempotent.clear();
    this.nextTicketId = Math.max(1001, this.ticketIdFloor + 1);
  }

  private now = () => this.clock();
  private record(kind: WriteKind, target: string, detail: Record<string, unknown>, idempotencyKey: string | null) {
    this.writes.push({ at: this.now().toISOString(), kind, target, detail, idempotencyKey });
  }
  private once<T>(key: string | null, scope: string, fn: () => T): T {
    if (!key) return fn();
    const k = `${scope}:${key}`;
    if (this.idempotent.has(k)) return this.idempotent.get(k) as T;
    const result = fn();
    this.idempotent.set(k, result);
    return result;
  }

  // ---------------------------------------------------------------- customers / CRM
  customers(): MockCustomer[] {
    return this.data.customers;
  }
  findCustomerByEmail(email: string): MockCustomer | undefined {
    const e = email.trim().toLowerCase();
    return this.data.customers.find((c) => c.email.toLowerCase() === e);
  }
  customerById(id: string): MockCustomer | undefined {
    return this.data.customers.find((c) => c.id === id);
  }
  crmAccountByCustomer(customerId: string): CrmAccount | undefined {
    return this.data.crmAccounts.find((a) => a.customerId === customerId);
  }
  crmAccount(id: string): CrmAccount | undefined {
    return this.data.crmAccounts.find((a) => a.id === id);
  }
  updateCrmPlan(accountId: string, plan: PlanName, idempotencyKey: string | null): CrmAccount {
    return this.once(idempotencyKey, "crm", () => {
      const acc = this.crmAccount(accountId);
      if (!acc) throw new StoreError(404, "not_found", `CRM account ${accountId} not found`);
      const from = acc.plan;
      acc.plan = plan;
      acc.updatedAt = this.now().toISOString();
      acc.notes.push(`Plan changed ${from} -> ${plan} by support copilot`);
      this.record("crm_plan_update", accountId, { from, to: plan }, idempotencyKey);
      return clone(acc);
    });
  }

  // ---------------------------------------------------------------- Stripe
  stripeCustomer(id: string): MockCustomer | undefined {
    return this.data.customers.find((c) => c.stripeCustomerId === id);
  }
  subscriptions(stripeCustomerId: string): MockSubscription[] {
    return this.data.subscriptions.filter((s) => s.customer === stripeCustomerId);
  }
  charges(stripeCustomerId: string, limit = 10): MockCharge[] {
    return this.data.charges
      .filter((c) => c.customer === stripeCustomerId)
      .sort((a, b) => b.created - a.created)
      .slice(0, limit);
  }
  charge(id: string): MockCharge | undefined {
    return this.data.charges.find((c) => c.id === id);
  }
  invoices(stripeCustomerId: string, status?: string): MockInvoice[] {
    return this.data.invoices
      .filter((i) => i.customer === stripeCustomerId && (!status || i.status === status))
      .sort((a, b) => b.created - a.created);
  }
  createRefund(
    input: { charge: string; amount?: number; reason?: string; metadata?: Record<string, string> },
    idempotencyKey: string | null,
  ): MockRefund {
    return this.once(idempotencyKey, "refund", () => {
      const ch = this.charge(input.charge);
      if (!ch) throw new StoreError(404, "resource_missing", `No such charge: '${input.charge}'`);
      if (ch.status !== "succeeded") throw new StoreError(400, "charge_not_refundable", "Charge did not succeed");
      const amount = input.amount ?? ch.amount - ch.amount_refunded;
      if (!Number.isInteger(amount) || amount <= 0) throw new StoreError(400, "parameter_invalid_integer", "Invalid amount");
      if (amount > ch.amount - ch.amount_refunded) {
        throw new StoreError(400, "charge_exceeds_source_limit", "Refund amount is greater than unrefunded amount on charge");
      }
      ch.amount_refunded += amount;
      const refund: MockRefund = {
        id: rid("re"),
        charge: ch.id,
        amount,
        created: Math.floor(this.now().getTime() / 1000),
        reason: input.reason ?? "requested_by_customer",
        metadata: input.metadata ?? {},
        status: "succeeded",
      };
      this.refunds.push(refund);
      this.record("refund", ch.id, { amount, refund: refund.id, customer: ch.customer }, idempotencyKey);
      return clone(refund);
    });
  }

  // ---------------------------------------------------------------- logs / status page
  logs(userId: string, since: Date, opts: { level?: "error" | "warn" | "all"; search?: string; limit?: number } = {}): AppLog[] {
    const levels = opts.level === "error" ? ["error"] : opts.level === "warn" ? ["warn", "error"] : ["info", "warn", "error"];
    const q = opts.search?.toLowerCase();
    return this.data.logs
      .filter((l) => l.userId === userId && Date.parse(l.ts) >= since.getTime() && levels.includes(l.level))
      .filter((l) => !q || `${l.event} ${l.message} ${l.service}`.toLowerCase().includes(q))
      .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))
      .slice(0, opts.limit ?? 50);
  }
  incidents(customerId: string, since: Date): Incident[] {
    return this.data.incidents.filter(
      (i) =>
        (i.affectedCustomerIds === "all" || i.affectedCustomerIds.includes(customerId)) &&
        Date.parse(i.resolvedAt ?? this.now().toISOString()) >= since.getTime(),
    );
  }

  // ---------------------------------------------------------------- identity
  apiKeys(customerId: string): ApiKey[] {
    return this.data.apiKeys.filter((k) => k.customerId === customerId);
  }
  rotateApiKey(keyId: string, idempotencyKey: string | null): { revoked: string; replacement: ApiKey } {
    return this.once(idempotencyKey, "apikey", () => {
      const key = this.data.apiKeys.find((k) => k.id === keyId);
      if (!key) throw new StoreError(404, "not_found", `API key ${keyId} not found`);
      if (key.revoked) throw new StoreError(409, "already_revoked", "API key already revoked");
      key.revoked = true;
      const replacement: ApiKey = {
        id: rid("key"),
        customerId: key.customerId,
        prefix: `ak_live_${randomBytes(2).toString("hex").slice(0, 3)}`,
        label: `${key.label} (rotated)`,
        createdAt: this.now().toISOString(),
        lastUsedAt: null,
        revoked: false,
      };
      this.data.apiKeys.push(replacement);
      this.record("api_key_rotate", keyId, { replacement: replacement.id, customerId: key.customerId }, idempotencyKey);
      return { revoked: keyId, replacement: clone(replacement) };
    });
  }
  sendPasswordReset(customerId: string, idempotencyKey: string | null): PasswordReset {
    return this.once(idempotencyKey, "pwreset", () => {
      if (!this.customerById(customerId)) throw new StoreError(404, "not_found", "Unknown user");
      const reset: PasswordReset = { id: rid("pwr"), customerId, sentAt: this.now().toISOString() };
      this.passwordResets.push(reset);
      this.record("password_reset", customerId, { reset: reset.id }, idempotencyKey);
      return clone(reset);
    });
  }
  recentPasswordResets(customerId: string, since: Date): PasswordReset[] {
    return this.passwordResets.filter((r) => r.customerId === customerId && Date.parse(r.sentAt) >= since.getTime());
  }

  // ---------------------------------------------------------------- Zendesk
  createTicket(input: { subject: string; body: string; requesterEmail: string }): ZdTicket {
    const now = this.now().toISOString();
    const t: ZdTicket = {
      id: this.nextTicketId++,
      subject: input.subject,
      requesterEmail: input.requesterEmail,
      status: "new",
      tags: [],
      comments: [{ id: this.nextCommentId++, author: "requester", body: input.body, public: true, createdAt: now }],
      createdAt: now,
      updatedAt: now,
    };
    this.tickets.set(t.id, t);
    return clone(t);
  }
  ticket(id: number): ZdTicket | undefined {
    const t = this.tickets.get(id);
    return t && clone(t);
  }
  /** Requester follow-up (not a write by the copilot, so not recorded in `writes`). */
  addRequesterComment(id: number, body: string): ZdTicket {
    const t = this.tickets.get(id);
    if (!t) throw new StoreError(404, "RecordNotFound", "Not found");
    t.comments.push({ id: this.nextCommentId++, author: "requester", body, public: true, createdAt: this.now().toISOString() });
    t.status = "open";
    t.updatedAt = this.now().toISOString();
    return clone(t);
  }
  updateTicket(
    id: number,
    update: { comment?: { body: string; public: boolean }; status?: ZdTicket["status"]; tags?: string[]; additionalTags?: string[] },
    idempotencyKey: string | null,
  ): ZdTicket {
    return this.once(idempotencyKey, "ticket", () => {
      const t = this.tickets.get(id);
      if (!t) throw new StoreError(404, "RecordNotFound", "Not found");
      if (update.comment) {
        t.comments.push({ id: this.nextCommentId++, author: "agent", body: update.comment.body, public: update.comment.public, createdAt: this.now().toISOString() });
        this.record("ticket_comment", String(id), { public: update.comment.public, length: update.comment.body.length }, idempotencyKey);
      }
      if (update.status || update.tags || update.additionalTags) {
        if (update.status) t.status = update.status;
        if (update.tags) t.tags = [...new Set(update.tags)];
        if (update.additionalTags) t.tags = [...new Set([...t.tags, ...update.additionalTags])];
        this.record("ticket_update", String(id), { status: update.status, tags: t.tags }, idempotencyKey);
      }
      t.updatedAt = this.now().toISOString();
      return clone(t);
    });
  }

  /** Snapshot for the operator UI ("what does the CRM say now?"). */
  snapshot() {
    return {
      customers: this.data.customers.map((c) => ({
        ...c,
        crmPlan: this.crmAccountByCustomer(c.id)?.plan ?? null,
        stripePlan: this.subscriptions(c.stripeCustomerId).find((s) => s.status === "active" || s.status === "trialing")?.price.lookup_key ?? null,
      })),
      refunds: this.refunds,
      passwordResets: this.passwordResets,
      writes: this.writes.slice(-100),
    };
  }
}
