/**
 * The Revenue Operations Engine. n8n owns triggers, waits and retries; this class owns state,
 * reasoning and guardrails. Every public method is safe to call twice with the same input.
 */
import { scheduleClassifierNote } from "./notes.js";
import { config } from "../core/config.js";
import type { StructuredLlm } from "../core/llm.js";
import { hitlReasonCategory, instrumentLlm, Metrics, type HitlReason } from "../core/metrics.js";
import { formatInZone, isBusinessHours, nextBusinessHourStart } from "../core/time.js";
import { writeConversationalReply, writeSequenceEmail, writeWhatsAppHook } from "../agents/copywriter.js";
import { firstName } from "../agents/context.js";
import { enrichLead } from "../agents/enrichmentAgent.js";
import { scoreLead } from "../agents/icpScorer.js";
import { classifyReply } from "../agents/replyClassifier.js";
import { describeSlots, planScheduling, resolveWindow } from "../agents/scheduler.js";
import type { Store } from "../db/store.js";
import { evaluateHitl } from "../guardrails/hitlPolicy.js";
import { withIdempotency } from "../guardrails/idempotency.js";
import { detectOptOut } from "../guardrails/optOut.js";
import { checkOutbound } from "../guardrails/outputGuard.js";
import { PROMPT_VERSIONS } from "../prompts/index.js";
import type { InboundReply, LeadInput } from "../schemas/api.js";
import type { Conversation, Intent, Lead, Tier } from "../schemas/domain.js";
import { DEAL_STAGE } from "../services/hubspot.js";
import type { Slot } from "../services/calcom.js";
import type { Providers } from "../services/index.js";
import type { Message } from "../schemas/domain.js";

const bookedText = (lead: Lead, b: { start: string; meetingUrl: string | null }) =>
  `Done, ${firstName(lead.fullName)}: you're booked for ${formatInZone(b.start, lead.timezone)}. ${b.meetingUrl ? `Here's the video link: ${b.meetingUrl}. ` : ""}A calendar invite is on its way to ${lead.email}.`;

