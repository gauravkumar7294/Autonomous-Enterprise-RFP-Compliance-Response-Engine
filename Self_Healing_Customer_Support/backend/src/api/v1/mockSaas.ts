/**
 * Mock SaaS over HTTP: a Stripe-compatible subset (/mock/stripe/v1), a Zendesk-compatible subset
 * (/mock/zendesk/api/v2), internal CRM / logs / status / identity APIs (/mock/internal) and demo
 * admin routes (/mock/_state, /mock/_reset, /mock/_presets, ticket composer).
 *
 * The mock Zendesk fires the same webhook a real Zendesk trigger would, so the demo exercises the
 * whole pipeline: ticket -> webhook -> debounced queue -> agent -> approval card.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { MockCharge, MockSaasSeed, MockSaasStore, MockSubscription, PlanName } from "../../mock/store.js";
import { StoreError } from "../../mock/store.js";

export type TicketEvent = { ticket_id: string; customer_email: string; subject: string; message_body: string; event_id: string };

export type MockSaasOptions = {
  store: MockSaasStore;
  presets: unknown[];
  resetSeed: () => MockSaasSeed;
  /** Delivers the mock Zendesk webhook. Omitted in tests/evals. */
  deliverWebhook?: (event: TicketEvent) => Promise<void>;
};

const list = <T>(data: T[]) => ({ object: "list", data, has_more: false, url: "" });

const stripeSub = (s: MockSubscription) => ({
  id: s.id,
  object: "subscription",
  customer: s.customer,
  status: s.status,
  current_period_start: s.current_period_start,
  current_period_end: s.current_period_end,
  items: {
    object: "list",
    data: [
      {
        id: `si_${s.id.slice(4)}`,
        current_period_start: s.current_period_start,
        current_period_end: s.current_period_end,
        price: { id: s.price.id, lookup_key: s.price.lookup_key, nickname: s.price.nickname, unit_amount: s.price.unit_amount, recurring: { interval: s.price.interval } },
      },
    ],
  },
});

const stripeCharge = (c: MockCharge) => ({
  id: c.id,
  object: "charge",
  customer: c.customer,
  amount: c.amount,
  amount_refunded: c.amount_refunded,
  refunded: c.amount_refunded >= c.amount,
  currency: c.currency,
  status: c.status,
  created: c.created,
  description: c.description,
  invoice: c.invoice,
  failure_message: c.failure_message,
  payment_method_details: { type: "card", card: { last4: c.card_last4 } },
});

/** Parses Stripe-style form bodies, including metadata[key]=value. */
function parseForm(body: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of new URLSearchParams(body)) {
    const m = /^(\w+)\[(\w+)\]$/.exec(k);
    if (m) {
      const parent = (out[m[1]!] ??= {}) as Record<string, string>;
      parent[m[2]!] = v;
    } else out[k] = v;
  }
  return out;
}

function sendStoreError(reply: FastifyReply, err: unknown) {
  if (err instanceof StoreError) return reply.code(err.status).send({ error: { code: err.code, message: err.message, type: "invalid_request_error" } });
  throw err;
}

