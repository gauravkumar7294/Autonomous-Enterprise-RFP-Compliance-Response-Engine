import { describe, expect, it } from "vitest";
import { makeEngine, PERSONAS, replyFrom } from "../testing/harness.js";
import { detectOptOut } from "./optOut.js";
import { checkOutbound } from "./outputGuard.js";

describe("hard stop / opt-out", () => {
  it.each(["STOP", "stop.", "Unsubscribe", "please remove me from your list", "Don't contact me again", "Not interested, thanks", "Stop emailing me", "opt out"])(
    "catches %j",
    (text) => expect(detectOptOut(text).optOut).toBe(true),
  );
  it.each(["Can we stop by your booth at SaaStr?", "Thursday works", "I'll forward the email to our CTO", "What does it cost?"])("does not flag %j", (text) =>
    expect(detectOptOut(text).optOut).toBe(false),
  );

  it("STOP pauses every conversation, halts the drip and sends nothing back", async () => {
    const { engine, store, outbox } = makeEngine();
    const { leadId } = await engine.ingestLead(PERSONAS.hot);
    const before = outbox.entries.length;
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "STOP"));
    expect(r.status).toBe("UNSUBSCRIBED");
    expect((await store.getLead(leadId))!.status).toBe("UNSUBSCRIBED");
    expect((await store.listConversations(leadId)).every((c) => c.aiPaused)).toBe(true);
    expect(outbox.entries.slice(before).filter((e) => e.provider === "whatsapp" || e.provider === "email")).toHaveLength(0);
    expect(await engine.advanceSequence(leadId)).toMatchObject({ action: "STOP" });
    // A later message after opting out gets no automated reply either.
    expect((await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "actually what's the price?"))).status).toBe("HUMAN_OWNED");
  });

  it("an email opt-out mid-sequence stops the next step", async () => {
    const { engine, clock } = makeEngine({ now: new Date("2027-01-05T05:00:00Z") }); // 10:30 in Kolkata
    const { leadId } = await engine.ingestLead(PERSONAS.warm);
    expect(await engine.advanceSequence(leadId)).toMatchObject({ action: "SENT", step: 1 });
    await engine.handleInboundReply(replyFrom(PERSONAS.warm.email, "Please stop emailing me.", "EMAIL"));
    clock.now = new Date("2027-01-08T05:00:00Z");
    expect(await engine.advanceSequence(leadId)).toMatchObject({ action: "STOP" });
  });
});

describe("email sequence", () => {
  it("waits for the prospect's business hours, then sends 3 steps and stops", async () => {
    const { engine, clock, outbox } = makeEngine(); // Monday 20:30 in Kolkata
    const { leadId } = await engine.ingestLead(PERSONAS.warm);
    expect(await engine.advanceSequence(leadId)).toEqual({ action: "WAIT_UNTIL", until: "2027-01-05T03:30:00.000Z" }); // Tue 09:00 IST
    clock.now = new Date("2027-01-05T05:00:00Z");
    expect(await engine.advanceSequence(leadId)).toEqual({ action: "SENT", step: 1, done: false, nextDelayHours: 72 });
    expect(await engine.advanceSequence(leadId)).toEqual({ action: "SENT", step: 2, done: false, nextDelayHours: 96 });
    expect(await engine.advanceSequence(leadId)).toEqual({ action: "SENT", step: 3, done: true, nextDelayHours: null });
    expect(await engine.advanceSequence(leadId)).toMatchObject({ action: "STOP" });
    expect(outbox.of("email", "send")).toHaveLength(3);
  });

  it("any reply stops the sequence", async () => {
    const { engine } = makeEngine({ now: new Date("2027-01-05T05:00:00Z") });
    const { leadId } = await engine.ingestLead(PERSONAS.warm);
    await engine.advanceSequence(leadId);
    await engine.handleInboundReply(replyFrom(PERSONAS.warm.email, "Does it integrate with Pipedrive?", "EMAIL"));
    expect(await engine.advanceSequence(leadId)).toMatchObject({ action: "STOP" });
  });
});

