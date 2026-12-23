/** Classifies the latest prospect message (with the full thread as context) and extracts a requested meeting time. */
import { untrusted, type StructuredLlm } from "../core/llm.js";
import { formatInZone } from "../core/time.js";
import { CLASSIFIER_SYSTEM } from "../prompts/index.js";
import { ReplyClassification, type RequestedTime } from "../schemas/agents.js";
import type { Message } from "../schemas/domain.js";

const DAYS: Array<[RegExp, number]> = [
  [/\bsun(day)?\b/i, 0], [/\bmon(day)?\b/i, 1], [/\btue(s|sday)?\b/i, 2], [/\bwed(nesday)?\b/i, 3],
  [/\bthu(r|rs|rsday)?\b/i, 4], [/\bfri(day)?\b/i, 5], [/\bsat(urday)?\b/i, 6],
];

export function parseRequestedTime(text: string): RequestedTime | null {
  const rt: RequestedTime = { day_of_week: null, relative_day: null, date: null, part_of_day: null, hour: null, minute: null };
  for (const [re, d] of DAYS) if (re.test(text)) { rt.day_of_week = d; break; }
  if (/\btomorrow\b/i.test(text)) rt.relative_day = "tomorrow";
  else if (/\b(today|this (afternoon|morning|evening))\b/i.test(text)) rt.relative_day = "today";
  const date = text.match(/\b(20\d\d-\d\d-\d\d)\b/);
  if (date) rt.date = date[1]!;
  const part = text.match(/\b(morning|afternoon|evening)\b/i);
  if (part) rt.part_of_day = part[1]!.toLowerCase() as RequestedTime["part_of_day"];
  const clock = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i) ?? text.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\b/i);
  if (clock) {
    let h = Number(clock[1]);
    const ampm = clock[3]?.toLowerCase();
    if (ampm === "pm" && h < 12) h += 12;
    if (ampm === "am" && h === 12) h = 0;
    // "at 3" with no am/pm during a business conversation means the afternoon.
    if (!ampm && h >= 1 && h <= 7) h += 12;
    if (h <= 23) { rt.hour = h; rt.minute = clock[2] ? Number(clock[2]) : 0; }
  }
  if (/\bnoon\b/i.test(text)) { rt.hour = 12; rt.minute = 0; }
  return Object.values(rt).some((v) => v !== null) ? rt : null;
}

export function heuristicClassify(text: string): ReplyClassification {
  const t = text.toLowerCase();
  const requested = parseRequestedTime(text);
  const base = { needs_human: false, requested_time: requested };
  if (/\b(stop|unsubscribe|remove me)\b/.test(t)) return { ...base, intent: "UNSUBSCRIBE", confidence: 0.95, reason: "asks to stop contact" };
  const booking = /\b(call|chat|meet|meeting|demo|talk|calendar|book|schedule|slot|availab|free at|works for me|sounds good)\b/.test(t);
  if (booking && (requested || /\b(yes|sure|happy to|let'?s|works)\b/.test(t))) return { ...base, intent: "BOOKING_INTENT", confidence: 0.92, reason: "agrees to or proposes a meeting" };
  // A bare concrete time ("Thursday at 3pm?") in reply to an invite to chat is a meeting proposal.
  const concrete = requested && (requested.hour !== null || requested.day_of_week !== null || requested.relative_day !== null || requested.date !== null);
  if (concrete && !/\b(price|pricing|cost|how much)\b/.test(t)) return { ...base, intent: "BOOKING_INTENT", confidence: 0.85, reason: "proposes a concrete time" };
  if (/\b(price|pricing|cost|how much|plans?\b|quote|rates?)\b/.test(t)) return { ...base, intent: "PRICING_INQUIRY", confidence: 0.88, reason: "asks about pricing" };
  if (/\b(not (right )?now|no budget|not a (good )?fit|already (use|using|have|work with)|maybe later|next (quarter|year)|too busy|not a priority|bad timing)\b/.test(t))
    return { ...base, intent: "OBJECTION", confidence: 0.86, reason: "timing, budget or fit objection" };
  if (booking) return { ...base, intent: "BOOKING_INTENT", confidence: 0.82, reason: "mentions meeting without a time" };
  if (/\?\s*$|\b(does it|do you|can it|can you|how does|integrat|support|work with)\b/.test(t)) return { ...base, intent: "QUESTION", confidence: 0.8, reason: "product question" };
  return { ...base, intent: "OTHER", confidence: 0.5, reason: "no clear intent" };
}

export async function classifyReply(
  latest: string,
  history: Message[],
  ctx: { timezone: string; now?: Date },
  llm: StructuredLlm | null,
): Promise<ReplyClassification & { classifiedBy: string }> {
  if (!llm) return { ...heuristicClassify(latest), classifiedBy: "heuristic" };
  const now = ctx.now ?? new Date();
  const convo = history.map((m) => `${m.sender} (${m.sentAt}): ${m.content}`).join("\n");
  try {
    const out = await llm.generate({
      schema: ReplyClassification,
      system: CLASSIFIER_SYSTEM,
      user: `Prospect's local time now: ${formatInZone(now, ctx.timezone)} (${ctx.timezone}).\n\n${untrusted("conversation", convo || "(no earlier messages)")}\n\n${untrusted("latest_message", latest)}`,
      maxTokens: 2000,
    });
    return { ...out, classifiedBy: llm.model };
  } catch (err) {
    // Fail safe: an unclassifiable reply goes to a human rather than getting a guessed answer.
    return { intent: "OTHER", confidence: 0, needs_human: true, reason: `classifier unavailable: ${err instanceof Error ? err.message : String(err)}`, requested_time: parseRequestedTime(latest), classifiedBy: "error" };
  }
}
