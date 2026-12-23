/** Timezone math on the built-in Intl API (no date library): all storage is UTC, all display is local. */
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface ZonedParts { year: number; month: number; day: number; hour: number; minute: number; weekday: number }

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    year: Number(get("year")), month: Number(get("month")), day: Number(get("day")),
    hour: Number(get("hour")) % 24, minute: Number(get("minute")), weekday: WEEKDAYS.indexOf(get("weekday")),
  };
}

/** Offset of timeZone from UTC at the given instant, in ms. */
function offsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return asUtc - Math.floor(date.getTime() / 60_000) * 60_000;
}

/** The UTC instant of a wall-clock time in timeZone (DST-correct: the offset is re-checked once). */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let ts = guess - offsetMs(new Date(guess), timeZone);
  const second = guess - offsetMs(new Date(ts), timeZone);
  if (second !== ts) ts = second;
  return new Date(ts);
}

/** Calendar date `days` after the local date of `date` in timeZone. */
export function addLocalDays(date: Date, days: number, timeZone: string): { year: number; month: number; day: number; weekday: number } {
  const p = zonedParts(date, timeZone);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

export function formatInZone(iso: string | Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(new Date(iso));
}

export function isBusinessHours(date: Date, timeZone: string, startHour: number, endHour: number): boolean {
  const p = zonedParts(date, timeZone);
  return p.weekday >= 1 && p.weekday <= 5 && p.hour >= startHour && p.hour < endHour;
}

/** The next instant at or after `date` that falls inside business hours in timeZone. */
export function nextBusinessHourStart(date: Date, timeZone: string, startHour: number, endHour: number): Date {
  if (isBusinessHours(date, timeZone, startHour, endHour)) return date;
  for (let i = 0; i <= 7; i++) {
    const d = addLocalDays(date, i, timeZone);
    if (d.weekday === 0 || d.weekday === 6) continue;
    const start = zonedToUtc(d.year, d.month, d.day, startHour, 0, timeZone);
    if (start.getTime() >= date.getTime()) return start;
  }
  throw new Error("no business hour found within a week");
}
