/**
 * Cal.com API v2.
 *   GET  /v2/slots     (cal-api-version: 2024-09-04)  available slots for an event type
 *   POST /v2/bookings  (cal-api-version: 2024-08-13)  create a booking (start in UTC)
 *   POST /v2/bookings/{uid}/cancel
 * Round-robin and collective team availability are resolved by Cal.com itself from the event type.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../core/config.js";
import { zonedParts, zonedToUtc } from "../core/time.js";
import { httpJson, type Outbox } from "./http.js";

export interface Slot { start: string; end: string }
export interface CreatedBooking { uid: string; start: string; end: string; meetingUrl: string | null }
export interface Attendee { name: string; email: string; timeZone: string; phoneNumber?: string | null }

export interface CalcomService {
  getSlots(startUtc: Date, endUtc: Date, timeZone: string): Promise<Slot[]>;
  createBooking(startUtc: string, attendee: Attendee, metadata: Record<string, string>): Promise<CreatedBooking>;
  cancelBooking(uid: string, reason: string): Promise<void>;
}

const BASE = "https://api.cal.com/v2";

export class LiveCalcom implements CalcomService {
  private headers(version: string) {
    return { authorization: `Bearer ${config.CALCOM_API_KEY}`, "cal-api-version": version, "content-type": "application/json" };
  }
  async getSlots(startUtc: Date, endUtc: Date, timeZone: string): Promise<Slot[]> {
    const qs = new URLSearchParams({
      eventTypeId: String(config.CALCOM_EVENT_TYPE_ID),
      start: startUtc.toISOString(),
      end: endUtc.toISOString(),
      timeZone,
      format: "range",
    });
    const res = await httpJson<{ data: Record<string, Array<{ start: string; end: string }>> }>(`${BASE}/slots?${qs}`, { headers: this.headers("2024-09-04") });
    return Object.values(res.data ?? {})
      .flat()
      .map((s) => ({ start: new Date(s.start).toISOString(), end: new Date(s.end).toISOString() }))
      .sort((a, b) => a.start.localeCompare(b.start));
  }
  async createBooking(startUtc: string, attendee: Attendee, metadata: Record<string, string>): Promise<CreatedBooking> {
    const res = await httpJson<{ data: any }>(`${BASE}/bookings`, {
      method: "POST",
      headers: this.headers("2024-08-13"),
      body: JSON.stringify({
        eventTypeId: config.CALCOM_EVENT_TYPE_ID,
        start: startUtc,
        attendee: { name: attendee.name, email: attendee.email, timeZone: attendee.timeZone, ...(attendee.phoneNumber ? { phoneNumber: attendee.phoneNumber } : {}) },
        metadata,
      }),
      // Never blindly retry a booking: a timeout may still have created it.
      retries: 0,
    });
    const d = res.data;
    return { uid: d.uid, start: d.start, end: d.end, meetingUrl: d.meetingUrl ?? d.location ?? null };
  }
  async cancelBooking(uid: string, reason: string) {
    await httpJson(`${BASE}/bookings/${encodeURIComponent(uid)}/cancel`, {
      method: "POST", headers: this.headers("2024-08-13"), body: JSON.stringify({ cancellationReason: reason }), retries: 0,
    });
  }
}

/**
 * Simulated team calendar: 30-minute slots, weekdays 9:00-17:00 in the sales time zone, with a few
 * recurring busy blocks (Mon/Wed 10:00-12:00, daily 12:00-13:00 lunch) and anything already booked.
 */
export class MockCalcom implements CalcomService {
  private booked = new Map<string, CreatedBooking>();
  constructor(private outbox: Outbox, private salesTz = config.SALES_TIMEZONE) {}

  async getSlots(startUtc: Date, endUtc: Date, timeZone: string): Promise<Slot[]> {
    this.outbox.record("calcom", "slots.get", { start: startUtc.toISOString(), end: endUtc.toISOString(), timeZone });
    const slots: Slot[] = [];
    const taken = new Set([...this.booked.values()].map((b) => b.start));
    const step = 30 * 60_000;
    const first = Math.ceil(startUtc.getTime() / step) * step;
    for (let t = first; t + step <= endUtc.getTime() && slots.length < 200; t += step) {
      const p = zonedParts(new Date(t), this.salesTz);
      const weekday = p.weekday >= 1 && p.weekday <= 5;
      const inHours = p.hour >= 9 && p.hour < 17;
      const busy = p.hour === 12 || ((p.weekday === 1 || p.weekday === 3) && p.hour >= 10 && p.hour < 12);
      const iso = new Date(t).toISOString();
      if (weekday && inHours && !busy && !taken.has(iso)) slots.push({ start: iso, end: new Date(t + step).toISOString() });
    }
    return slots;
  }
  async createBooking(startUtc: string, attendee: Attendee, metadata: Record<string, string>) {
    const start = new Date(startUtc).toISOString();
    if ([...this.booked.values()].some((b) => b.start === start)) throw new Error("slot no longer available");
    const uid = `bk_${this.booked.size + 1}_${start.slice(0, 10).replaceAll("-", "")}`;
    const b = { uid, start, end: new Date(new Date(start).getTime() + 30 * 60_000).toISOString(), meetingUrl: `https://app.cal.com/video/${uid}` };
    this.booked.set(uid, b);
    this.outbox.record("calcom", "booking.create", { ...b, attendee: attendee.email, metadata });
    return b;
  }
  async cancelBooking(uid: string, reason: string) {
    this.booked.delete(uid);
    this.outbox.record("calcom", "booking.cancel", { uid, reason });
  }
  /** Test helper: books a slot directly, as another prospect would. */
  occupy(localDate: { year: number; month: number; day: number; hour: number; minute: number }) {
    const s = zonedToUtc(localDate.year, localDate.month, localDate.day, localDate.hour, localDate.minute, this.salesTz).toISOString();
    this.booked.set(`busy_${s}`, { uid: `busy_${s}`, start: s, end: s, meetingUrl: null });
  }
}

/** Cal.com webhook signature: hex HMAC-SHA256 of the raw body, header x-cal-signature-256. */
export function verifyCalcomSignature(secret: string, rawBody: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
