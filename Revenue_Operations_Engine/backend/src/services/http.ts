/** fetch with a timeout and retries on 429/5xx (exponential backoff, honours Retry-After). */
export class HttpError extends Error {
  constructor(readonly status: number, readonly body: string, url: string) {
    super(`HTTP ${status} from ${new URL(url).host}: ${body.slice(0, 300)}`);
  }
}

export async function httpJson<T = any>(url: string, init: RequestInit & { timeoutMs?: number; retries?: number } = {}): Promise<T> {
  const retries = init.retries ?? 2;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 15_000) });
    const text = await res.text();
    if (res.ok) return (text ? JSON.parse(text) : {}) as T;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= retries) throw new HttpError(res.status, text, url);
    const retryAfter = Number(res.headers.get("retry-after"));
    await new Promise((r) => setTimeout(r, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt));
  }
}

/** Every call a mock provider receives, for the demo, the /dev/outbox endpoint and tests. */
export interface OutboxEntry { provider: string; action: string; payload: Record<string, unknown>; at: string }
export class Outbox {
  entries: OutboxEntry[] = [];
  record(provider: string, action: string, payload: Record<string, unknown>) {
    this.entries.push({ provider, action, payload, at: new Date().toISOString() });
  }
  of(provider: string, action?: string) {
    return this.entries.filter((e) => e.provider === provider && (!action || e.action === action));
  }
}
