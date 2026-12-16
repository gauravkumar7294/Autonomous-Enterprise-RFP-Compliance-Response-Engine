import { config } from "../config.js";
import type { OtpRecipient, OtpSender } from "./index.js";

/**
 * Twilio Verify sender: TO BE COMPLETED when Twilio is connected.
 *
 * Twilio Verify generates, delivers and checks the code itself, so this class implements
 * both send() and check(); the app stores no code. Steps:
 *   1. npm install twilio -w backend
 *   2. Create a Verify Service in the Twilio console; set in .env:
 *        OTP_PROVIDER=twilio
 *        TWILIO_ACCOUNT_SID=AC...   TWILIO_AUTH_TOKEN=...   TWILIO_VERIFY_SERVICE_SID=VA...
 *        TWILIO_CHANNEL=sms        (or whatsapp / email)
 *   3. Give users a phone number (Settings → Team, or the `phone` column) for sms/whatsapp.
 *   4. Replace the two method bodies below with the Verify calls (verifications.create /
 *      verificationChecks.create; check Twilio's current Node docs for exact names), and
 *      return `status === "approved"` from check().
 * Nothing else in the app changes: routes, rate limits, UI and audit logging already work.
 */
export class TwilioOtpSender implements OtpSender {
  readonly name = "twilio";
  readonly channel = config.TWILIO_CHANNEL;
  readonly needsPhone = config.TWILIO_CHANNEL !== "email";

  available() {
    return Boolean(config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_VERIFY_SERVICE_SID);
  }

  /** Target address for this channel. */
  protected to(r: OtpRecipient): string {
    return this.channel === "email" ? r.email : (r.phone ?? "");
  }

  async send(_to: OtpRecipient, _code: string | null): Promise<void> {
    throw new Error("Twilio OTP is not wired up yet: see backend/src/core/otp/twilioSender.ts");
  }

  async check(_to: OtpRecipient, _code: string): Promise<boolean> {
    throw new Error("Twilio OTP is not wired up yet: see backend/src/core/otp/twilioSender.ts");
  }
}
