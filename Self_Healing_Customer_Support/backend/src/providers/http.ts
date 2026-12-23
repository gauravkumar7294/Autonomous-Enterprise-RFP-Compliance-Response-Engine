export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class ProviderError extends Error {
  constructor(
    public provider: string,
    public status: number,
    public code: string,
    message: string,
  ) {
    super(`${provider}: ${message}`);
  }
}

/** JSON request with a timeout; non-2xx responses become ProviderError with the upstream code. */
export async function requestJson<T>(
  provider: string,
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const { timeoutMs = 10_000, ...rest } = init;
  const res = await fetchImpl(url, { ...rest, signal: rest.signal ?? AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { message: text.slice(0, 300) };
  }
  if (!res.ok) {
    const b = body as { error?: { code?: string; message?: string; type?: string } | string; message?: string; code?: string } | null;
    const err = typeof b?.error === "object" ? b.error : undefined;
    throw new ProviderError(
      provider,
      res.status,
      err?.code ?? err?.type ?? (typeof b?.error === "string" ? b.error : undefined) ?? b?.code ?? `http_${res.status}`,
      err?.message ?? b?.message ?? `HTTP ${res.status}`,
    );
  }
  return body as T;
}

/** Stripe-style form encoding, including nested metadata[key]=value. */
export function formEncode(obj: Record<string, unknown>, prefix = ""): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object" && !Array.isArray(v)) parts.push(formEncode(v as Record<string, unknown>, key));
    else parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return parts.filter(Boolean).join("&");
}
