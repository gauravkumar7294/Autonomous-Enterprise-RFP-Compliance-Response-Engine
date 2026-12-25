/**
 * Exactly-once side effects for retried webhooks (Twilio, Cal.com, n8n). The first delivery claims
 * the key and runs; a retry gets the first result back without sending or booking again. If the
 * first run throws, the key is released so a later retry can try again.
 */
import type { Store } from "../db/store.js";

export async function withIdempotency<T>(store: Store, key: string, fn: () => Promise<T>): Promise<{ result: T; replayed: boolean }> {
  const claim = await store.claimIdempotency(key);
  if (!claim.claimed) return { result: (claim.result ?? { status: "IN_PROGRESS" }) as T, replayed: true };
  try {
    const result = await fn();
    await store.completeIdempotency(key, result);
    return { result, replayed: false };
  } catch (err) {
    await store.releaseIdempotency(key);
    throw err;
  }
}
