/**
 * Timezone-aware scheduling. The prospect's words ("Thursday afternoon", "tomorrow at 3pm") are
 * resolved in THEIR time zone to a UTC window, intersected with real Cal.com availability, and then
 * either booked (exact time requested and free) or answered with up to 3 concrete options.
 * Times and links in the reply always come from Cal.com data, never from the model.
 */
import { addLocalDays, formatInZone, zonedParts, zonedToUtc } from "../core/time.js";
import type { RequestedTime } from "../schemas/agents.js";
import type { Slot } from "../services/calcom.js";

export interface Window { start: Date; end: Date; exact: Date | null }

const PARTS = { morning: [8, 12], afternoon: [12, 17], evening: [17, 20] } as const;

/** Resolves a requested time to a UTC window, or null if no time was requested at all. */
export function resolveWindow(rt: RequestedTime | null, timeZone: string, now: Date): Window | null {
  if (!rt) return null;
  const hasDay = rt.date !== null || rt.relative_day !== null || rt.day_of_week !== null;
  const hasTime = rt.hour !== null || rt.part_of_day !== null;
  if (!hasDay && !hasTime) return null;

  const [fromH, toH] = rt.hour !== null ? [rt.hour, rt.hour + 1] : rt.part_of_day ? PARTS[rt.part_of_day] : [8, 20];
  const minute = rt.hour !== null ? (rt.minute ?? 0) : 0;
  const build = (d: { year: number; month: number; day: number }): Window => {
    const start = zonedToUtc(d.year, d.month, d.day, fromH, minute, timeZone);
    const end = zonedToUtc(d.year, d.month, d.day, Math.min(toH, 24), 0, timeZone);
    return { start, end: end > start ? end : new Date(start.getTime() + 3600_000), exact: rt.hour !== null ? start : null };
  };

  let day: { year: number; month: number; day: number };
  if (rt.date) {
    const [y, m, d] = rt.date.split("-").map(Number);
    day = { year: y!, month: m!, day: d! };
  } else if (rt.relative_day === "tomorrow") day = addLocalDays(now, 1, timeZone);
  else if (rt.relative_day === "today") day = addLocalDays(now, 0, timeZone);
  else if (rt.day_of_week !== null) {
    const today = zonedParts(now, timeZone).weekday;
    let diff = (rt.day_of_week - today + 7) % 7;
    // "Thursday" said on a Thursday means today only if the window has not passed yet.
    if (diff === 0 && build(addLocalDays(now, 0, timeZone)).end <= now) diff = 7;
    day = addLocalDays(now, diff, timeZone);
  } else {
    // A time with no day: today if still ahead, otherwise tomorrow.
    const todayWin = build(addLocalDays(now, 0, timeZone));
    day = todayWin.end > now ? addLocalDays(now, 0, timeZone) : addLocalDays(now, 1, timeZone);
  }
  const w = build(day);
  // Never offer a slot that starts within the next hour.
  const earliest = new Date(now.getTime() + 3600_000);
  return { ...w, start: w.start < earliest ? earliest : w.start };
}

/** Up to n slots, spread at least an hour apart so the options feel like real choices. */
export function pickSpread(slots: Slot[], n = 3): Slot[] {
  const picked: Slot[] = [];
  for (const s of slots) {
    const last = picked[picked.length - 1];
    if (!last || new Date(s.start).getTime() - new Date(last.start).getTime() >= 3600_000) picked.push(s);
    if (picked.length === n) break;
  }
  return picked;
}

export type SchedulingPlan =
  | { kind: "BOOK"; slot: Slot }
  | { kind: "PROPOSE"; slots: Slot[]; matchedRequest: boolean }
  | { kind: "LINK_ONLY" };

export function planScheduling(window: Window | null, windowSlots: Slot[], fallbackSlots: Slot[]): SchedulingPlan {
  if (window?.exact) {
    const exact = windowSlots.find((s) => new Date(s.start).getTime() === window.exact!.getTime());
    if (exact) return { kind: "BOOK", slot: exact };
  }
  if (window && windowSlots.length) return { kind: "PROPOSE", slots: pickSpread(windowSlots), matchedRequest: true };
  const fb = pickSpread(fallbackSlots);
  return fb.length ? { kind: "PROPOSE", slots: fb, matchedRequest: false } : { kind: "LINK_ONLY" };
}

export const describeSlots = (slots: Slot[], tz: string) => slots.map((s, i) => `${i + 1}) ${formatInZone(s.start, tz)}`).join("\n");
