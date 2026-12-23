import { describe, expect, it } from "vitest";
import { formatInZone, nextBusinessHourStart, zonedToUtc } from "../core/time.js";
import { makeEngine, MONDAY_10AM_NY, PERSONAS, replyFrom } from "../testing/harness.js";
import type { MockCalcom } from "../services/calcom.js";
import { parseRequestedTime } from "./replyClassifier.js";
import { resolveWindow } from "./scheduler.js";

describe("timezone math", () => {
  it("converts wall-clock time to UTC across DST boundaries", () => {
    expect(zonedToUtc(2027, 1, 7, 15, 0, "America/New_York").toISOString()).toBe("2027-01-07T20:00:00.000Z"); // EST, UTC-5
    expect(zonedToUtc(2027, 7, 7, 15, 0, "America/New_York").toISOString()).toBe("2027-07-07T19:00:00.000Z"); // EDT, UTC-4
    expect(zonedToUtc(2027, 1, 7, 9, 30, "Asia/Kolkata").toISOString()).toBe("2027-01-07T04:00:00.000Z"); // UTC+5:30
  });

  it("finds the next business hour in the prospect's zone, skipping weekends", () => {
    // Friday 8 Jan 2027, 18:00 in Kolkata -> Monday 11 Jan 09:00 Kolkata.
    const fridayEvening = zonedToUtc(2027, 1, 8, 18, 0, "Asia/Kolkata");
    expect(nextBusinessHourStart(fridayEvening, "Asia/Kolkata", 9, 17).toISOString()).toBe(zonedToUtc(2027, 1, 11, 9, 0, "Asia/Kolkata").toISOString());
  });
});

describe("requested-time parsing", () => {
  it.each([
    ["Can we chat Thursday afternoon?", { day_of_week: 4, part_of_day: "afternoon", hour: null }],
    ["tomorrow at 3pm works", { relative_day: "tomorrow", hour: 15, minute: 0 }],
    ["How about Fri at 10:30am", { day_of_week: 5, hour: 10, minute: 30 }],
    ["Thursday at 3?", { day_of_week: 4, hour: 15 }],
  ])("%s", (text, expected) => {
    expect(parseRequestedTime(text)).toMatchObject(expected);
  });

  it("returns null when no time is mentioned", () => {
    expect(parseRequestedTime("Sure, let's talk")).toBeNull();
  });

  it("resolves 'Thursday afternoon' in the PROSPECT's zone, not the server's", () => {
    const w = resolveWindow(parseRequestedTime("Thursday afternoon"), "Asia/Kolkata", MONDAY_10AM_NY)!;
    expect(w.start.toISOString()).toBe(zonedToUtc(2027, 1, 7, 12, 0, "Asia/Kolkata").toISOString());
    expect(w.end.toISOString()).toBe(zonedToUtc(2027, 1, 7, 17, 0, "Asia/Kolkata").toISOString());
    expect(w.exact).toBeNull();
  });

  it("'Monday' said on a Monday after the window has passed means next Monday", () => {
    const w = resolveWindow(parseRequestedTime("Monday morning"), "Europe/London", MONDAY_10AM_NY)!; // 15:00 London, morning is over
    expect(w.start.toISOString()).toBe("2027-01-11T08:00:00.000Z");
  });
});

describe("autonomous Cal.com booking", () => {
  async function warmedUp() {
    const h = makeEngine();
    const lead = await h.engine.ingestLead(PERSONAS.hot); // London, WhatsApp
    return { ...h, leadId: lead.leadId };
  }

  it("books directly when the prospect names a free exact time", async () => {
    const { engine, outbox, store, leadId } = await warmedUp();
    // Thursday 15:00 London = 10:00 New York: inside the team's availability.
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Can we chat Thursday at 3pm?"));
    expect(r.status).toBe("BOOKED");
    const [booking] = outbox.of("calcom", "booking.create");
    expect(booking!.payload.start).toBe("2027-01-07T15:00:00.000Z");
    expect(String(r.reply)).toContain(formatInZone("2027-01-07T15:00:00.000Z", "Europe/London"));
    expect(String(r.reply)).toContain("https://app.cal.com/video/");
    expect((await store.getLead(leadId))!.status).toBe("MEETING_BOOKED");
    expect(outbox.of("hubspot", "deal.stage").at(-1)!.payload.stage).toBe("presentationscheduled");
  });

  it("proposes 3 real options in the prospect's zone when the request is a range", async () => {
    const { engine, outbox } = await warmedUp();
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Can we chat Thursday afternoon?"));
    expect(r.status).toBe("REPLIED");
    expect(outbox.of("calcom", "booking.create")).toHaveLength(0);
    const options = String(r.reply).match(/^\d\) .+$/gm)!;
    expect(options).toHaveLength(3);
    expect(options.every((o) => o.includes("GMT"))).toBe(true); // London in January
    expect(String(r.reply)).toContain("Europe/London".replace("_", " "));
  });

  it("books the slot the prospect picks by number", async () => {
    const { engine, outbox } = await warmedUp();
    await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Can we chat Thursday afternoon?"));
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "2 works"));
    expect(r.status).toBe("BOOKED");
    // Options are spread an hour apart from 14:00 London: option 2 is 15:00.
    expect(outbox.of("calcom", "booking.create")[0]!.payload.start).toBe("2027-01-07T15:00:00.000Z");
  });

  it("offers alternatives instead of double-booking when the exact time is taken", async () => {
    const { engine, outbox, providers } = await warmedUp();
    (providers.calcom as MockCalcom).occupy({ year: 2027, month: 1, day: 7, hour: 10, minute: 0 }); // 10:00 NY = 15:00 London
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Thursday at 3pm?"));
    expect(r.status).toBe("REPLIED");
    expect(String(r.reply)).toMatch(/exact time is taken/);
    expect(outbox.of("calcom", "booking.create")).toHaveLength(0);
  });

  it("never books twice when Twilio retries the same webhook", async () => {
    const { engine, outbox } = await warmedUp();
    const msg = replyFrom(PERSONAS.hot.phone, "Thursday at 3pm?");
    const first = await engine.handleInboundReply(msg);
    const retry = await engine.handleInboundReply(msg);
    expect(retry.replayed).toBe(true);
    expect(retry.bookingUid).toBe(first.bookingUid);
    expect(outbox.of("calcom", "booking.create")).toHaveLength(1);
    expect(outbox.of("whatsapp", "session")).toHaveLength(1);
  });

  it("syncs a Cal.com cancellation back to the lead, HubSpot and Slack", async () => {
    const { engine, store, outbox, leadId } = await warmedUp();
    const r = await engine.handleInboundReply(replyFrom(PERSONAS.hot.phone, "Thursday at 3pm?"));
    const res = await engine.handleCalcomEvent({ triggerEvent: "BOOKING_CANCELLED", payload: { uid: r.bookingUid!, attendees: [{ email: PERSONAS.hot.email }] } });
    expect(res).toMatchObject({ status: "SYNCED", booking: "CANCELLED" });
    expect((await store.listBookings(leadId))[0]!.status).toBe("CANCELLED");
    expect((await store.getLead(leadId))!.status).toBe("ENGAGED");
    expect(outbox.of("slack", "notify").some((e) => String(e.payload.text).includes("cancelled"))).toBe(true);
  });
});
