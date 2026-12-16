import { describe, expect, it } from "vitest";
import { hashPassword, signToken, validatePasswordStrength, verifyPassword, verifyToken } from "./auth.js";

describe("passwords", () => {
  it("hashes with a random salt and verifies", async () => {
    const a = await hashPassword("correct horse 42");
    const b = await hashPassword("correct horse 42");
    expect(a).not.toBe(b);
    expect(await verifyPassword("correct horse 42", a)).toBe(true);
    expect(await verifyPassword("wrong password 42", a)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });

  it("rejects weak passwords", () => {
    expect(validatePasswordStrength("short1")).toMatch(/10 characters/);
    expect(validatePasswordStrength("onlyletterslong")).toMatch(/letters and numbers/);
    expect(validatePasswordStrength("letters4ndnumbers")).toBeNull();
  });
});

describe("tokens", () => {
  const user = { id: "00000000-0000-0000-0000-000000000001", role: "REVIEWER" as const, token_version: 3 };

  it("round-trips claims", () => {
    const claims = verifyToken(signToken(user));
    expect(claims).toMatchObject({ sub: user.id, role: "REVIEWER", tv: 3 });
  });

  it("rejects tampered tokens", () => {
    const [h, b, s] = signToken(user).split(".");
    const forged = Buffer.from(JSON.stringify({ sub: user.id, role: "ADMIN", tv: 3, iat: 0, exp: 9e9 })).toString("base64url");
    expect(verifyToken(`${h}.${forged}.${s}`)).toBeNull();
    expect(verifyToken(`${h}.${b}`)).toBeNull();
    expect(verifyToken("not-a-token")).toBeNull();
  });
});
