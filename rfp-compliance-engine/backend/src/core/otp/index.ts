import { config } from "../config.js";

/**
 * Pluggable delivery for password-reset one-time codes.
 *
 * Two shapes are supported, so any vendor fits:
 * - "we generate, you deliver": implement send() only. The app creates the 6-digit code,
 *   stores a hash, and checks it itself (plain SMS APIs, SendGrid, SES…).
 * - "you generate and check": also implement check(). The app never sees the code; it calls
 *   check() on submit (Twilio Verify works this way).
 */
export interface OtpRecipient {
  email: string;
  phone: string | null;
  name: string;
}

export interface OtpSender {
  readonly name: string;
  /** Channel reported to the user ("sms", "email"…). */
  readonly channel: string;
  /** Usable in this environment? (e.g. the console sender is refused in production) */
  available(): boolean;
  /** Needs a phone number on the user record? */
  readonly needsPhone: boolean;
  send(to: OtpRecipient, code: string | null): Promise<void>;
  /** Present only when the provider verifies codes itself. */
  check?(to: OtpRecipient, code: string): Promise<boolean>;
}

let cached: OtpSender | null = null;

export async function getOtpSender(): Promise<OtpSender> {
  if (cached) return cached;
  cached =
    config.OTP_PROVIDER === "twilio"
      ? new (await import("./twilioSender.js")).TwilioOtpSender()
      : new (await import("./consoleSender.js")).ConsoleOtpSender();
  return cached;
}

/** For tests. */
export function setOtpSender(s: OtpSender | null) {
  cached = s;
}

/** "priya.n@northwind.io" -> "pr•••@northwind.io", "+14155550123" -> "•••• 0123" */
export function maskDestination(to: OtpRecipient, channel: string): string {
  if (channel !== "email" && to.phone) return `•••• ${to.phone.slice(-4)}`;
  const [local = "", domain = ""] = to.email.split("@");
  return `${local.slice(0, 2)}•••@${domain}`;
}
