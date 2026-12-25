import pg from "pg";
import { config } from "./config.js";

// NUMERIC comes back as a string by default; money math happens in Decimal, so keep it a string
// and let callers parse. BIGINT (audit ids) also stays a string.
const ssl = config.DB_SSL === "require" ? { rejectUnauthorized: true } : undefined;

/** Writer pool: every write, and reads that must see their own writes. */
export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: config.DB_POOL_MAX, ssl });

/**
 * Reader pool: the Aurora reader endpoint, which load-balances across however many read replicas
 * are running (replica autoscaling adds/removes them). Replica lag is milliseconds, which is fine
 * for queue lists, stats and copilot lookups; workflows and decisions keep using `pool`.
 */
export const readPool = config.DATABASE_READ_URL
  ? new pg.Pool({ connectionString: config.DATABASE_READ_URL, max: config.DB_READ_POOL_MAX, ssl })
  : pool;

export type Queryable = Pick<pg.Pool, "query"> | pg.PoolClient;

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
  db: Queryable = pool,
): Promise<T[]> {
  const res = await db.query<T>(text, params);
  return res.rows;
}

export async function queryOne<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
  db: Queryable = pool,
): Promise<T | null> {
  const rows = await query<T>(text, params, db);
  return rows[0] ?? null;
}

/** Runs fn in a transaction; rolls back if it throws. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Closes both pools (once each, even when they are the same pool). */
export async function closePools(): Promise<void> {
  await pool.end();
  if (readPool !== pool) await readPool.end();
}
