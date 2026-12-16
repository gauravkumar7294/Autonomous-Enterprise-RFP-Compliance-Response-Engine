import { config } from "../config.js";
import type { OtpRecipient, OtpSender } from "./index.js";

/** Development sender: prints the code to the API log. Refused when NODE_ENV=production. */
export class ConsoleOtpSender implements OtpSender {
  readonly name = "console";
  readonly channel = "email";
  readonly needsPhone = false;

  available() {
    return config.NODE_ENV !== "production";
  }

  async send(to: OtpRecipient, code: string | null) {
    console.log(`\n[otp] password reset code for ${to.email}: ${code}  (valid ${config.OTP_TTL_MINUTES} min)\n`);
  }
}
