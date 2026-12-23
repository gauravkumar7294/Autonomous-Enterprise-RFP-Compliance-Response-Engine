/**
 * Observability and horizontal-DB tests: the Prometheus /metrics contract (names other teams'
 * alerts and dashboards depend on), the /readyz probe, LLM call accounting, and read-replica
 * routing in PgStore with fake pools. The PGlite end-to-end replica test lives in db/pgStore.test.ts
 * so the PGlite suites run sequentially (two in parallel starve each other on slow machines).
 */
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { buildApp } from "./buildApp.js";
import type { StructuredLlm } from "./core/llm.js";
import { PgStore } from "./db/pgStore.js";
import { makeEngine, PERSONAS, replyFrom } from "./testing/harness.js";

const KEY = { "x-api-key": "test-internal-key" };

const METRIC_NAMES = [
  "revops_process_cpu_user_seconds_total",
  "revops_nodejs_heap_size_used_bytes",
  "revops_http_requests_total",
  "revops_http_request_duration_seconds",
  "revops_leads_ingested_total",
  "revops_replies_processed_total",
  "revops_outbound_messages_total",
  "revops_bookings_total",
  "revops_hitl_tasks_created_total",
  "revops_hitl_tasks_pending",
  "revops_llm_calls_total",
  "revops_llm_call_duration_seconds",
  "revops_db_pool_connections",
];

describe("GET /metrics", () => {
  it("exposes every contracted metric with bounded labels", async () => {
    const h = makeEngine();
    const app = buildApp(h.engine);
    for (const p of Object.values(PERSONAS)) await app.inject({ method: "POST", url: "/leads/ingest", headers: KEY, payload: { lead: p } });
    await app.inject({ method: "POST", url: "/leads/ingest", headers: KEY, payload: { lead: PERSONAS.hot } }); // duplicate
    const hot = (await h.store.findLeadByContact({ email: PERSONAS.hot.email }))!;
    await app.inject({ method: "GET", url: `/leads/${hot.id}`, headers: KEY });
    await h.engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Thursday at 3pm?")); // books
    await h.engine.handleInboundReply(replyFrom(PERSONAS.cold.phone, "Can you send your MSA and enterprise pricing?")); // HITL

    const res = await app.inject({ method: "GET", url: "/metrics" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    const body = res.body;
    for (const name of METRIC_NAMES) expect(body, name).toContain(`# TYPE ${name} `);

    expect(body).toContain('revops_leads_ingested_total{tier="TIER_1_HOT"} 1');
    expect(body).toContain('revops_leads_ingested_total{tier="TIER_2_WARM"} 1');
    expect(body).toContain('revops_leads_ingested_total{tier="TIER_3_NURTURE"} 1');
    expect(body).toContain('revops_leads_ingested_total{tier="DUPLICATE"} 1');
    // Route template, never the raw URL with the UUID.
    expect(body).toContain('revops_http_requests_total{method="GET",route="/leads/:id",status="200"} 1');
    expect(body).not.toContain(hot.id);
    expect(body).toContain('revops_http_request_duration_seconds_bucket{le="0.005",method="POST",route="/leads/ingest"}');
    expect(body).toContain('revops_outbound_messages_total{channel="whatsapp",mode="mock"}');
    expect(body).toContain('revops_replies_processed_total{intent="BOOKING_INTENT"} 1');
    expect(body).toContain("revops_bookings_total 1");
    expect(body).toMatch(/revops_hitl_tasks_created_total\{reason="sensitive_topic"\} 1/);
    expect(body).toContain("revops_hitl_tasks_pending 1");
  });

  it("does not count webhook retries as new replies", async () => {
    const h = makeEngine();
    await h.engine.ingestLead(PERSONAS.hot);
    const msg = replyFrom(PERSONAS.hot.phone, "Thursday at 3pm?");
    await h.engine.handleInboundReply(msg);
    await h.engine.handleInboundReply(msg);
    expect((await h.engine.metrics.repliesProcessed.get()).values).toEqual([expect.objectContaining({ value: 1, labels: { intent: "BOOKING_INTENT" } })]);
  });

  it("separate engines keep separate registries (no duplicate-registration errors)", async () => {
    const a = makeEngine();
    const b = makeEngine();
    await a.engine.ingestLead(PERSONAS.hot);
    const bodyB = await buildApp(b.engine).inject({ method: "GET", url: "/metrics" });
    expect(bodyB.body).not.toContain('revops_leads_ingested_total{tier="TIER_1_HOT"}');
  });

  it("counts LLM calls per agent: ok, fallback (unusable answer) and error (API failure)", async () => {
    let mode: "ok" | "declined" | "down" = "ok";
    const llm: StructuredLlm = {
      model: "fake",
      generate: async () => {
        if (mode === "declined") throw new Error("model declined");
        if (mode === "down") throw new Error("529 overloaded");
        return { score: 90, pain_point_hypothesis: "x", reasons: ["fit"], confidence: 0.9 } as any;
      },
    };
    const h = makeEngine({ llm });
    await h.engine.ingestLead(PERSONAS.warm);
    mode = "declined";
    await h.engine.ingestLead(PERSONAS.cold);
    mode = "down";
    await h.engine.ingestLead(PERSONAS.hot);
    const calls = (await h.engine.metrics.llmCalls.get()).values;
    const n = (agent: string, outcome: string) => calls.find((v) => v.labels.agent === agent && v.labels.outcome === outcome)?.value ?? 0;
    expect(n("icp_scorer", "ok")).toBe(1);
    expect(n("icp_scorer", "fallback")).toBe(1);
    expect(n("icp_scorer", "error")).toBe(1);
    const body = await h.engine.metrics.render();
    expect(body).toContain('revops_llm_call_duration_seconds_count{agent="icp_scorer"} 3');
  });
});

describe("GET /readyz", () => {
  it("is ready on the memory store", async () => {
    const res = await buildApp(makeEngine().engine).inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ready: true });
  });

  it("returns 503 when the store cannot answer", async () => {
    const h = makeEngine();
    h.store.ping = async () => {
      throw new Error("connection refused");
    };
    const res = await buildApp(h.engine).inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ ready: false, reason: "store_unavailable" });
  });

  it("returns 503 while draining for shutdown, while /healthz stays live", async () => {
    const app = buildApp(makeEngine().engine);
    app.markDraining();
    expect((await app.inject({ method: "GET", url: "/readyz" })).json()).toEqual({ ready: false, reason: "shutting_down" });
    expect((await app.inject({ method: "GET", url: "/healthz" })).statusCode).toBe(200);
  });
});

