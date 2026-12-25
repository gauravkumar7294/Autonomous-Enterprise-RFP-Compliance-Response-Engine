/** Request contracts for every HTTP endpoint (validated with zod before any handler logic runs). */
import { z } from "zod";

const tz = z.string().refine((v) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}, "unknown IANA time zone");

export const LeadInput = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  phone: z.string().trim().regex(/^\+[1-9]\d{6,14}$/, "phone must be E.164, e.g. +14155550123").optional(),
  fullName: z.string().trim().min(1).max(200),
  title: z.string().trim().max(200).optional(),
  companyName: z.string().trim().min(1).max(200),
  companyDomain: z.string().trim().toLowerCase().max(253).optional(),
  timezone: tz.default("UTC"),
  source: z.string().max(50).default("inbound_form"),
});
export type LeadInput = z.infer<typeof LeadInput>;

export const IngestBody = z.object({ lead: LeadInput });
export const BatchIngestBody = z.object({ leads: z.array(LeadInput).min(1).max(500) });

/** Normalised inbound reply. n8n maps Twilio / email-provider payloads into this shape. */
export const InboundReply = z.object({
  channel: z.enum(["WHATSAPP", "EMAIL"]),
  // Provider message id (Twilio MessageSid, email Message-ID): the idempotency key.
  providerMessageId: z.string().min(1).max(200),
  from: z.string().min(3).max(320),
  body: z.string().max(10_000),
  threadId: z.string().max(500).optional(),
  receivedAt: z.iso.datetime().optional(),
});
export type InboundReply = z.infer<typeof InboundReply>;

export const CalcomWebhook = z.object({
  triggerEvent: z.string(),
  payload: z
    .object({
      uid: z.string().optional(),
      startTime: z.string().optional(),
      endTime: z.string().optional(),
      rescheduleUid: z.string().optional(),
      attendees: z.array(z.object({ email: z.string(), timeZone: z.string().optional() })).default([]),
      metadata: z.record(z.string(), z.unknown()).optional(),
    })
    .loose(),
});

export const HitlDecision = z.object({
  taskId: z.uuid(),
  decision: z.enum(["APPROVE", "REJECT"]),
  editedReply: z.string().min(1).max(4000).optional(),
  reviewer: z.string().min(1).max(100),
  resumeAutomation: z.boolean().default(false),
});
