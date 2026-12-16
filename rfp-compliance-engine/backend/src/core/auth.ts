import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "./config.js";
import { query } from "./database.js";

/**
 * Authentication with no third-party dependencies:
 * - passwords: scrypt (N=16384, r=8, p=1) with a per-user random salt
 * - sessions: HS256 JWTs carrying user id, role and token_version
 *   (bumping token_version revokes every outstanding token for that user)
 */

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export type Role = "ADMIN" | "REVIEWER" | "VIEWER";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

// ---------------------------------------------------------------- passwords

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, saltB64, keyB64] = stored.split("$");
  if (algo !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

export function validatePasswordStrength(pw: string): string | null {
  if (pw.length < 10) return "Password must be at least 10 characters";
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return "Password must contain letters and numbers";
  return null;
}

// ---------------------------------------------------------------- tokens

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

interface Claims {
  sub: string;
  role: Role;
  tv: number;
  iat: number;
  exp: number;
}

export function signToken(user: { id: string; role: Role; token_version: number }): string {
  const now = Math.floor(Date.now() / 1000);
  const claims: Claims = { sub: user.id, role: user.role, tv: user.token_version, iat: now, exp: now + config.SESSION_TTL_HOURS * 3600 };
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(claims));
  const sig = createHmac("sha256", config.JWT_SECRET).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

export function verifyToken(token: string): Claims | null {
  const [head, body, sig] = token.split(".");
  if (!head || !body || !sig) return null;
  const expected = createHmac("sha256", config.JWT_SECRET).update(`${head}.${body}`).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Claims;
    if (typeof claims.exp !== "number" || claims.exp < Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- request hooks

/** Identity used for every request while sign-in is turned off (AUTH_ENABLED=false). */
export const OPEN_ACCESS_USER: AuthUser = {
  id: "00000000-0000-0000-0000-000000000000",
  email: "admin@local",
  name: "Admin",
  role: "ADMIN",
};

/** Resolves the bearer token to an active user; 401 otherwise. With sign-in off, everyone is the built-in admin. */
export async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  if (!config.AUTH_ENABLED) {
    req.user = OPEN_ACCESS_USER;
    return;
  }
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  const claims = token ? verifyToken(token) : null;
  if (!claims) return reply.code(401).send({ error: "unauthorized" });

  const [u] = await query<AuthUser & { active: boolean; token_version: number }>(
    "SELECT id, email, name, role, active, token_version FROM users WHERE id=$1",
    [claims.sub],
  );
  if (!u || !u.active || u.token_version !== claims.tv) return reply.code(401).send({ error: "unauthorized" });
  req.user = { id: u.id, email: u.email, name: u.name, role: u.role };
}

const RANK: Record<Role, number> = { VIEWER: 0, REVIEWER: 1, ADMIN: 2 };

/** preHandler: require at least the given role (ADMIN > REVIEWER > VIEWER). */
export const requireRole = (min: Role) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (!req.user) return reply.code(401).send({ error: "unauthorized" });
  if (RANK[req.user.role] < RANK[min]) return reply.code(403).send({ error: `requires ${min.toLowerCase()} role` });
};

// ---------------------------------------------------------------- login throttling

const attempts = new Map<string, { count: number; until: number }>();
const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 8;

/** In-memory brute-force guard per IP+email. Use a shared store (Redis) when running several API replicas. */
export function loginThrottled(key: string): boolean {
  const a = attempts.get(key);
  return !!a && a.count >= MAX_ATTEMPTS && a.until > Date.now();
}
export function recordLoginFailure(key: string) {
  const a = attempts.get(key);
  if (!a || a.until < Date.now()) attempts.set(key, { count: 1, until: Date.now() + WINDOW_MS });
  else a.count++;
}
export function clearLoginFailures(key: string) {
  attempts.delete(key);
}
