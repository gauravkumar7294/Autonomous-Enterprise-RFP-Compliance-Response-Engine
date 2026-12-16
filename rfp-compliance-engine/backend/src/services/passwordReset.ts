import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { hashPassword, validatePasswordStrength } from "../core/auth.js";
import { config } from "../core/config.js";
import { query } from "../core/database.js";
import { getOtpSender, maskDestination, type OtpRecipient } from "../core/otp/index.js";
import { audit } from "../db/audit.js";

/**
 * Forgot-password with one-time codes.
 * - Responses never reveal whether an email has an account.
 * - Codes: 6 digits, stored as an HMAC, expire after OTP_TTL_MINUTES, max 5 wrong guesses,
 *   single use; requesting a new code invalidates older ones.
 * - Rate limits: 3 requests per email and 10 per IP per 15 minutes, 60 s between resends.
 */

export const MAX_CODE_ATTEMPTS = 5;
const RESEND_SECONDS = 60;
const WINDOW_MS = 15 * 60_000;

export class ResetError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message);
  }
}

// ---------------------------------------------------------------- rate limiting (in-memory; use Redis for several replicas)
const hits = new Map<string, number[]>();
function limited(key: string, max: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  hits.set(key, list);
  if (list.length >= max) return true;
  list.push(now);
  return false;
}
/** For tests. */
export const resetRateLimits = () => hits.clear();

const hashCode = (userId: string, code: string) => createHmac("sha256", config.JWT_SECRET).update(`${userId}:${code}`).digest("hex");

interface ResetUser extends OtpRecipient {
  id: string;
  active: boolean;
}

async function findUser(email: string): Promise<ResetUser | undefined> {
  const [u] = await query<ResetUser>("SELECT id, email, name, phone, active FROM users WHERE lower(email)=lower($1)", [email]);
  return u?.active ? u : undefined;
}

export interface ForgotResult {
  channel: string;
  /** masked address, only when the account exists AND the request was sent */
  destination: string | null;
  expires_in_minutes: number;
  resend_after_seconds: number;
  /** development console provider only: the code, so local testing needs no inbox */
  dev_code?: string;
}

export async function requestPasswordReset(email: string, ip: string): Promise<ForgotResult> {
  const sender = await getOtpSender();
  if (!sender.available()) throw new ResetError("Password reset is not configured on this server. Ask an administrator.", 503);
  if (limited(`ip:${ip}`, 10) || limited(`email:${email.toLowerCase()}`, 3)) {
    throw new ResetError("Too many reset requests. Try again in 15 minutes.", 429);
  }

  const base: ForgotResult = { channel: sender.channel, destination: null, expires_in_minutes: config.OTP_TTL_MINUTES, resend_after_seconds: RESEND_SECONDS };
  const user = await findUser(email);
  // Unknown email, or no phone for an SMS channel: answer exactly as if it was sent.
  if (!user || (sender.needsPhone && !user.phone)) return base;

  const [recent] = await query<{ age: number }>(
    "SELECT extract(epoch FROM now()-created_at)::int AS age FROM password_reset_codes WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1",
    [user.id],
  );
  if (recent && recent.age < RESEND_SECONDS) {
    throw new ResetError(`Please wait ${RESEND_SECONDS - recent.age}s before requesting another code.`, 429);
  }

  const selfVerifying = typeof sender.check === "function";
  const code = selfVerifying ? null : String(randomInt(0, 1_000_000)).padStart(6, "0");
  await query("UPDATE password_reset_codes SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [user.id]);
  await query(
    `INSERT INTO password_reset_codes (user_id, code_hash, channel, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
    [user.id, code ? hashCode(user.id, code) : null, sender.channel, config.OTP_TTL_MINUTES],
  );
  await sender.send(user, code);
  await audit("user", user.id, "PASSWORD_RESET_REQUESTED", { channel: sender.channel }, user.email);

  return {
    ...base,
    destination: maskDestination(user, sender.channel),
    ...(sender.name === "console" && code ? { dev_code: code } : {}),
  };
}

export async function resetPassword(email: string, code: string, newPassword: string): Promise<void> {
  const weak = validatePasswordStrength(newPassword);
  if (weak) throw new ResetError(weak);
  const invalid = new ResetError("That code is invalid or has expired. Request a new one.");

  const user = await findUser(email);
  if (!user) throw invalid;
  const [row] = await query<{ id: string; code_hash: string | null; attempts: number }>(
    `SELECT id, code_hash, attempts FROM password_reset_codes
     WHERE user_id=$1 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
    [user.id],
  );
  if (!row || row.attempts >= MAX_CODE_ATTEMPTS) throw invalid;

  // Count the attempt before checking, so parallel guesses can't exceed the limit.
  await query("UPDATE password_reset_codes SET attempts=attempts+1 WHERE id=$1", [row.id]);

  const sender = await getOtpSender();
  let ok: boolean;
  if (row.code_hash) {
    const a = Buffer.from(hashCode(user.id, code.trim()));
    const b = Buffer.from(row.code_hash);
    ok = a.length === b.length && timingSafeEqual(a, b);
  } else if (sender.check) {
    ok = await sender.check(user, code.trim());
  } else ok = false;

  if (!ok) {
    const left = MAX_CODE_ATTEMPTS - row.attempts - 1;
    throw new ResetError(left > 0 ? `Incorrect code. ${left} attempt${left === 1 ? "" : "s"} left.` : "Too many incorrect attempts. Request a new code.");
  }

  // Single use, and signs the user out of every existing session.
  const used = await query("UPDATE password_reset_codes SET used_at=now() WHERE id=$1 AND used_at IS NULL RETURNING id", [row.id]);
  if (!used.length) throw invalid;
  await query("UPDATE users SET password_hash=$2, token_version=token_version+1 WHERE id=$1", [user.id, await hashPassword(newPassword)]);
  await audit("user", user.id, "PASSWORD_RESET", {}, user.email);
}
