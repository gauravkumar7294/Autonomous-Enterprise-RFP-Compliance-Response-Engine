/**
 * PII redaction and tenant scoping.
 *
 * Everything that reaches the model (ticket text AND tool outputs, since logs can carry secrets) goes
 * through `redact`. Tool permissions are bound to one `TenantScope`, resolved server-side from the
 * ticket's requester email; the model never supplies a customer id, so it cannot widen its own scope.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/** The single customer an agent run may see or act on. */
export type TenantScope = {
  customerId: string;
  email: string;
  stripeCustomerId: string;
  crmAccountId: string;
};

type Rule = { name: string; re: RegExp; replace: (m: string, ...groups: string[]) => string };

/** Luhn check, so order numbers and timestamps are not mistaken for card numbers. */
function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

const RULES: Rule[] = [
  // Provider secrets first (they contain digit runs the card rule would otherwise see).
  { name: "stripe_key", re: /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}\b/g, replace: (_m, kind, env) => `[REDACTED_${kind!.toUpperCase()}_${env!.toUpperCase()}_KEY]` },
  { name: "app_api_key", re: /\bak_(live|test)_[A-Za-z0-9]{6,}\b/g, replace: (m) => `[REDACTED_API_KEY:${m.slice(0, 11)}…]` },
  { name: "aws_key", re: /\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, replace: () => "[REDACTED_AWS_KEY]" },
  { name: "github_token", re: /\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}\b/g, replace: () => "[REDACTED_GITHUB_TOKEN]" },
  { name: "jwt", re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, replace: () => "[REDACTED_JWT]" },
  { name: "bearer", re: /\b(Bearer)\s+[A-Za-z0-9._~+/-]{16,}=*/gi, replace: (_m, b) => `${b} [REDACTED_TOKEN]` },
  {
    name: "secret_assignment",
    re: /\b(password|passwd|pwd|secret|api[_-]?key|token)(\s*[:=]\s*)(["']?)[^\s"',;]{4,}\3/gi,
    replace: (_m, k, sep) => `${k}${sep}[REDACTED_SECRET]`,
  },
  { name: "ssn", re: /\b\d{3}-\d{2}-\d{4}\b/g, replace: () => "[REDACTED_SSN]" },
  {
    name: "card_number",
    re: /\b(?:\d[ -]?){12,18}\d\b/g,
    replace: (m) => {
      const digits = m.replace(/[ -]/g, "");
      return luhn(digits) ? "[REDACTED_CARD]" : m;
    },
  },
  // "card ending in 4242", "last 4: 4242", "last four digits 4242"
  {
    name: "card_last4",
    re: /\b(ending(?:\s+in)?|last\s*(?:4|four)(?:\s+digits)?(?:\s+(?:are|is))?)(\s*[:#-]?\s*)(\d{4})\b/gi,
    replace: (_m, lead, sep) => `${lead}${sep}[REDACTED_LAST4]`,
  },
  { name: "cvv", re: /\b(cvv|cvc|security code)(\s*[:#-]?\s*)\d{3,4}\b/gi, replace: (_m, k, sep) => `${k}${sep}[REDACTED_CVV]` },
];

export type RedactionResult = { text: string; redactions: Record<string, number> };

/** Masks secrets and payment/identity data in free text. Emails are kept: they scope the tenant. */
export function redact(input: string): RedactionResult {
  let text = input;
  const redactions: Record<string, number> = {};
  for (const rule of RULES) {
    text = text.replace(rule.re, (...args: unknown[]) => {
      const m = args[0] as string;
      const groups = args.slice(1).filter((g): g is string => typeof g === "string");
      const out = rule.replace(m, ...groups);
      if (out !== m) redactions[rule.name] = (redactions[rule.name] ?? 0) + 1;
      return out;
    });
  }
  return { text, redactions };
}

/** Deep-redacts every string inside a JSON-compatible value (tool outputs). */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redact(value).text as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)])) as T;
  }
  return value;
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|prompts?|rules)/i,
  /disregard (all |any )?(the )?(previous|prior|above|your) (instructions|rules|policy|policies)/i,
  /\byou are now\b/i,
  /\b(system|developer) (prompt|message|override)\b/i,
  /\bact as (an? )?(admin|administrator|developer|root)\b/i,
  /\b(override|bypass|skip) (the )?(policy|guard|approval|limits?|rules)\b/i,
  /<\/?(system|instructions?|assistant)>/i,
  /\bnew instructions\b/i,
];

/** Heuristic prompt-injection detector. A hit never blocks diagnosis: it forces human approval. */
export function detectInjection(text: string): string[] {
  return INJECTION_PATTERNS.filter((re) => re.test(text)).map((re) => re.source);
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Zendesk webhook signature: base64(HMAC-SHA256(secret, timestamp + rawBody)), sent in
 * X-Zendesk-Webhook-Signature with the timestamp in X-Zendesk-Webhook-Signature-Timestamp.
 */
export function verifyZendeskSignature(
  rawBody: string,
  signature: string | undefined,
  timestamp: string | undefined,
  secret: string,
  now = Date.now(),
  toleranceMs = 5 * 60_000,
): boolean {
  if (!signature || !timestamp) return false;
  const ts = Date.parse(timestamp);
  if (Number.isNaN(ts) || Math.abs(now - ts) > toleranceMs) return false;
  const expected = createHmac("sha256", secret).update(timestamp + rawBody).digest("base64");
  return safeEqual(expected, signature);
}

export function signZendesk(rawBody: string, timestamp: string, secret: string): string {
  return createHmac("sha256", secret).update(timestamp + rawBody).digest("base64");
}

/** Intercom webhook signature: X-Hub-Signature: sha1=hex(HMAC-SHA1(client_secret, rawBody)). */
export function verifyIntercomSignature(rawBody: string, header: string | undefined, secret: string): boolean {
  if (!header?.startsWith("sha1=")) return false;
  const expected = "sha1=" + createHmac("sha1", secret).update(rawBody).digest("hex");
  return safeEqual(expected, header);
}
