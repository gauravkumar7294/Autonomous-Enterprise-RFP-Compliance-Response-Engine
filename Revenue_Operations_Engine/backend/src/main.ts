import pg from "pg";
import { buildApp } from "./buildApp.js";
import { defaultLlm } from "./agents/context.js";
import { config } from "./core/config.js";
import { MemoryStore } from "./db/memoryStore.js";
import { migrate } from "./db/migrate.js";
import { PgStore } from "./db/pgStore.js";
import type { Store } from "./db/store.js";
import { RevOpsEngine } from "./pipeline/engine.js";
import { buildProviders } from "./services/index.js";

if (config.NODE_ENV === "production" && !config.INTERNAL_API_KEY) throw new Error("INTERNAL_API_KEY is required in production");

let store: Store;
if (config.STORE === "postgres") {
  const poolOpts = { max: config.DB_POOL_MAX, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30_000 };
  const primary = new pg.Pool({ connectionString: config.DATABASE_URL, ...poolOpts });
  // Migrations always run on the primary (replicas are read-only and follow it).
  await migrate(primary);
  const replicas = config.DATABASE_READ_URL.map((connectionString) => new pg.Pool({ connectionString, ...poolOpts }));
  store = new PgStore(primary, { replicas });
} else {
  store = new MemoryStore();
}

const providers = buildProviders();
const engine = new RevOpsEngine(store, providers, defaultLlm());
const app = buildApp(engine, { logger: true });

// Not awaited at top level: on Vercel the Fastify runtime takes over listen(), and a pending
// top-level await would keep the module (and so every request) from ever finishing loading.
app
  .listen({ host: "0.0.0.0", port: config.API_PORT })
  .then(() => app.log.info({ store: config.STORE, readReplicas: config.DATABASE_READ_URL.length, llm: engine.llm?.model ?? "heuristic", providers: providers.modes }, "revops engine ready"))
  .catch((err) => {
    app.log.error(err, "failed to start");
    process.exit(1);
  });

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.once(sig, async () => {
    // 1. Fail /readyz so the Service / load balancer stops sending new requests, 2. wait for that to
    // propagate, 3. finish in-flight requests and close the pools.
    app.markDraining();
    const delay = config.SHUTDOWN_DELAY_MS ?? (config.NODE_ENV === "production" ? 5000 : 0);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    await app.close();
    await store.close();
    process.exit(0);
  });
}
