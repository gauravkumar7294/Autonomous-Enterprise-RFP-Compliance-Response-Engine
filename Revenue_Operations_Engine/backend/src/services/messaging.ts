/**
 * Outbound channels. WhatsApp goes through Twilio: a business-initiated first message must use an
 * approved template (Content SID); inside the 24-hour customer-service window free text is allowed.
 * Email goes through Resend, with the idempotency key forwarded so a retry never sends twice.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../core/config.js";
import { httpJson, type Outbox } from "./http.js";

export interface SendResult { providerMessageId: string; skipped?: string }

export interface WhatsAppService {
  sendTemplate(to: string, variables: Record<string, string>, fallbackBody: string, idempotencyKey: string): Promise<SendResult>;
  sendSession(to: string, body: string, idempotencyKey: string): Promise<SendResult>;
}
export interface EmailService {
  send(m: { to: string; subject: string; text: string; inReplyTo?: string; idempotencyKey: string }): Promise<SendResult>;
}

const waAddr = (phone: string) => (phone.startsWith("whatsapp:") ? phone : `whatsapp:${phone}`);

export class TwilioWhatsApp implements WhatsAppService {
  private url = `https://api.twilio.com/2010-04-01/Accounts/${config.TWILIO_ACCOUNT_SID}/Messages.json`;
  private auth = `Basic ${Buffer.from(`${config.TWILIO_ACCOUNT_SID}:${config.TWILIO_AUTH_TOKEN}`).toString("base64")}`;

  private async post(form: Record<string, string>, idempotencyKey: string): Promise<SendResult> {
    if (!config.OUTBOUND_ENABLED) return { providerMessageId: `disabled-${idempotencyKey}`, skipped: "OUTBOUND_ENABLED=false" };
    const res = await httpJson<{ sid: string }>(this.url, {
      method: "POST",
      headers: { authorization: this.auth, "content-type": "application/x-www-form-urlencoded", "I-Twilio-Idempotency-Token": idempotencyKey },
      body: new URLSearchParams({ From: config.TWILIO_WHATSAPP_FROM, ...form }).toString(),
      // A send is not safely retryable on 5xx without a provider-side idempotency guarantee.
      retries: 0,
    });
    return { providerMessageId: res.sid };
  }
  sendTemplate(to: string, variables: Record<string, string>, fallbackBody: string, key: string) {
    return config.TWILIO_TEMPLATE_SID
      ? this.post({ To: waAddr(to), ContentSid: config.TWILIO_TEMPLATE_SID, ContentVariables: JSON.stringify(variables) }, key)
      : this.post({ To: waAddr(to), Body: fallbackBody }, key);
  }
  sendSession(to: string, body: string, key: string) {
    return this.post({ To: waAddr(to), Body: body }, key);
  }
}

export class ResendEmail implements EmailService {
  async send(m: { to: string; subject: string; text: string; inReplyTo?: string; idempotencyKey: string }): Promise<SendResult> {
    if (!config.OUTBOUND_ENABLED) return { providerMessageId: `disabled-${m.idempotencyKey}`, skipped: "OUTBOUND_ENABLED=false" };
    const res = await httpJson<{ id: string }>("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${config.RESEND_API_KEY}`, "content-type": "application/json", "Idempotency-Key": m.idempotencyKey },
      body: JSON.stringify({
        from: config.EMAIL_FROM,
        to: [m.to],
        subject: m.subject,
        text: m.text,
        headers: m.inReplyTo ? { "In-Reply-To": m.inReplyTo, References: m.inReplyTo } : undefined,
      }),
      retries: 0,
    });
    return { providerMessageId: res.id };
  }
}

export class MockWhatsApp implements WhatsAppService {
  private seen = new Map<string, SendResult>();
  constructor(private outbox: Outbox) {}
  private send(kind: string, to: string, body: string, key: string, extra: Record<string, unknown> = {}) {
    const hit = this.seen.get(key);
    if (hit) return hit;
    const r = { providerMessageId: `SM${this.seen.size + 1}`.padEnd(12, "0") };
    this.seen.set(key, r);
    this.outbox.record("whatsapp", kind, { to: waAddr(to), body, ...extra });
    return r;
  }
  async sendTemplate(to: string, variables: Record<string, string>, fallbackBody: string, key: string) {
    return this.send("template", to, fallbackBody, key, { variables });
  }
  async sendSession(to: string, body: string, key: string) {
    return this.send("session", to, body, key);
  }
}

export class MockEmail implements EmailService {
  private seen = new Map<string, SendResult>();
  constructor(private outbox: Outbox) {}
  async send(m: { to: string; subject: string; text: string; inReplyTo?: string; idempotencyKey: string }) {
    const hit = this.seen.get(m.idempotencyKey);
    if (hit) return hit;
    const r = { providerMessageId: `<mock-${this.seen.size + 1}@revops.local>` };
    this.seen.set(m.idempotencyKey, r);
    this.outbox.record("email", "send", { to: m.to, subject: m.subject, text: m.text });
    return r;
  }
}

/**
 * Twilio request signature: base64(HMAC-SHA1(authToken, url + sorted key/value pairs)).
 * https://www.twilio.com/docs/usage/webhooks/webhooks-security
 */
export function verifyTwilioSignature(authToken: string, url: string, params: Record<string, string>, signature: string | undefined): boolean {
  if (!signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = createHmac("sha1", authToken).update(data).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