/** If the last agent message offered numbered slots and the reply picks one ("2", "option 2", "#2 works"), return it. */
export function pickProposedSlot(history: Message[], body: string): Slot | null {
  const lastAgent = [...history].reverse().find((m) => m.sender === "AGENT");
  const slots = lastAgent?.metadata.proposedSlots as Slot[] | undefined;
  if (!slots?.length) return null;
  const m = body.trim().match(/^(?:option\s*|#|number\s*)?([1-9])(?:\)|\.|\s|$)(?:\s*(?:works|please|is (?:good|great|fine)|sounds good|for me)?[.!]*\s*)?$/i);
  if (!m) return null;
  return slots[Number(m[1]) - 1] ?? null;
}

export const SEQUENCE_STEPS = 3;
/** Hours n8n waits after step N before calling advance again. */
export const SEQUENCE_DELAYS_HOURS: Record<number, number> = { 1: 72, 2: 96 };

export type IngestResult = {
  leadId: string;
  duplicate: boolean;
  tier: Tier | null;
  score: number | null;
  status: Lead["status"];
  channel: "WHATSAPP" | "EMAIL" | "NONE";
  /** What n8n should do next (its Switch node routes on this). */
  nextAction: "NONE" | "START_EMAIL_SEQUENCE" | "WHATSAPP_SENT" | "NURTURE";
  reasons?: string[];
};

export type AdvanceResult =
  | { action: "SENT"; step: number; done: boolean; nextDelayHours: number | null }
  | { action: "WAIT_UNTIL"; until: string }
  | { action: "STOP"; reason: string };

export type ReplyResult = {
  status: "UNKNOWN_SENDER" | "UNSUBSCRIBED" | "HUMAN_OWNED" | "HITL" | "REPLIED" | "BOOKED";
  leadId?: string;
  intent?: Intent;
  confidence?: number;
  reply?: string;
  bookingUid?: string;
  hitlTaskId?: string;
  reasons?: string[];
};

const splitName = (full: string) => {
  const [first, ...rest] = full.trim().split(/\s+/);
  return { firstname: first ?? full, lastname: rest.join(" ") };
};

export class RevOpsEngine {
  /** Prometheus metrics for this engine (served by GET /metrics in app.ts). */
  readonly metrics: Metrics;
  private agentLlms = new Map<string, StructuredLlm>();

  constructor(
    readonly store: Store,
    readonly p: Providers,
    readonly llm: StructuredLlm | null,
    readonly now: () => Date = () => new Date(),
    metrics?: Metrics,
  ) {
    this.metrics = metrics ?? new Metrics();
    this.metrics.bind({
      pendingHitlTasks: () => store.reader().countHitlTasks("PENDING"),
      poolStats: store.poolStats ? () => store.poolStats!() : undefined,
    });
  }

  /** The LLM as seen by one agent: same model, but every call is counted under that agent's name. */
  private ai(agent: string): StructuredLlm | null {
    if (!this.llm) return null;
    let wrapped = this.agentLlms.get(agent);
    if (!wrapped) this.agentLlms.set(agent, (wrapped = instrumentLlm(this.llm, agent, this.metrics)));
    return wrapped;
  }

  /** Counts a message actually handed to WhatsApp/email (kill-switch skips excluded). */
  private countOutbound(channel: "whatsapp" | "email", sent: { skipped?: string }) {
    if (!sent.skipped) this.metrics.outboundMessages.inc({ channel, mode: this.p.modes[channel] ?? "mock" });
  }

  /** CRM writes are best effort: a HubSpot outage must not lose a lead or block a reply. */
  private async crm<T>(what: string, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (err) {
      console.warn(JSON.stringify({ msg: "hubspot call failed", what, error: err instanceof Error ? err.message : String(err) }));
      return null;
    }
  }

  // ───────────────────────── Phase 1 + 2: ingest, enrich, score, route ─────────────────────────

  async ingestLead(input: LeadInput): Promise<IngestResult> {
    try {
      const r = await this.ingest(input);
      this.metrics.leadsIngested.inc({ tier: r.duplicate ? "DUPLICATE" : (r.tier ?? "FAILED") });
      return r;
    } catch (err) {
      this.metrics.leadsIngested.inc({ tier: "FAILED" });
      throw err;
    }
  }

  private async ingest(input: LeadInput): Promise<IngestResult> {
    const { lead: existing, created } = await this.store.upsertLead(input);
    // Re-running a lead that failed mid-way is allowed; anything else is a duplicate.
    if (!created && existing.status !== "ENRICHING" && existing.status !== "FAILED") {
      return { leadId: existing.id, duplicate: true, tier: existing.tier, score: existing.icpScore, status: existing.status, channel: "NONE", nextAction: "NONE" };
    }
    let lead = existing;
    try {
      const { firstname, lastname } = splitName(lead.fullName);
      const contactId = await this.crm("upsertContact", () =>
        this.p.hubspot.upsertContact({ email: lead.email, firstname, lastname, company: lead.companyName, jobtitle: lead.title, phone: lead.phone }),
      );
      if (contactId) lead = await this.store.updateLead(lead.id, { hubspotContactId: contactId });

      const profile = await enrichLead(lead, this.p.enrichment, this.ai("enrichment"));
      await this.store.saveEnrichment(profile);

      const score = await scoreLead(lead, profile, this.ai("icp_scorer"));
      lead = await this.store.updateLead(lead.id, { icpScore: score.score, tier: score.tier, status: "SCORED" });
      const crmProps = { revops_icp_score: score.score, revops_tier: score.tier };

      if (score.tier === "TIER_1_HOT" && lead.phone) {
        const hook = await writeWhatsAppHook(lead, profile, score.pain_point_hypothesis, this.ai("copywriter"));
        const guard = checkOutbound(hook.text, { maxChars: 400 });
        const conv = await this.store.getOrCreateConversation(lead.id, "WHATSAPP");
        const meta = { kind: "first_touch", writtenBy: hook.by, prompt: PROMPT_VERSIONS.outreach, guard: guard.problems };
        if (guard.ok) {
          const sent = await this.p.whatsapp.sendTemplate(lead.phone, { 1: firstName(lead.fullName), 2: hook.text }, hook.text, `wa-first:${lead.id}`);
          this.countOutbound("whatsapp", sent);
          await this.store.addMessage(conv.id, "AGENT", hook.text, { ...meta, providerMessageId: sent.providerMessageId, skipped: sent.skipped });
        } else {
          await this.store.addMessage(conv.id, "AGENT", hook.text, { ...meta, draftOnly: true });
          await this.p.slack.notify(`First-touch WhatsApp for ${lead.fullName} (${lead.companyName}) was held back by the output guard: ${guard.problems.join("; ")}`);
        }
        if (lead.hubspotContactId) {
          const dealId = await this.crm("createDeal", () => this.p.hubspot.createDeal(lead.hubspotContactId!, { name: `${lead.companyName} - inbound`, stage: DEAL_STAGE.QUALIFIED, priority: "high" }));
          if (dealId) await this.store.updateLead(lead.id, { hubspotDealId: dealId });
          await this.crm("updateContact", () => this.p.hubspot.updateContact(lead.hubspotContactId!, { ...crmProps, revops_status: "CONTACTED" }));
        }
        lead = await this.store.updateLead(lead.id, { status: "CONTACTED" });
        return { leadId: lead.id, duplicate: false, tier: score.tier, score: score.score, status: lead.status, channel: "WHATSAPP", nextAction: "WHATSAPP_SENT", reasons: score.reasons };
      }

      if (score.tier === "TIER_3_NURTURE") {
        if (lead.hubspotContactId) await this.crm("updateContact", () => this.p.hubspot.updateContact(lead.hubspotContactId!, { ...crmProps, revops_status: "NURTURE", hs_lead_status: "OPEN" }));
        lead = await this.store.updateLead(lead.id, { status: "NURTURE" });
        return { leadId: lead.id, duplicate: false, tier: score.tier, score: score.score, status: lead.status, channel: "NONE", nextAction: "NURTURE", reasons: score.reasons };
      }

      // Tier 2, or a Tier 1 lead without a phone number: the email sequence.
      await this.store.getOrCreateConversation(lead.id, "EMAIL");
      if (lead.hubspotContactId) await this.crm("updateContact", () => this.p.hubspot.updateContact(lead.hubspotContactId!, { ...crmProps, revops_status: "IN_SEQUENCE" }));
      lead = await this.store.updateLead(lead.id, { status: "IN_SEQUENCE", sequenceStep: 0 });
      return { leadId: lead.id, duplicate: false, tier: score.tier, score: score.score, status: lead.status, channel: "EMAIL", nextAction: "START_EMAIL_SEQUENCE", reasons: score.reasons };
    } catch (err) {
      await this.store.updateLead(lead.id, { status: "FAILED" }).catch(() => undefined);
      throw err;
    }
  }

  // ───────────────────────── Phase 2b: the email sequence (driven by n8n waits) ─────────────────────────

  async advanceSequence(leadId: string): Promise<AdvanceResult> {
    const lead = await this.store.getLead(leadId);
    if (!lead) return { action: "STOP", reason: "lead not found" };
    if (lead.status !== "IN_SEQUENCE") return { action: "STOP", reason: `lead is ${lead.status}` };
    const conv = await this.store.getOrCreateConversation(lead.id, "EMAIL");
    if (conv.aiPaused) return { action: "STOP", reason: `conversation paused: ${conv.pausedReason ?? "unknown"}` };
    const history = await this.store.listMessages(conv.id);
    if (history.some((m) => m.sender === "PROSPECT")) return { action: "STOP", reason: "prospect replied" };
    if (lead.sequenceStep >= SEQUENCE_STEPS) return { action: "STOP", reason: "sequence complete" };

    const now = this.now();
    if (!isBusinessHours(now, lead.timezone, config.BUSINESS_HOURS_START, config.BUSINESS_HOURS_END)) {
      return { action: "WAIT_UNTIL", until: nextBusinessHourStart(now, lead.timezone, config.BUSINESS_HOURS_START, config.BUSINESS_HOURS_END).toISOString() };
    }

    const step = lead.sequenceStep + 1;
    const { result } = await withIdempotency(this.store, `seq:${lead.id}:${step}`, async (): Promise<AdvanceResult> => {
      const profile = await this.store.getEnrichment(lead.id);
      const pain = profile?.painPoints[0] ?? "slow follow-up on new leads";
      const draft = await writeSequenceEmail(lead, profile, step, pain, this.ai("copywriter"));
      const guard = checkOutbound(`${draft.subject}\n${draft.body}`, { maxChars: 1500 });
      if (!guard.ok) {
        await this.pauseForHuman(lead, conv, "output_guard", "OTHER", 1, `sequence email ${step} failed the output guard: ${guard.problems.join("; ")}`, draft.body, "(no prospect message: outbound sequence)");
        return { action: "STOP", reason: "draft held for human review" };
      }
      const threadRoot = history.find((m) => m.metadata.providerMessageId)?.metadata.providerMessageId as string | undefined;
      const sent = await this.p.email.send({ to: lead.email, subject: draft.subject, text: draft.body, inReplyTo: threadRoot, idempotencyKey: `seq:${lead.id}:${step}` });
      this.countOutbound("email", sent);
      await this.store.addMessage(conv.id, "AGENT", draft.body, { kind: "sequence", step, subject: draft.subject, writtenBy: draft.by, prompt: PROMPT_VERSIONS.outreach, providerMessageId: sent.providerMessageId });
      await this.store.updateLead(lead.id, { sequenceStep: step });
      const done = step >= SEQUENCE_STEPS;
      if (done) {
        await this.store.updateLead(lead.id, { status: "NURTURE" });
        if (lead.hubspotContactId) await this.crm("updateContact", () => this.p.hubspot.updateContact(lead.hubspotContactId!, { revops_status: "NURTURE" }));
      }
      return { action: "SENT", step, done, nextDelayHours: done ? null : (SEQUENCE_DELAYS_HOURS[step] ?? 72) };
    });
    return result;
  }

  // ───────────────────────── Phase 3: inbound replies ─────────────────────────

  async handleInboundReply(reply: InboundReply): Promise<ReplyResult & { replayed?: boolean }> {
    const { result, replayed } = await withIdempotency(this.store, `reply:${reply.channel}:${reply.providerMessageId}`, () => this.processReply(reply));
    if (!replayed) this.metrics.repliesProcessed.inc({ intent: result.intent ?? result.status });
    return replayed ? { ...result, replayed } : result;
  }

  private async processReply(reply: InboundReply): Promise<ReplyResult> {
    const contact = reply.channel === "WHATSAPP" ? { phone: reply.from.replace(/^whatsapp:/, "") } : { email: reply.from.match(/<([^>]+)>/)?.[1] ?? reply.from };
    const lead = await this.store.findLeadByContact(contact);
    if (!lead) return { status: "UNKNOWN_SENDER" };

    const conv = await this.store.getOrCreateConversation(lead.id, reply.channel, reply.threadId);
    await this.store.addMessage(conv.id, "PROSPECT", reply.body, { providerMessageId: reply.providerMessageId, receivedAt: reply.receivedAt });

    // 1. Hard stop: deterministic, before any model.
    const optOut = detectOptOut(reply.body);
    if (optOut.optOut) return this.unsubscribe(lead, `opt-out keyword: "${optOut.matched}"`);

    // 2. A human owns this thread: record the message, never auto-reply.
    if (conv.aiPaused) {
      await this.p.slack.notify(`New message from ${lead.fullName} (${lead.companyName}) on a human-owned thread: "${reply.body.slice(0, 300)}"`);
      return { status: "HUMAN_OWNED", leadId: lead.id };
    }

    const history = await this.store.listMessages(conv.id);

    // 3a. "2" or "option 2" right after we proposed slots: book that slot, no model needed.
    const choice = pickProposedSlot(history, reply.body);
    if (choice) return this.bookChosenSlot(lead, conv, choice, reply.providerMessageId);

    // 3b. Classify with the full thread as memory.
    const c = await classifyReply(reply.body, history.slice(0, -1), { timezone: lead.timezone, now: this.now() }, this.ai("reply_classifier"));
    await this.store.updateConversation(conv.id, { lastIntent: c.intent });
    if (c.intent === "UNSUBSCRIBE") return this.unsubscribe(lead, `classifier: ${c.reason}`);

    // Any reply stops the drip (advanceSequence sees the PROSPECT message) and marks the lead engaged.
    if (!["MEETING_BOOKED", "NEEDS_HUMAN_REVIEW"].includes(lead.status)) await this.store.updateLead(lead.id, { status: "ENGAGED" });

    // 4. Human-in-the-loop gate.
    const hitl = evaluateHitl(reply.body, { intent: c.intent, confidence: c.confidence, needsHuman: c.needs_human, reason: c.reason });
    if (hitl.requiresHuman) {
      const draft = await writeConversationalReply(lead, history, c.intent, this.ai("copywriter"));
      const task = await this.pauseForHuman(lead, conv, hitlReasonCategory(hitl.reasons), c.intent, c.confidence, hitl.reasons.join("; "), draft.text, reply.body);
      return { status: "HITL", leadId: lead.id, intent: c.intent, confidence: c.confidence, hitlTaskId: task.id, reasons: hitl.reasons };
    }

    // 5. Act on intent.
    if (c.intent === "BOOKING_INTENT") return this.handleBooking(lead, conv, c, reply.providerMessageId);

    let text: string;
    let by = "template";
    if (c.intent === "PRICING_INQUIRY") {
      text = `Hi ${firstName(lead.fullName)}, our plans are all listed here: ${config.PRICING_PAGE_URL}. The right one depends mostly on team size and which channels you run, so I'm happy to walk you through it on a quick call: ${config.CALCOM_BOOKING_LINK}`;
    } else {
      const d = await writeConversationalReply(lead, history, c.intent, this.ai("copywriter"));
      text = d.text;
      by = d.by;
    }
    const guard = checkOutbound(text, { maxChars: 1200 });
    if (!guard.ok) {
      const task = await this.pauseForHuman(lead, conv, "output_guard", c.intent, c.confidence, `drafted reply failed the output guard: ${guard.problems.join("; ")}`, text, reply.body);
      return { status: "HITL", leadId: lead.id, intent: c.intent, confidence: c.confidence, hitlTaskId: task.id, reasons: guard.problems };
    }
    await this.send(lead, conv, text, { kind: "reply", intent: c.intent, confidence: c.confidence, writtenBy: by, classifiedBy: c.classifiedBy, prompt: PROMPT_VERSIONS.classifier }, reply.providerMessageId);
    if (c.intent === "OBJECTION") {
      await this.store.updateLead(lead.id, { status: "NURTURE" });
      if (lead.hubspotDealId) await this.crm("dealStage", () => this.p.hubspot.updateDealStage(lead.hubspotDealId!, DEAL_STAGE.CLOSED_LOST));
    }
    if (lead.hubspotContactId) await this.crm("note", () => this.p.hubspot.addNote(lead.hubspotContactId!, scheduleClassifierNote(reply.body, c, text)));
    return { status: "REPLIED", leadId: lead.id, intent: c.intent, confidence: c.confidence, reply: text };
  }

  private async handleBooking(lead: Lead, conv: Conversation, c: Awaited<ReturnType<typeof classifyReply>>, replyId: string): Promise<ReplyResult> {
    const now = this.now();
    const first = firstName(lead.fullName);
    const upcoming = (await this.store.listBookings(lead.id)).find((b) => b.status !== "CANCELLED" && new Date(b.startTime) > now);
    let text: string;
    let bookingUid: string | undefined;
    let proposedSlots: Slot[] | undefined;

    if (upcoming) {
      text = `Hi ${first}, you're already booked for ${formatInZone(upcoming.startTime, lead.timezone)}${upcoming.meetingUrl ? ` (${upcoming.meetingUrl})` : ""}. If you'd like a different time, you can reschedule here: ${config.CALCOM_BOOKING_LINK}`;
    } else {
      const window = resolveWindow(c.requested_time, lead.timezone, now);
      const windowSlots = window ? await this.p.calcom.getSlots(window.start, window.end, lead.timezone) : [];
      const fallback = window && windowSlots.length ? [] : await this.p.calcom.getSlots(new Date(now.getTime() + 3600_000), new Date(now.getTime() + 7 * 86_400_000), lead.timezone);
      const plan = planScheduling(window, windowSlots, fallback);

      if (plan.kind === "BOOK") {
        const booking = await this.book(lead, plan.slot.start);
        bookingUid = booking.uid;
        text = bookedText(lead, booking);
      } else if (plan.kind === "PROPOSE") {
        proposedSlots = plan.slots;
        const lead_in = plan.matchedRequest
          ? window?.exact ? "That exact time is taken, but here's what's open around then" : "Here's what's open then"
          : "Happy to find a time. The next openings are";
        text = `${lead_in} (${lead.timezone.replaceAll("_", " ")} time):\n${describeSlots(plan.slots, lead.timezone)}\nReply with a number and I'll lock it in, or pick any time here: ${config.CALCOM_BOOKING_LINK}`;
      } else {
        text = `Happy to find a time, ${first}. Here's my calendar with live availability: ${config.CALCOM_BOOKING_LINK}`;
      }
    }

    await this.send(lead, conv, text, { kind: "scheduling", intent: c.intent, confidence: c.confidence, requestedTime: c.requested_time, bookingUid, proposedSlots, classifiedBy: c.classifiedBy }, replyId);
    return { status: bookingUid ? "BOOKED" : "REPLIED", leadId: lead.id, intent: c.intent, confidence: c.confidence, reply: text, bookingUid };
  }

  /** Books a slot exactly once per lead+slot: a retried webhook can never double-book. */
  private async book(lead: Lead, startIso: string) {
    const { result: booking } = await withIdempotency(this.store, `book:${lead.id}:${startIso}`, () =>
      this.p.calcom.createBooking(startIso, { name: lead.fullName, email: lead.email, timeZone: lead.timezone, phoneNumber: lead.phone }, { leadId: lead.id, source: "revops-engine" }),
    );
    await this.store.upsertBooking({ leadId: lead.id, calBookingUid: booking.uid, startTime: booking.start, endTime: booking.end, meetingUrl: booking.meetingUrl, status: "CONFIRMED" });
    await this.markBooked(lead, booking.start);
    return booking;
  }

  private async bookChosenSlot(lead: Lead, conv: Conversation, slot: Slot, replyId: string): Promise<ReplyResult> {
    // Re-check live availability: someone else may have taken the slot since we offered it.
    const live = await this.p.calcom.getSlots(new Date(slot.start), new Date(slot.end), lead.timezone);
    let text: string;
    let bookingUid: string | undefined;
    if (live.some((s) => s.start === slot.start)) {
      const booking = await this.book(lead, slot.start);
      bookingUid = booking.uid;
      text = bookedText(lead, booking);
    } else {
      text = `Sorry ${firstName(lead.fullName)}, that slot was just taken. Here's my live calendar so you can grab another: ${config.CALCOM_BOOKING_LINK}`;
    }
    await this.send(lead, conv, text, { kind: "scheduling", intent: "BOOKING_INTENT", chosenSlot: slot, bookingUid, classifiedBy: "slot-choice" }, replyId);
    await this.store.updateConversation(conv.id, { lastIntent: "BOOKING_INTENT" });
    return { status: bookingUid ? "BOOKED" : "REPLIED", leadId: lead.id, intent: "BOOKING_INTENT", confidence: 1, reply: text, bookingUid };
  }

  private async markBooked(lead: Lead, startIso: string) {
    this.metrics.bookings.inc();
    await this.store.updateLead(lead.id, { status: "MEETING_BOOKED" });
    await this.store.pauseAllConversations(lead.id, "meeting booked");
    if (lead.hubspotDealId) await this.crm("dealStage", () => this.p.hubspot.updateDealStage(lead.hubspotDealId!, DEAL_STAGE.MEETING_BOOKED));
    else if (lead.hubspotContactId) {
      const id = await this.crm("createDeal", () => this.p.hubspot.createDeal(lead.hubspotContactId!, { name: `${lead.companyName} - meeting`, stage: DEAL_STAGE.MEETING_BOOKED, priority: "high" }));
      if (id) await this.store.updateLead(lead.id, { hubspotDealId: id });
    }
    if (lead.hubspotContactId) await this.crm("updateContact", () => this.p.hubspot.updateContact(lead.hubspotContactId!, { revops_status: "MEETING_BOOKED" }));
    await this.p.slack.notify(`Meeting booked: ${lead.fullName} (${lead.companyName}) on ${formatInZone(startIso, config.SALES_TIMEZONE)}`);
  }

  private async unsubscribe(lead: Lead, reason: string): Promise<ReplyResult> {
    await this.store.pauseAllConversations(lead.id, `unsubscribed (${reason})`);
    await this.store.updateLead(lead.id, { status: "UNSUBSCRIBED" });
    if (lead.hubspotContactId) await this.crm("updateContact", () => this.p.hubspot.updateContact(lead.hubspotContactId!, { revops_status: "UNSUBSCRIBED", hs_lead_status: "UNQUALIFIED" }));
    return { status: "UNSUBSCRIBED", leadId: lead.id, reasons: [reason] };
  }

  private async pauseForHuman(lead: Lead, conv: Conversation, category: HitlReason, intent: Intent, confidence: number, reason: string, draft: string, prospectMessage: string) {
    await this.store.updateConversation(conv.id, { aiPaused: true, pausedReason: `human review: ${reason}` });
    await this.store.updateLead(lead.id, { status: "NEEDS_HUMAN_REVIEW" });
    const task = await this.store.createHitlTask({ leadId: lead.id, conversationId: conv.id, reason, intent, confidence, draftReply: draft });
    this.metrics.hitlCreated.inc({ reason: category });
    if (lead.hubspotContactId) await this.crm("updateContact", () => this.p.hubspot.updateContact(lead.hubspotContactId!, { revops_status: "NEEDS_HUMAN_REVIEW" }));
    await this.p.slack.sendApprovalCard(task, lead, prospectMessage);
    return task;
  }

  private async send(lead: Lead, conv: Conversation, text: string, meta: Record<string, unknown>, replyTo?: string, sender: "AGENT" | "HUMAN" = "AGENT") {
    const key = `out:${conv.id}:${replyTo ?? Date.now()}:${sender}`;
    let providerMessageId: string;
    if (conv.channel === "WHATSAPP") {
      if (!lead.phone) throw new Error("lead has no phone for WhatsApp");
      // Replying to an inbound message is inside WhatsApp's 24-hour session window: free text is allowed.
      const sent = await this.p.whatsapp.sendSession(lead.phone, text, key);
      this.countOutbound("whatsapp", sent);
      providerMessageId = sent.providerMessageId;
    } else {
      const sent = await this.p.email.send({ to: lead.email, subject: "Re: our conversation", text, inReplyTo: replyTo, idempotencyKey: key });
      this.countOutbound("email", sent);
      providerMessageId = sent.providerMessageId;
    }
    await this.store.addMessage(conv.id, sender, text, { ...meta, providerMessageId });
  }

  // ───────────────────────── Cal.com webhook sync ─────────────────────────

  async handleCalcomEvent(event: { triggerEvent: string; payload: { uid?: string; startTime?: string; endTime?: string; rescheduleUid?: string; attendees: Array<{ email: string }>; metadata?: Record<string, unknown> } }) {
    const p = event.payload;
    if (!p.uid) return { status: "IGNORED", reason: "no booking uid" };
    return (await withIdempotency(this.store, `calcom:${event.triggerEvent}:${p.uid}`, async () => {
      const leadId = typeof p.metadata?.leadId === "string" ? p.metadata.leadId : null;
      let lead = leadId ? await this.store.getLead(leadId) : null;
      for (const a of p.attendees) lead ??= await this.store.findLeadByContact({ email: a.email });
      if (!lead) return { status: "IGNORED", reason: "attendee is not a known lead" };
      const status = event.triggerEvent === "BOOKING_CANCELLED" ? "CANCELLED" : event.triggerEvent === "BOOKING_RESCHEDULED" ? "RESCHEDULED" : "CONFIRMED";
      if (status === "RESCHEDULED" && p.rescheduleUid) {
        const old = (await this.store.listBookings(lead.id)).find((b) => b.calBookingUid === p.rescheduleUid);
        if (old) await this.store.upsertBooking({ ...old, status: "RESCHEDULED" });
      }
      await this.store.upsertBooking({
        leadId: lead.id, calBookingUid: p.uid!, startTime: p.startTime ?? this.now().toISOString(), endTime: p.endTime ?? p.startTime ?? this.now().toISOString(),
        meetingUrl: null, status: status === "RESCHEDULED" ? "CONFIRMED" : status,
      });
      if (status === "CANCELLED") {
        await this.store.updateLead(lead.id, { status: "ENGAGED" });
        if (lead.hubspotDealId) await this.crm("dealStage", () => this.p.hubspot.updateDealStage(lead.hubspotDealId!, DEAL_STAGE.QUALIFIED));
        await this.p.slack.notify(`Booking cancelled by ${lead.fullName} (${lead.companyName}). Consider a personal follow-up.`);
      } else if (lead.status !== "MEETING_BOOKED") {
        await this.markBooked(lead, p.startTime ?? this.now().toISOString());
      }
      return { status: "SYNCED", leadId: lead.id, booking: status };
    })).result;
  }

  // ───────────────────────── Human-in-the-loop decisions ─────────────────────────

  async resolveHitl(d: { taskId: string; decision: "APPROVE" | "REJECT"; editedReply?: string; reviewer: string; resumeAutomation: boolean }) {
    const task = await this.store.resolveHitlTask(d.taskId, d.decision === "APPROVE" ? "APPROVED" : "REJECTED", d.reviewer);
    if (!task) return { status: "NOT_PENDING" as const };
    const lead = (await this.store.getLead(task.leadId))!;
    const conv = (await this.store.getConversation(task.conversationId))!;
    if (d.decision === "APPROVE") {
      await this.send(lead, conv, d.editedReply ?? task.draftReply, { kind: "hitl_approved", taskId: task.id, reviewer: d.reviewer, edited: !!d.editedReply }, `hitl:${task.id}`, "HUMAN");
    }
    if (d.resumeAutomation) {
      await this.store.updateConversation(conv.id, { aiPaused: false, pausedReason: null });
      await this.store.updateLead(lead.id, { status: "ENGAGED" });
    }
    if (lead.hubspotContactId) {
      await this.crm("updateContact", () => this.p.hubspot.updateContact(lead.hubspotContactId!, { revops_status: d.resumeAutomation ? "ENGAGED" : "HUMAN_OWNED" }));
    }
    return { status: task.status, taskId: task.id, sent: d.decision === "APPROVE", automationResumed: d.resumeAutomation };
  }
}
