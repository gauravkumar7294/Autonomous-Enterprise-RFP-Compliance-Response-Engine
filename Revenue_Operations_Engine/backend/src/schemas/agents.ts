/** Output contracts the LLM must satisfy. The SDK validates Claude's JSON against these. */
import { z } from "zod";
import { INTENTS } from "./domain.js";

export const EnrichmentSynthesis = z.object({
  recent_news_summary: z.string().describe("2-3 sentences a seller can reference; empty if no news"),
  pain_points: z.array(z.string()).describe("2-4 specific pain points"),
});

export const IcpScore = z.object({
  score: z.number().int().min(0).max(100),
  pain_point_hypothesis: z.string(),
  reasons: z.array(z.string()).describe("top 3-5 scoring reasons, each citing a data point"),
  confidence: z.number().min(0).max(1),
});
export type IcpScore = z.infer<typeof IcpScore>;

export const WhatsAppHook = z.object({ message: z.string().describe("exactly 2 sentences, under 300 characters, ends with a question") });

export const EmailDraft = z.object({ subject: z.string().describe("under 60 characters, lowercase-friendly, no clickbait"), body: z.string().describe("under 120 words, plain text, signed with the sender's first name") });
export type EmailDraft = z.infer<typeof EmailDraft>;

export const RequestedTime = z.object({
  day_of_week: z.number().int().min(0).max(6).nullable(),
  relative_day: z.enum(["today", "tomorrow"]).nullable(),
  date: z.string().nullable().describe("YYYY-MM-DD when an explicit date was given"),
  part_of_day: z.enum(["morning", "afternoon", "evening"]).nullable(),
  hour: z.number().int().min(0).max(23).nullable(),
  minute: z.number().int().min(0).max(59).nullable(),
});
export type RequestedTime = z.infer<typeof RequestedTime>;

export const ReplyClassification = z.object({
  intent: z.enum(INTENTS),
  confidence: z.number().min(0).max(1),
  needs_human: z.boolean(),
  reason: z.string().describe("one short sentence"),
  requested_time: RequestedTime.nullable(),
});
export type ReplyClassification = z.infer<typeof ReplyClassification>;

export const ReplyDraft = z.object({ reply: z.string().describe("2-4 sentences") });
