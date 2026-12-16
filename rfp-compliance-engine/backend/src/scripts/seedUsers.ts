import { hashPassword } from "../core/auth.js";
import { config } from "../core/config.js";
import { pool, query } from "../core/database.js";

/**
 * Development/demo accounts, one per role. Refuses to run in production.
 *   npm run seed:users
 * All share the password below; change them (or delete the users) before going live.
 */
export const DEMO_PASSWORD = "Demo@12345";
const USERS = [
  { email: "admin@demo.rfpengine.app", name: "Priya Nair", role: "ADMIN" },
  { email: "reviewer@demo.rfpengine.app", name: "Marcus Lee", role: "REVIEWER" },
  { email: "viewer@demo.rfpengine.app", name: "Dana Whitfield", role: "VIEWER" },
] as const;

if (config.NODE_ENV === "production") {
  console.error("seed:users is for development only (NODE_ENV=production).");
  process.exit(1);
}
const hash = await hashPassword(DEMO_PASSWORD);
for (const u of USERS) {
  await query(
    `INSERT INTO users (email, name, role, password_hash) VALUES ($1,$2,$3,$4)
     ON CONFLICT (email) DO UPDATE SET password_hash=EXCLUDED.password_hash, role=EXCLUDED.role, active=true,
       token_version=users.token_version+1`,
    [u.email, u.name, u.role, hash],
  );
  console.log(`✓ ${u.role.padEnd(8)} ${u.email}`);
}
console.log(`password for all: ${DEMO_PASSWORD}`);
await pool.end();