export async function mockSaasRoutes(app: FastifyInstance, opts: MockSaasOptions) {
  const { store } = opts;

  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    done(null, parseForm(body as string));
  });

  const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.headers.authorization) return reply.code(401).send({ error: { code: "unauthorized", message: "Missing credentials" } });
  };
  const idem = (req: FastifyRequest) => (req.headers["idempotency-key"] as string | undefined) ?? null;

  // ------------------------------------------------------------ Stripe
  await app.register(async (stripe) => {
    stripe.addHook("onRequest", async (req, reply) => {
      if (!req.headers.authorization?.startsWith("Bearer sk_")) {
        return reply.code(401).send({ error: { type: "invalid_request_error", code: "api_key_invalid", message: "Invalid API Key provided" } });
      }
    });
    stripe.get("/v1/subscriptions", async (req) => {
      const { customer } = req.query as { customer?: string };
      return list(customer ? store.subscriptions(customer).map(stripeSub) : []);
    });
    stripe.get("/v1/charges", async (req) => {
      const { customer, limit } = req.query as { customer?: string; limit?: string };
      return list(customer ? store.charges(customer, Number(limit ?? 10)).map(stripeCharge) : []);
    });
    stripe.get("/v1/charges/:id", async (req, reply) => {
      const ch = store.charge((req.params as { id: string }).id);
      if (!ch) return reply.code(404).send({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such charge" } });
      return stripeCharge(ch);
    });
    stripe.get("/v1/invoices", async (req) => {
      const { customer } = req.query as { customer?: string };
      return list(customer ? store.invoices(customer).map((i) => ({ object: "invoice", ...i })) : []);
    });
    stripe.post("/v1/refunds", async (req, reply) => {
      const body = (req.body ?? {}) as { charge?: string; amount?: string; reason?: string; metadata?: Record<string, string> };
      if (!body.charge) return reply.code(400).send({ error: { type: "invalid_request_error", code: "parameter_missing", message: "Missing required param: charge." } });
      try {
        const refund = store.createRefund(
          { charge: body.charge, amount: body.amount ? Number(body.amount) : undefined, reason: body.reason, metadata: body.metadata },
          idem(req),
        );
        return { object: "refund", ...refund };
      } catch (err) {
        return sendStoreError(reply, err);
      }
    });
  }, { prefix: "/mock/stripe" });

  // ------------------------------------------------------------ Zendesk
  await app.register(async (zd) => {
    zd.addHook("onRequest", requireAuth);
    const view = (id: number) => {
      const t = store.ticket(id);
      return t && { id: t.id, subject: t.subject, status: t.status, tags: t.tags, requester: { email: t.requesterEmail }, updated_at: t.updatedAt };
    };
    zd.get("/api/v2/tickets/:id.json", async (req, reply) => {
      const t = view(Number((req.params as { id: string }).id));
      return t ? { ticket: t } : reply.code(404).send({ error: "RecordNotFound" });
    });
    zd.get("/api/v2/tickets/:id/comments.json", async (req, reply) => {
      const t = store.ticket(Number((req.params as { id: string }).id));
      return t ? { comments: t.comments } : reply.code(404).send({ error: "RecordNotFound" });
    });
    zd.put("/api/v2/tickets/:id.json", async (req, reply) => {
      const id = Number((req.params as { id: string }).id);
      const { ticket } = (req.body ?? {}) as { ticket?: { comment?: { body: string; public?: boolean }; status?: "open" | "pending" | "solved"; tags?: string[]; additional_tags?: string[] } };
      if (!ticket) return reply.code(400).send({ error: "InvalidValue" });
      try {
        store.updateTicket(
          id,
          {
            comment: ticket.comment && { body: ticket.comment.body, public: ticket.comment.public ?? true },
            status: ticket.status,
            tags: ticket.tags,
            additionalTags: ticket.additional_tags,
          },
          idem(req),
        );
        return { ticket: view(id) };
      } catch (err) {
        return sendStoreError(reply, err);
      }
    });
  }, { prefix: "/mock/zendesk" });

  // ------------------------------------------------------------ internal services
  await app.register(async (internal) => {
    internal.addHook("onRequest", requireAuth);
    internal.get("/crm/v1/customers/lookup", async (req) => {
      const c = store.findCustomerByEmail(String((req.query as { email?: string }).email ?? ""));
      return { customer: c ?? null };
    });
    internal.get("/crm/v1/accounts/:id", async (req, reply) => {
      const acc = store.crmAccount((req.params as { id: string }).id);
      return acc ? { account: acc } : reply.code(404).send({ error: { code: "not_found", message: "No such account" } });
    });
    internal.patch("/crm/v1/accounts/:id", async (req, reply) => {
      const parsed = z.object({ plan: z.enum(["free", "starter", "pro", "enterprise"]) }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: { code: "invalid_plan", message: "plan must be free|starter|pro|enterprise" } });
      try {
        return { account: store.updateCrmPlan((req.params as { id: string }).id, parsed.data.plan as PlanName, idem(req)) };
      } catch (err) {
        return sendStoreError(reply, err);
      }
    });
    internal.get("/logs/v1/search", async (req) => {
      const q = req.query as { user_id?: string; since?: string; level?: "error" | "warn" | "all"; search?: string };
      const logs = q.user_id ? store.logs(q.user_id, new Date(q.since ?? 0), { level: q.level, search: q.search }) : [];
      return { logs: logs.map(({ userId: _u, ...l }) => l) };
    });
    internal.get("/status/v1/incidents", async (req) => {
      const q = req.query as { customer_id?: string; since?: string };
      const incidents = q.customer_id ? store.incidents(q.customer_id, new Date(q.since ?? 0)) : [];
      return { incidents: incidents.map(({ affectedCustomerIds: _a, ...i }) => i) };
    });
    internal.get("/identity/v1/users/:id/api-keys", async (req) => ({
      keys: store.apiKeys((req.params as { id: string }).id).map(({ customerId: _c, ...k }) => k),
    }));
    internal.post("/identity/v1/api-keys/:id/rotate", async (req, reply) => {
      try {
        const r = store.rotateApiKey((req.params as { id: string }).id, idem(req));
        const { customerId: _c, ...replacement } = r.replacement;
        return { revoked: r.revoked, replacement };
      } catch (err) {
        return sendStoreError(reply, err);
      }
    });
    internal.post("/identity/v1/users/:id/password-reset", async (req, reply) => {
      try {
        return { reset: store.sendPasswordReset((req.params as { id: string }).id, idem(req)) };
      } catch (err) {
        return sendStoreError(reply, err);
      }
    });
    internal.get("/identity/v1/users/:id/password-resets", async (req) => {
      const since = new Date(String((req.query as { since?: string }).since ?? 0));
      return { resets: store.recentPasswordResets((req.params as { id: string }).id, since) };
    });
  }, { prefix: "/mock/internal" });

  // ------------------------------------------------------------ demo admin (the mock ticketing dashboard)
  app.get("/mock/_state", async () => store.snapshot());
  app.get("/mock/_presets", async () => ({ presets: opts.presets }));
  app.post("/mock/_reset", async () => {
    store.reset(opts.resetSeed());
    return { ok: true };
  });

  const fire = (event: TicketEvent) => {
    if (!opts.deliverWebhook) return;
    opts.deliverWebhook(event).catch((err) => app.log.error({ err }, "mock webhook delivery failed"));
  };

  app.post("/mock/zendesk/_compose", async (req, reply) => {
    const parsed = z
      .object({ subject: z.string().min(1).max(200), body: z.string().min(1).max(5000), requesterEmail: z.email() })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
    const t = store.createTicket(parsed.data);
    fire({ ticket_id: String(t.id), customer_email: t.requesterEmail, subject: t.subject, message_body: parsed.data.body, event_id: `zd-${t.id}-c${t.comments.at(-1)!.id}` });
    return reply.code(201).send({ ticket: t });
  });

  app.post("/mock/zendesk/_compose/:id/followup", async (req, reply) => {
    const parsed = z.object({ body: z.string().min(1).max(5000) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
    try {
      const t = store.addRequesterComment(Number((req.params as { id: string }).id), parsed.data.body);
      fire({ ticket_id: String(t.id), customer_email: t.requesterEmail, subject: t.subject, message_body: parsed.data.body, event_id: `zd-${t.id}-c${t.comments.at(-1)!.id}` });
      return { ticket: t };
    } catch (err) {
      return sendStoreError(reply, err);
    }
  });
}
