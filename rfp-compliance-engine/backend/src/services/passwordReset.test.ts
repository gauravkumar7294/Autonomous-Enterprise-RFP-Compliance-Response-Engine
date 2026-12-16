import { beforeEach, describe, expect, it, vi } from "vitest";

/** Exercises the reset flow against a tiny in-memory stand-in for the two tables it touches. */

const db = vi.hoisted(() => ({
  users: [] as { id: string; email: string; name: string; phone: string | null; active: boolean; password_hash: string; token_version: number }[],
  codes: [] as { id: string; user_id: string; code_hash: string | null; attempts: number; expires: number; used: boolean; created: number }[],
  audits: [] as string[],
}));

vi.mock("../db/audit.js", () => ({ audit: vi.fn(async (_t: string, _id: string, action: string) => void db.audits.push(action)) }));
vi.mock("../core/database.js", () => ({
  query: vi.fn(async (sql: string, p: unknown[] = []) => {
    const s = sql.replace(/\s+/g, " ").trim();
    if (s.startsWith("SELECT id, email, name, phone, active FROM users"))
      return db.users.filter((u) => u.email === String(p[0]).toLowerCase());
    if (s.startsWith("SELECT extract(epoch"))
      return db.codes.filter((c) => c.user_id === p[0]).sort((a, b) => b.created - a.created).slice(0, 1).map((c) => ({ age: Math.floor((Date.now() - c.created) / 1000) }));
    if (s.startsWith("UPDATE password_reset_codes SET used_at=now() WHERE user_id")) {
      db.codes.filter((c) => c.user_id === p[0]).forEach((c) => (c.used = true));
      return [];
    }
    if (s.startsWith("INSERT INTO password_reset_codes")) {
      db.codes.push({ id: `c${db.codes.length}`, user_id: p[0] as string, code_hash: p[1] as string | null, attempts: 0, expires: Date.now() + Number(p[3]) * 60_000, used: false, created: Date.now() });
      return [];
    }
    if (s.startsWith("SELECT id, code_hash, attempts FROM password_reset_codes"))
      return db.codes.filter((c) => c.user_id === p[0] && !c.used && c.expires > Date.now()).sort((a, b) => b.created - a.created).slice(0, 1).map((c) => ({ ...c }));
    if (s.startsWith("UPDATE password_reset_codes SET attempts")) {
      db.codes.find((c) => c.id === p[0])!.attempts++;
      return [];
    }
    if (s.startsWith("UPDATE password_reset_codes SET used_at=now() WHERE id")) {
      const c = db.codes.find((x) => x.id === p[0] && !x.used);
      if (c) c.used = true;
      return c ? [{ id: c.id }] : [];
    }
    if (s.startsWith("UPDATE users SET password_hash")) {
      const u = db.users.find((x) => x.id === p[0])!;
      u.password_hash = p[1] as string;
      u.token_version++;
      return [];
    }
    throw new Error(`unexpected SQL: ${s}`);
  }),
}));

const { requestPasswordReset, resetPassword, resetRateLimits } = await import("./passwordReset.js");
const { verifyPassword } = await import("../core/auth.js");

beforeEach(() => {
  resetRateLimits();
  db.codes = [];
  db.audits = [];
  db.users = [{ id: "u1", email: "admin@demo.rfpengine.app", name: "Admin", phone: null, active: true, password_hash: "x", token_version: 0 }];
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("password reset", () => {
  it("issues a code, accepts it once, changes the password and revokes sessions", async () => {
    const r = await requestPasswordReset("Admin@demo.rfpengine.app", "1.1.1.1");
    expect(r.destination).toBe("ad•••@demo.rfpengine.app");
    expect(r.dev_code).toMatch(/^\d{6}$/);
    expect(db.codes[0]!.code_hash).not.toContain(r.dev_code!); // only a hash is stored

    await resetPassword("admin@demo.rfpengine.app", r.dev_code!, "BrandNew-pass9");
    expect(await verifyPassword("BrandNew-pass9", db.users[0]!.password_hash)).toBe(true);
    expect(db.users[0]!.token_version).toBe(1);
    await expect(resetPassword("admin@demo.rfpengine.app", r.dev_code!, "Another-pass9")).rejects.toThrow(/invalid or has expired/);
    expect(db.audits).toEqual(["PASSWORD_RESET_REQUESTED", "PASSWORD_RESET"]);
  });

  it("does not reveal unknown emails", async () => {
    const r = await requestPasswordReset("nobody@example.com", "1.1.1.1");
    expect(r).toMatchObject({ destination: null, channel: "email" });
    expect(r.dev_code).toBeUndefined();
    expect(db.codes).toHaveLength(0);
  });

  it("locks the code after 5 wrong guesses", async () => {
    const r = await requestPasswordReset("admin@demo.rfpengine.app", "1.1.1.1");
    const wrong = r.dev_code === "000000" ? "111111" : "000000";
    for (let i = 4; i >= 1; i--) await expect(resetPassword("admin@demo.rfpengine.app", wrong, "BrandNew-pass9")).rejects.toThrow(`${i} attempt`);
    await expect(resetPassword("admin@demo.rfpengine.app", wrong, "BrandNew-pass9")).rejects.toThrow(/Too many/);
    await expect(resetPassword("admin@demo.rfpengine.app", r.dev_code!, "BrandNew-pass9")).rejects.toThrow(/invalid or has expired/);
  });

  it("rate-limits resends and repeated requests", async () => {
    await requestPasswordReset("admin@demo.rfpengine.app", "1.1.1.1");
    await expect(requestPasswordReset("admin@demo.rfpengine.app", "1.1.1.1")).rejects.toMatchObject({ statusCode: 429 });
  });

  it("rejects weak new passwords before touching the code", async () => {
    const r = await requestPasswordReset("admin@demo.rfpengine.app", "1.1.1.1");
    await expect(resetPassword("admin@demo.rfpengine.app", r.dev_code!, "short")).rejects.toThrow(/10 characters/);
    expect(db.codes[0]!.attempts).toBe(0);
  });
});
