import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  authenticate,
  clearLoginFailures,
  hashPassword,
  loginThrottled,
  recordLoginFailure,
  requireRole,
  signToken,
  validatePasswordStrength,
  verifyPassword,
  type Role,
} from "../core/auth.js";
import { query } from "../core/database.js";
import { audit } from "../db/audit.js";
import { requestPasswordReset, resetPassword } from "../services/passwordReset.js";

const RoleEnum = z.enum(["ADMIN", "REVIEWER", "VIEWER"]);
const Email = z.string().trim().toLowerCase().email();
/** E.164 phone for SMS codes; "" clears nothing (use null-free optional). */
const Phone = z.string().trim().regex(/^\+[1-9]\d{6,14}$/, "Phone must be in international format, e.g. +14155550123").optional();

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  token_version: number;
  password_hash: string;
  phone: string | null;
  created_at: string;
  last_login_at: string | null;
}

const publicUser = (u: UserRow) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  active: u.active,
  phone: u.phone,
  created_at: u.created_at,
  last_login_at: u.last_login_at,
});

/** Routes that work without a session: setup status, first-admin setup, login. */
export async function publicAuthRoutes(app: FastifyInstance) {
  await app.register(passwordResetRoutes);
  app.get("/auth/setup-status", async () => {
    const [r] = await query<{ n: number }>("SELECT count(*)::int AS n FROM users");
    return { needsSetup: (r?.n ?? 0) === 0 };
  });

  // One-time bootstrap: creates the first ADMIN only while the users table is empty.
  app.post("/auth/setup", async (req, reply) => {
    const body = z.object({ email: Email, name: z.string().trim().min(1), password: z.string() }).parse(req.body);
    const weak = validatePasswordStrength(body.password);
    if (weak) return reply.code(400).send({ error: weak });
    const hash = await hashPassword(body.password);
    const rows = await query<UserRow>(
      `INSERT INTO users (email, name, password_hash, role)
       SELECT $1, $2, $3, 'ADMIN' WHERE NOT EXISTS (SELECT 1 FROM users) RETURNING *`,
      [body.email, body.name, hash],
    );
    const u = rows[0];
    if (!u) return reply.code(409).send({ error: "Setup already completed" });
    await audit("user", u.id, "SETUP_ADMIN", {}, u.email);
    return { token: signToken(u), user: publicUser(u) };
  });

  app.post("/auth/login", async (req, reply) => {
    const body = z.object({ email: Email, password: z.string().min(1) }).parse(req.body);
    const key = `${req.ip}|${body.email}`;
    if (loginThrottled(key)) return reply.code(429).send({ error: "Too many attempts. Try again in 15 minutes." });

    const [u] = await query<UserRow>("SELECT * FROM users WHERE lower(email)=$1", [body.email]);
    const ok = u && u.active && (await verifyPassword(body.password, u.password_hash));
    if (!ok || !u) {
      recordLoginFailure(key);
      return reply.code(401).send({ error: "Invalid email or password" });
    }
    clearLoginFailures(key);
    await query("UPDATE users SET last_login_at=now() WHERE id=$1", [u.id]);
    await audit("user", u.id, "LOGIN", {}, u.email);
    return { token: signToken(u), user: publicUser(u) };
  });
}

/** Forgot-password: request a one-time code, then submit it with a new password. */
export async function passwordResetRoutes(app: FastifyInstance) {
  app.post("/auth/forgot-password", async (req) => {
    const body = z.object({ email: Email }).parse(req.body);
    return requestPasswordReset(body.email, req.ip);
  });

  app.post("/auth/reset-password", async (req) => {
    const body = z.object({ email: Email, code: z.string().trim().regex(/^\d{4,10}$/, "Enter the code from your message"), password: z.string() }).parse(req.body);
    await resetPassword(body.email, body.code, body.password);
    return { ok: true };
  });
}

/** Routes that require a session (registered behind the authenticate hook). */
export async function userRoutes(app: FastifyInstance) {
  app.get("/auth/me", async (req) => req.user);

  app.post("/auth/change-password", async (req, reply) => {
    const body = z.object({ current: z.string(), next: z.string() }).parse(req.body);
    const weak = validatePasswordStrength(body.next);
    if (weak) return reply.code(400).send({ error: weak });
    const [u] = await query<UserRow>("SELECT * FROM users WHERE id=$1", [req.user!.id]);
    if (!u || !(await verifyPassword(body.current, u.password_hash))) return reply.code(400).send({ error: "Current password is incorrect" });
    const [updated] = await query<UserRow>(
      "UPDATE users SET password_hash=$2, token_version=token_version+1 WHERE id=$1 RETURNING *",
      [u.id, await hashPassword(body.next)],
    );
    await audit("user", u.id, "PASSWORD_CHANGED", {}, u.email);
    return { token: signToken(updated!) };
  });

  // ---- user management (admins)
  const admin = { preHandler: requireRole("ADMIN") };

  app.get("/users", admin, async () => (await query<UserRow>("SELECT * FROM users ORDER BY created_at")).map(publicUser));

  app.post("/users", admin, async (req, reply) => {
    const body = z.object({ email: Email, name: z.string().trim().min(1), role: RoleEnum, password: z.string(), phone: Phone }).parse(req.body);
    const weak = validatePasswordStrength(body.password);
    if (weak) return reply.code(400).send({ error: weak });
    const rows = await query<UserRow>(
      "INSERT INTO users (email, name, role, password_hash, phone) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *",
      [body.email, body.name, body.role, await hashPassword(body.password), body.phone ?? null],
    );
    if (!rows[0]) return reply.code(409).send({ error: "A user with that email already exists" });
    await audit("user", rows[0].id, "CREATED", { role: body.role }, req.user!.email);
    return reply.code(201).send(publicUser(rows[0]));
  });

  app.patch<{ Params: { id: string } }>("/users/:id", admin, async (req, reply) => {
    const body = z.object({ role: RoleEnum.optional(), active: z.boolean().optional(), name: z.string().trim().min(1).optional(), phone: Phone }).parse(req.body);
    if (req.params.id === req.user!.id && (body.role && body.role !== "ADMIN" || body.active === false)) {
      return reply.code(400).send({ error: "You cannot demote or deactivate yourself" });
    }
    const [u] = await query<UserRow>(
      `UPDATE users SET role=COALESCE($2, role), active=COALESCE($3, active), name=COALESCE($4, name), phone=COALESCE($5, phone),
              token_version = token_version + CASE WHEN $3 = false OR ($2 IS NOT NULL AND $2 <> role) THEN 1 ELSE 0 END
       WHERE id=$1 RETURNING *`,
      [req.params.id, body.role ?? null, body.active ?? null, body.name ?? null, body.phone ?? null],
    );
    if (!u) return reply.code(404).send({ error: "not found" });
    await audit("user", u.id, "UPDATED", body, req.user!.email);
    return publicUser(u);
  });
}
