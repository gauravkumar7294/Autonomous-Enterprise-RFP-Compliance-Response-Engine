import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "../core/config.js";
import { pool } from "../core/database.js";

/** Minimal forward-only SQL migration runner (Alembic equivalent). */

// Listed explicitly (not read with readdir) so serverless bundlers (Vercel) trace and ship each
// file. ADD NEW MIGRATIONS HERE; migrate.test.ts fails if a .sql file is missing from this list.
export const MIGRATIONS: { name: string; url: URL }[] = [
  { name: "001_init.sql", url: new URL("./migrations/001_init.sql", import.meta.url) },
  { name: "002_auth_ai.sql", url: new URL("./migrations/002_auth_ai.sql", import.meta.url) },
  { name: "003_password_reset.sql", url: new URL("./migrations/003_password_reset.sql", import.meta.url) },
  { name: "004_platform.sql", url: new URL("./migrations/004_platform.sql", import.meta.url) },
];

// Any constant works; every migrate process uses the same one. Serializes concurrent runners
// (many pods or serverless instances starting at once).
const MIGRATION_LOCK_ID = 727_274_001;

/**
 * Apply pending migrations under a Postgres advisory lock. The lock is session-level, so it needs a
 * direct connection: pass MIGRATION_DATABASE_URL (e.g. Neon's unpooled URL) when DATABASE_URL goes
 * through a transaction-mode pooler.
 */
export async function runMigrations(log: (msg: string) => void = console.log): Promise<void> {
  const direct = config.MIGRATION_DATABASE_URL;
  const db = direct ? new pg.Pool({ connectionString: direct, max: 2 }) : pool;
  const lock = await db.connect();
  try {
    await lock.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    try {
      await migrate(lock, log);
    } finally {
      await lock.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]).catch(() => {});
    }
  } finally {
    lock.release();
    if (db !== pool) await db.end();
  }
}

async function migrate(client: pg.PoolClient, log: (msg: string) => void) {
  await client.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
  );
  const applied = new Set(
    (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name),
  );
  for (const m of MIGRATIONS) {
    if (applied.has(m.name)) continue;
    const sql = await readFile(m.url, "utf8");
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [m.name]);
      await client.query("COMMIT");
      log(`applied ${m.name}`);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  }
}

// CLI: `npm run migrate`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runMigrations()
    .then(async () => {
      console.log("migrations up to date");
      await pool.end();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
