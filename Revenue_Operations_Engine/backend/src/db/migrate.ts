/** Applies db/migrations/*.sql once each, in order. An advisory lock makes concurrent runners safe. */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "../core/config.js";

const dir = fileURLToPath(new URL("./migrations/", import.meta.url));
const LOCK_ID = 481_220_337;

export async function migrate(pool: pg.Pool): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    try {
      await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
      const applied = new Set((await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
      const ran: string[] = [];
      for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
        if (applied.has(file)) continue;
        await client.query("BEGIN");
        try {
          await client.query(readFileSync(`${dir}${file}`, "utf8"));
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

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/").replace(/^([A-Za-z]):/, "/$1:")}` || process.argv[1]?.endsWith("migrate.ts")) {
  const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
  migrate(pool)
    .then((ran) => console.log(JSON.stringify({ msg: "migrations applied", ran })))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
