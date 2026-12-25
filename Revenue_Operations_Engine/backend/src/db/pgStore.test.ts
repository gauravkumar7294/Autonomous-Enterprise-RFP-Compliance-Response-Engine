/**
 * Runs the real migration SQL and the real PgStore against PGlite (Postgres compiled to WASM,
 * in-process), then drives the main engine flows through it. Same SQL, no Docker needed.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type pg from "pg";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../buildApp.js";
import { RevOpsEngine } from "../pipeline/engine.js";
import { mockProviders } from "../services/index.js";
import { MONDAY_10AM_NY, PERSONAS, replyFrom } from "../testing/harness.js";
import { PgStore } from "./pgStore.js";

async function pgEngine() {
  const db = new PGlite();
  await db.exec(readFileSync(new URL("./migrations/001_init.sql", import.meta.url), "utf8"));
  const pool = { query: (text: string, params?: unknown[]) => db.query(text, params as any[]), on: () => pool, end: () => db.close() } as unknown as pg.Pool;
  const store = new PgStore(pool);
  const providers = mockProviders();
  const clock = { now: MONDAY_10AM_NY };
  return { store, outbox: providers.outbox, clock, engine: new RevOpsEngine(store, providers, null, () => clock.now) };
}

describe("PgStore on real Postgres SQL", () => {
  let h: Awaited<ReturnType<typeof pgEngine>>;
  beforeEach(async () => {
    h = await pgEngine();
  });

  it("ingests, dedupes and routes all three tiers", async () => {
    const tiers = [];
    for (const p of Object.values(PERSONAS)) tiers.push((await h.engine.ingestLead(p)).tier);
    expect(tiers).toEqual(["TIER_1_HOT", "TIER_2_WARM", "TIER_3_NURTURE"]);
    expect((await h.engine.ingestLead(PERSONAS.hot)).duplicate).toBe(true);
    expect(await h.store.listLeads({ tier: "TIER_1_HOT" })).toHaveLength(1);
    const enrichment = await h.store.getEnrichment((await h.store.findLeadByContact({ email: PERSONAS.hot.email }))!.id);
    expect(enrichment!.techStack).toContain("HubSpot");
  });

  it("runs the email sequence with business-hour waits", async () => {
    const { leadId } = await h.engine.ingestLead(PERSONAS.warm);
    expect((await h.engine.advanceSequence(leadId)).action).toBe("WAIT_UNTIL");
    h.clock.now = new Date("2027-01-05T05:00:00Z");
    expect(await h.engine.advanceSequence(leadId)).toMatchObject({ action: "SENT", step: 1 });
    expect((await h.store.getLead(leadId))!.sequenceStep).toBe(1);
  });

  it("proposes, books by number, and is idempotent on webhook retries", async () => {
    await h.engine.ingestLead(PERSONAS.hot);
    await h.engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Can we chat Thursday afternoon?"));
    const pick = replyFrom(PERSONAS.hot.phone, "2");
    const booked = await h.engine.handleInboundReply(pick);
    const retry = await h.engine.handleInboundReply(pick);
    expect(booked.status).toBe("BOOKED");
    expect(retry).toMatchObject({ replayed: true, bookingUid: booked.bookingUid });
    expect(h.outbox.of("calcom", "booking.create")).toHaveLength(1);
    const lead = (await h.store.findLeadByContact({ phone: PERSONAS.hot.phone }))!;
    expect(lead.status).toBe("MEETING_BOOKED");
    expect((await h.store.listBookings(lead.id))[0]!.startTime).toBe("2027-01-07T15:00:00.000Z");
  });

  it("opt-out pauses conversations; HITL tasks resolve exactly once", async () => {
    const { leadId } = await h.engine.ingestLead(PERSONAS.hot);
    const r = await h.engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Can you send your MSA and enterprise pricing?"));
    expect(r.status).toBe("HITL");
    expect((await h.engine.resolveHitl({ taskId: r.hitlTaskId!, decision: "APPROVE", reviewer: "sam", resumeAutomation: true })).status).toBe("APPROVED");
    expect((await h.engine.resolveHitl({ taskId: r.hitlTaskId!, decision: "APPROVE", reviewer: "sam", resumeAutomation: true })).status).toBe("NOT_PENDING");
    const [conv] = await h.store.listConversations(leadId);
    expect(conv!.aiPaused).toBe(false);
    expect((await h.store.listMessages(conv!.id)).map((m) => m.sender)).toEqual(["AGENT", "PROSPECT", "HUMAN"]);

    await h.engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "unsubscribe"));
    expect((await h.store.listConversations(leadId)).every((c) => c.aiPaused)).toBe(true);
    expect((await h.store.getLead(leadId))!.status).toBe("UNSUBSCRIBED");
  });

  it("syncs Cal.com cancellations", async () => {
    await h.engine.ingestLead(PERSONAS.hot);
    const r = await h.engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Thursday at 3pm?"));
    const res = await h.engine.handleCalcomEvent({ triggerEvent: "BOOKING_CANCELLED", payload: { uid: r.bookingUid!, attendees: [{ email: PERSONAS.hot.email }] } });
    expect(res).toMatchObject({ status: "SYNCED", booking: "CANCELLED" });
  });
});

describe("PgStore read replicas on real Postgres SQL", () => {
  const KEY = { "x-api-key": "test-internal-key" };

  it("end to end on PGlite: API GETs hit the replica, the pipeline hits the primary", async () => {
    const db = new PGlite();
    await db.exec(readFileSync(new URL("./migrations/001_init.sql", import.meta.url), "utf8"));
    const counts = { primary: 0, replica: 0 };
    const wrap = (name: keyof typeof counts) => {
      const pool = {
        totalCount: 1, idleCount: 1, waitingCount: 0,
        query: (text: string, params?: unknown[]) => {
          counts[name]++;
          return db.query(text, params as any[]);
        },
        on: () => pool,
        end: async () => undefined,
      };
      return pool as unknown as pg.Pool;
    };
    const store = new PgStore(wrap("primary"), { replicas: [wrap("replica")] });
    const engine = new RevOpsEngine(store, mockProviders(), null, () => MONDAY_10AM_NY);
    const app = buildApp(engine);

    const ingest = await app.inject({ method: "POST", url: "/leads/ingest", headers: KEY, payload: { lead: PERSONAS.hot } });
    expect(ingest.json().tier).toBe("TIER_1_HOT");
    expect(counts.replica).toBe(0);
    const primaryAfterIngest = counts.primary;

    const list = await app.inject({ method: "GET", url: "/leads", headers: KEY });
    expect(list.json().leads).toHaveLength(1);
    const detail = await app.inject({ method: "GET", url: `/leads/${ingest.json().leadId}`, headers: KEY });
    expect(detail.json().conversations[0].messages).toHaveLength(1);
    expect(counts.primary).toBe(primaryAfterIngest);
    expect(counts.replica).toBeGreaterThanOrEqual(5);

    // HITL pending gauge runs real SQL on the replica.
    await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Can you send your MSA and enterprise pricing?"));
    const metrics = await app.inject({ method: "GET", url: "/metrics" });
    expect(metrics.body).toContain("revops_hitl_tasks_pending 1");
    expect(metrics.body).toContain('revops_db_pool_connections{pool="replica",state="total"} 1');
    expect((await app.inject({ method: "GET", url: "/readyz" })).statusCode).toBe(200);
    await db.close();
  }, 60_000);
});
