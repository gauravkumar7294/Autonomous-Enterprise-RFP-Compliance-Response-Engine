import { hashPassword, validatePasswordStrength } from "../core/auth.js";
import { pool, query } from "../core/database.js";

/**
 * Create or reset a user from the command line (for first deploy or lockout recovery):
 *   npm run create-admin -- admin@company.com "Jane Admin" 'S3cure-password'
 */
const [email, name, password, role = "ADMIN"] = process.argv.slice(2);
if (!email || !name || !password) {
  console.error('usage: npm run create-admin -- <email> "<name>" <password> [ADMIN|REVIEWER|VIEWER]');
  process.exit(1);
}
const weak = validatePasswordStrength(password);
if (weak) {
  console.error(weak);
  process.exit(1);
}
await query(
  `INSERT INTO users (email, name, password_hash, role) VALUES (lower($1), $2, $3, $4)
   ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name, password_hash=EXCLUDED.password_hash, role=EXCLUDED.role,
     active=true, token_version=users.token_version+1`,
  [email, name, await hashPassword(password), role],
);
console.log(`✓ ${role} ${email.toLowerCase()} ready`);
await pool.end();