/** A fake pg.Pool that records the SQL it was asked to run. */
function fakePool(name: string, log: string[], rows: Record<string, unknown>[] = []) {
  const pool = {
    totalCount: 3, idleCount: 2, waitingCount: 0,
    query: async (sql: string) => {
      log.push(`${name}: ${sql.trim().split(/\s+/)[0]}`);
      return { rows };
    },
    on: () => pool,
    end: async () => undefined,
  };
  return pool as unknown as pg.Pool;
}

describe("PgStore read replicas", () => {
  it("round-robins reader() queries across replicas; writes and engine reads stay on the primary", async () => {
    const log: string[] = [];
    const store = new PgStore(fakePool("primary", log), { replicas: [fakePool("r1", log), fakePool("r2", log)] });
    await store.reader().listLeads();
    await store.reader().listHitlTasks("PENDING");
    await store.reader().countHitlTasks("PENDING");
    expect(log).toEqual(["r1: SELECT", "r2: SELECT", "r1: SELECT"]);

    log.length = 0;
    await store.getLead("00000000-0000-0000-0000-000000000000");
    await store.listMessages("c1");
    await store.releaseIdempotency("k");
    await store.ping();
    expect(log.every((l) => l.startsWith("primary:"))).toBe(true);
    expect(log).toHaveLength(4);

    expect(store.poolStats()).toEqual([
      { pool: "primary", total: 3, idle: 2, waiting: 0 },
      { pool: "replica", total: 6, idle: 4, waiting: 0 },
    ]);
  });

  it("falls back to the primary when no replica is configured", async () => {
    const log: string[] = [];
    const store = new PgStore(fakePool("primary", log));
    expect(store.reader()).toBe(store);
    await store.reader().listLeads();
    expect(log).toEqual(["primary: SELECT"]);
    expect(store.poolStats()).toEqual([{ pool: "primary", total: 3, idle: 2, waiting: 0 }]);
  });
});