describe("confidence-based human-in-the-loop", () => {
  it("routes an enterprise pricing request to Slack with a draft, sends nothing, and flags HubSpot", async () => {
    const { engine, store, outbox } = makeEngine();
    const { leadId } = await engine.ingestLead(PERSONAS.hot);
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "We have 400 reps, can you do custom enterprise pricing and send your MSA?"));
    expect(r.status).toBe("HITL");
    expect(r.reasons).toEqual(expect.arrayContaining(["custom or enterprise pricing request", "legal or contract terms"]));
    const [card] = outbox.of("slack", "approval_card");
    expect(card!.payload.taskId).toBe(r.hitlTaskId);
    expect(outbox.of("whatsapp", "session")).toHaveLength(0);
    expect((await store.getLead(leadId))!.status).toBe("NEEDS_HUMAN_REVIEW");
    expect(outbox.of("hubspot", "contact.update").at(-1)!.payload.revops_status).toBe("NEEDS_HUMAN_REVIEW");
  });

  it("routes low-confidence replies to a human", async () => {
    const { engine } = makeEngine();
    await engine.ingestLead(PERSONAS.hot);
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "hmm"));
    expect(r.status).toBe("HITL");
    expect(r.reasons![0]).toMatch(/low classification confidence/);
  });

  it("a one-click approval sends the (edited) reply as HUMAN; a second click is a no-op", async () => {
    const { engine, store, outbox } = makeEngine();
    const { leadId } = await engine.ingestLead(PERSONAS.hot);
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Can you do a discount?"));
    const res = await engine.resolveHitl({ taskId: r.hitlTaskId!, decision: "APPROVE", editedReply: "Let me loop in our AE.", reviewer: "sam", resumeAutomation: false });
    expect(res).toMatchObject({ status: "APPROVED", sent: true });
    expect(outbox.of("whatsapp", "session").at(-1)!.payload.body).toBe("Let me loop in our AE.");
    const [conv] = await store.listConversations(leadId);
    expect((await store.listMessages(conv!.id)).at(-1)!.sender).toBe("HUMAN");
    expect(conv!.aiPaused).toBe(true);
    expect((await engine.resolveHitl({ taskId: r.hitlTaskId!, decision: "APPROVE", reviewer: "sam", resumeAutomation: false })).status).toBe("NOT_PENDING");
    expect(outbox.of("whatsapp", "session")).toHaveLength(1);
  });

  it("a fail-closed classifier (model down) goes to a human instead of guessing", async () => {
    const { engine } = makeEngine({ llm: { model: "fake", generate: async () => { throw new Error("timeout"); } } });
    await engine.ingestLead(PERSONAS.hot);
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Interesting, tell me more"));
    expect(r.status).toBe("HITL");
  });
});

describe("automatic replies", () => {
  it("answers a standard pricing question with the pricing page and never quotes numbers", async () => {
    const { engine } = makeEngine();
    await engine.ingestLead(PERSONAS.hot);
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "What does it cost?"));
    expect(r).toMatchObject({ status: "REPLIED", intent: "PRICING_INQUIRY" });
    expect(r.reply).toContain("https://example.com/pricing");
    expect(r.reply).not.toMatch(/\$\d/);
  });

  it("moves an objection to nurture", async () => {
    const { engine, store } = makeEngine();
    const { leadId } = await engine.ingestLead(PERSONAS.hot);
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Not right now, maybe next quarter"));
    expect(r.intent).toBe("OBJECTION");
    expect((await store.getLead(leadId))!.status).toBe("NURTURE");
  });

  it("ignores messages from unknown senders", async () => {
    const { engine } = makeEngine();
    expect((await engine.handleInboundReply(replyFrom("+15550000000", "hi"))).status).toBe("UNKNOWN_SENDER");
  });
});

describe("output guard", () => {
  it("blocks prices, discounts, unapproved links and placeholders but allows funding news", () => {
    expect(checkOutbound("Plans start at $49/month", { maxChars: 500 }).ok).toBe(false);
    expect(checkOutbound("I can give you 20% off", { maxChars: 500 }).ok).toBe(false);
    expect(checkOutbound("See https://evil.example.net/x", { maxChars: 500 }).ok).toBe(false);
    expect(checkOutbound("Hi {{first_name}}", { maxChars: 500 }).ok).toBe(false);
    expect(checkOutbound("Congrats on the $40M Series B. Book here: https://cal.com/northwind/intro.", { maxChars: 500 }).ok).toBe(true);
  });
});
