import pg from "pg";
import { config } from "./config.js";

// BIGINT (audit ids) stays a string; money is stored as integer cents.
const ssl = config.DB_SSL === "require" ? { rejectUnauthorized: true } : undefined;

/** Writer (Aurora cluster endpoint): every write, and reads that must see the latest state. */
export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: config.DB_POOL_MAX, ssl });

/**
 * Reader (Aurora reader endpoint, load-balanced over the autoscaled replicas): dashboards,
 * analytics, audit history. Replica lag is milliseconds, so these never back a read-then-write.
 * Without DATABASE_READ_URL it is the writer pool itself.
 */
export const readPool = config.DATABASE_READ_URL
  ? new pg.Pool({ connectionString: config.DATABASE_READ_URL, max: config.DB_READ_POOL_MAX, ssl })
  : pool;

// An idle client losing its connection (failover, network blip) must not crash the process.
for (const p of new Set([pool, readPool])) p.on("error", (err) => console.error(JSON.stringify({ msg: "postgres idle client error", error: err.message })));

export async function closePools(): Promise<void> {
  await Promise.allSettled([...new Set([pool, readPool])].map((p) => p.end()));
}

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

/** query() on the read replica. */
export const readQuery = <T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []) => query<T>(text, params, readPool);
/** queryOne() on the read replica. */
export const readQueryOne = <T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []) => queryOne<T>(text, params, readPool);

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

/** pgvector literal: '[0.1,0.2,...]'. */
export const toVector = (v: number[]) => `[${v.map((x) => (Number.isFinite(x) ? x.toFixed(6) : "0")).join(",")}]`;
