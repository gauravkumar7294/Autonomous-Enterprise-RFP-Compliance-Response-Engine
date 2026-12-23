/**
 * Applies db/migrations/*.sql in order, once each, inside a transaction per file.
 *
 * Safe to run from many pods at once (every API replica's init container, the Helm pre-upgrade
 * hook, CI): a session-level Postgres advisory lock serializes runners, and each one re-reads
 * schema_migrations after taking the lock, so later runners find nothing left to do.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { closePools, pool } from "../core/database.js";

const dir = fileURLToPath(new URL("./migrations/", import.meta.url));
// Arbitrary constant shared by every runner of this app's migrations.
const LOCK_ID = 726_431_905;

export async function migrate(): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
      const applied = new Set((await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
      const ran: string[] = [];
      for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
        if (applied.has(file)) continue;
        const sql = readFileSync(`${dir}${file}`, "utf8");
        await client.query("BEGIN");
        try {
          await client.query(sql);
          await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK");
          throw new Error(`migration ${file} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        ran.push(file);
      }
      return ran;
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]);
    }
  } finally {
    client.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  migrate()
    .then((ran) => console.log(ran.length ? `applied: ${ran.join(", ")}` : "migrations up to date"))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => closePools());
}
