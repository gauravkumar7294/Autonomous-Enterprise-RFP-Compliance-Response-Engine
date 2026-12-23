/**
 * Clients for the company's own services: CRM, log search, status page and identity. In production
 * these point at internal APIs (INTERNAL_API_BASE); locally at the mock under /mock/internal.
 */
import { requestJson, type FetchLike } from "./http.js";

export type CrmCustomer = { id: string; email: string; name: string; company: string; stripeCustomerId: string; crmAccountId: string };
export type CrmAccountView = { id: string; customerId: string; plan: string; owner: string; health: string; updatedAt: string; notes: string[] };
export type ApiKeyView = { id: string; prefix: string; label: string; createdAt: string; lastUsedAt: string | null; revoked: boolean };
export type LogEntry = { ts: string; level: string; service: string; event: string; message: string; requestId: string };
export type IncidentView = { id: string; title: string; startedAt: string; resolvedAt: string | null; components: string[] };

export class InternalApi {
  constructor(
    private baseUrl: string,
    private token: string,
    private fetchImpl: FetchLike = fetch,
  ) {}

  private call<T>(path: string, init: RequestInit = {}) {
    return requestJson<T>("internal", this.fetchImpl, `${this.baseUrl}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
  }

  // CRM
  lookupCustomerByEmail(email: string) {
    return this.call<{ customer: CrmCustomer | null }>(`/crm/v1/customers/lookup?email=${encodeURIComponent(email)}`).then((r) => r.customer);
  }
  getAccount(accountId: string) {
    return this.call<{ account: CrmAccountView }>(`/crm/v1/accounts/${encodeURIComponent(accountId)}`).then((r) => r.account);
  }
  updateAccountPlan(accountId: string, plan: string, idempotencyKey: string) {
    return this.call<{ account: CrmAccountView }>(`/crm/v1/accounts/${encodeURIComponent(accountId)}`, {
      method: "PATCH",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ plan }),
    }).then((r) => r.account);
  }

  // Logs + status page
  searchLogs(userId: string, since: string, level: string, search: string | null) {
    const qs = new URLSearchParams({ user_id: userId, since, level, ...(search ? { search } : {}) });
    return this.call<{ logs: LogEntry[] }>(`/logs/v1/search?${qs}`).then((r) => r.logs);
  }
  incidents(customerId: string, since: string) {
    const qs = new URLSearchParams({ customer_id: customerId, since });
    return this.call<{ incidents: IncidentView[] }>(`/status/v1/incidents?${qs}`).then((r) => r.incidents);
  }

  // Identity
  listApiKeys(userId: string) {
    return this.call<{ keys: ApiKeyView[] }>(`/identity/v1/users/${encodeURIComponent(userId)}/api-keys`).then((r) => r.keys);
  }
  rotateApiKey(keyId: string, idempotencyKey: string) {
    return this.call<{ revoked: string; replacement: ApiKeyView }>(`/identity/v1/api-keys/${encodeURIComponent(keyId)}/rotate`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: "{}",
    });
  }
  sendPasswordReset(userId: string, idempotencyKey: string) {
    return this.call<{ reset: { id: string; sentAt: string } }>(`/identity/v1/users/${encodeURIComponent(userId)}/password-reset`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: "{}",
    }).then((r) => r.reset);
  }
  recentPasswordResets(userId: string, since: string) {
    return this.call<{ resets: { id: string; sentAt: string }[] }>(
      `/identity/v1/users/${encodeURIComponent(userId)}/password-resets?since=${encodeURIComponent(since)}`,
    ).then((r) => r.resets);
  }
}
