/**
 * Minimal Stripe REST client (the subset the copilot needs). Works against api.stripe.com or the
 * mock at /mock/stripe, which serves the same shapes.
 */
import { formEncode, requestJson, type FetchLike } from "./http.js";

type List<T> = { object: "list"; data: T[]; has_more: boolean };

export type StripeSubscription = {
  id: string;
  status: string;
  current_period_start?: number;
  current_period_end?: number;
  items: {
    data: {
      current_period_start?: number;
      current_period_end?: number;
      price: { id: string; lookup_key: string | null; nickname: string | null; unit_amount: number | null; recurring: { interval: string } | null };
    }[];
  };
};

export type StripeCharge = {
  id: string;
  amount: number;
  amount_refunded: number;
  currency: string;
  status: string;
  created: number;
  description: string | null;
  invoice?: string | null;
  failure_message: string | null;
  payment_method_details?: { card?: { last4?: string } } | null;
  customer: string | null;
};

export type StripeInvoice = {
  id: string;
  status: string;
  amount_due: number;
  amount_paid: number;
  attempt_count: number;
  created: number;
};

export type StripeRefund = { id: string; amount: number; charge: string; status: string };

export class StripeBilling {
  constructor(
    private baseUrl: string,
    private secretKey: string,
    private fetchImpl: FetchLike = fetch,
  ) {}

  private get<T>(path: string) {
    return requestJson<T>("stripe", this.fetchImpl, `${this.baseUrl}${path}`, {
      headers: { Authorization: `Bearer ${this.secretKey}` },
    });
  }

  listSubscriptions(customer: string) {
    return this.get<List<StripeSubscription>>(`/v1/subscriptions?customer=${encodeURIComponent(customer)}&status=all&limit=10`).then((l) => l.data);
  }
  listCharges(customer: string, limit = 10) {
    return this.get<List<StripeCharge>>(`/v1/charges?customer=${encodeURIComponent(customer)}&limit=${limit}`).then((l) => l.data);
  }
  listInvoices(customer: string) {
    return this.get<List<StripeInvoice>>(`/v1/invoices?customer=${encodeURIComponent(customer)}&limit=10`).then((l) => l.data);
  }
  getCharge(id: string) {
    return this.get<StripeCharge>(`/v1/charges/${encodeURIComponent(id)}`);
  }

  /** Idempotency-Key makes a retried or double-clicked approval refund exactly once. */
  createRefund(input: { charge: string; amount: number; metadata: Record<string, string> }, idempotencyKey: string) {
    return requestJson<StripeRefund>("stripe", this.fetchImpl, `${this.baseUrl}/v1/refunds`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": idempotencyKey,
      },
      body: formEncode({ charge: input.charge, amount: input.amount, reason: "requested_by_customer", metadata: input.metadata }),
    });
  }
}

/** Plan name from a Stripe price (lookup_key first, then nickname). */
export function planOf(sub: StripeSubscription | undefined): string | null {
  const price = sub?.items.data[0]?.price;
  if (!price) return null;
  return (price.lookup_key ?? price.nickname ?? "").toLowerCase() || null;
}

export function periodOf(sub: StripeSubscription): { start: number | null; end: number | null } {
  const item = sub.items.data[0];
  return {
    start: sub.current_period_start ?? item?.current_period_start ?? null,
    end: sub.current_period_end ?? item?.current_period_end ?? null,
  };
}
