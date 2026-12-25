import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApp } from "./buildApp.js";
import { makeEngine, PERSONAS } from "./testing/harness.js";

const KEY = { "x-api-key": "test-internal-key" };

function setup() {
  const h = makeEngine();
  return { ...h, app: buildApp(h.engine) };
}

describe("HTTP API", () => {
  it("health check is open and reports provider modes", async () => {
    const { app } = setup();
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, llm: "heuristic", providers: { hubspot: "mock" } });
  });

  it("rejects internal endpoints without the API key", async () => {
    const { app } = setup();
    const res = await app.inject({ method: "POST", url: "/leads/ingest", payload: { lead: PERSONAS.hot } });
    expect(res.statusCode).toBe(401);
  });

  it("validates input and explains what is wrong", async () => {
    const { app } = setup();
    const res = await app.inject({ method: "POST", url: "/leads/ingest", headers: KEY, payload: { lead: { ...PERSONAS.hot, email: "nope", phone: "07700 900123", timezone: "Mars/Olympus" } } });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues.map((i: any) => i.path).sort()).toEqual(["lead.email", "lead.phone", "lead.timezone"]);
  });

  it("ingests a lead and returns the routing decision n8n switches on", async () => {
    const { app } = setup();
    const res = await app.inject({ method: "POST", url: "/leads/ingest", headers: KEY, payload: { lead: PERSONAS.hot } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ tier: "TIER_1_HOT", nextAction: "WHATSAPP_SENT", channel: "WHATSAPP" });
    const detail = await app.inject({ method: "GET", url: `/leads/${res.json().leadId}`, headers: KEY });
    expect(detail.json().conversations[0].messages).toHaveLength(1);
    expect(detail.json().enrichment.techStack).toContain("HubSpot");
  });

  it("ingests a CSV batch and reports per-row results", async () => {
    const { app } = setup();
    const res = await app.inject({ method: "POST", url: "/leads/batch", headers: KEY, payload: { leads: [PERSONAS.warm, PERSONAS.cold] } });
    expect(res.json().results.map((r: any) => r.nextAction)).toEqual(["START_EMAIL_SEQUENCE", "NURTURE"]);
  });

  it("accepts a correctly signed Twilio webhook and rejects a forged one", async () => {
    const { app, engine, outbox } = setup();
    await engine.ingestLead(PERSONAS.hot);
    const params = { MessageSid: "SM123", From: `whatsapp:${PERSONAS.hot.phone}`, Body: "What does it cost?" };
    const url = "https://revops.example.com/webhooks/twilio";
    const sig = createHmac("sha1", "test-twilio-token").update(url + Object.keys(params).sort().map((k) => k + params[k as keyof typeof params]).join("")).digest("base64");
    const body = new URLSearchParams(params).toString();
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    expect((await app.inject({ method: "POST", url: "/webhooks/twilio", headers: { ...headers, "x-twilio-signature": "forged" }, payload: body })).statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: "/webhooks/twilio", headers: { ...headers, "x-twilio-signature": sig }, payload: body });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain("<Response>");
    expect(outbox.of("whatsapp", "session")).toHaveLength(1);
  });

  it("verifies the Cal.com webhook signature over the raw body", async () => {
    const { app } = setup();
    const raw = JSON.stringify({ triggerEvent: "BOOKING_CREATED", payload: { uid: "abc", attendees: [{ email: "nobody@x.com" }] } });
    const sig = createHmac("sha256", "test-cal-secret").update(raw).digest("hex");
    const headers = { "content-type": "application/json" };
    expect((await app.inject({ method: "POST", url: "/webhooks/calcom", headers: { ...headers, "x-cal-signature-256": "00" }, payload: raw })).statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: "/webhooks/calcom", headers: { ...headers, "x-cal-signature-256": sig }, payload: raw });
    expect(ok.json()).toMatchObject({ status: "IGNORED" });
  });

  it("handles a signed Slack Approve click and rejects stale or forged requests", async () => {
    const { app, engine, outbox } = setup();
    await engine.ingestLead(PERSONAS.hot);
    const r = await engine.handleInboundReply({ channel: "WHATSAPP", providerMessageId: "m1", from: PERSONAS.hot.phone, body: "Need enterprise pricing for 300 seats" });
    const body = `payload=${encodeURIComponent(JSON.stringify({ user: { username: "sam" }, actions: [{ action_id: "hitl_approve", value: r.hitlTaskId }] }))}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const sign = (t: string) => `v0=${createHmac("sha256", "test-slack-secret").update(`v0:${t}:${body}`).digest("hex")}`;
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    const stale = String(Number(ts) - 600);
    expect((await app.inject({ method: "POST", url: "/hitl/slack-actions", headers: { ...headers, "x-slack-request-timestamp": stale, "x-slack-signature": sign(stale) }, payload: body })).statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: "/hitl/slack-actions", headers: { ...headers, "x-slack-request-timestamp": ts, "x-slack-signature": sign(ts) }, payload: body });
    expect(ok.json().text).toBe("Approved and sent.");
    expect(outbox.of("whatsapp", "session")).toHaveLength(1);
  });
});
