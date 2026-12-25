/** Writes the first-touch WhatsApp hook, the 3-step email sequence, and conversational replies. */
import { config } from "../core/config.js";
import { untrusted, type StructuredLlm } from "../core/llm.js";
import { OUTREACH_SYSTEM, REPLY_SYSTEM } from "../prompts/index.js";
import { EmailDraft, ReplyDraft, WhatsAppHook } from "../schemas/agents.js";
import type { EnrichmentProfile, Intent, Lead, Message } from "../schemas/domain.js";
import { firstName, senderFirst } from "./context.js";

/** A short, amount-free reference to the most relevant news item, or null. */
export function newsHook(p: EnrichmentProfile | null): string | null {
  const n = p?.recentNewsSummary ?? "";
  const series = n.match(/series\s+[a-e]\b/i);
  if (series) return `the ${series[0].replace(/series/i, "Series")} news`;
  if (/hiring/i.test(n)) return "that you're growing the sales team";
  const launch = n.match(/launched\s+([A-Z][\w-]*(?:\s+[A-Z][\w-]*){0,3})/);
  if (launch) return `the ${launch[1]} launch`;
  if (/expan/i.test(n)) return "the expansion news";
  return null;
}

/** Lowercases the first letter for mid-sentence use, but leaves acronyms ("CRM", "AI") alone. */
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

function heuristicHook(lead: Lead, p: EnrichmentProfile | null, pain: string): string {
  const hook = newsHook(p);
  const opener = hook ? `Hi ${firstName(lead.fullName)}, saw ${hook} at ${lead.companyName}, congrats.` : `Hi ${firstName(lead.fullName)}, ${senderFirst()} from ${config.COMPANY_NAME} here.`;
  return `${opener} Teams at your stage often struggle with ${lower(pain).replace(/\.$/, "")}, and we automate that with AI agents; open to a quick 15-minute chat this week?`;
}

function heuristicEmail(lead: Lead, p: EnrichmentProfile | null, step: number, pain: string): EmailDraft {
  const first = firstName(lead.fullName);
  const hook = newsHook(p);
  const sig = `\n\n${senderFirst()}\n${config.COMPANY_NAME}`;
  if (step === 1)
    return {
      subject: `${lead.companyName} + faster follow-up`,
      body: `Hi ${first},\n\n${hook ? `Saw ${hook}, congrats. ` : ""}When pipeline targets go up, ${lower(pain).replace(/\.$/, "")} is usually the first thing that breaks.\n\n${config.COMPANY_NAME} runs AI agents that research every lead, personalise the first touch and keep the CRM updated automatically, so reps only spend time on conversations.\n\nWould it be useful if I shared how a similar team set this up?${sig}`,
    };
  if (step === 2)
    return {
      subject: `re: ${lead.companyName} + faster follow-up`,
      body: `Hi ${first},\n\nQuick follow-up. One pattern we see a lot: reps spend 30-40% of their week on research and CRM admin instead of selling. Our agents take that over end to end, from enrichment to booking the meeting.\n\nWorth a 15-minute look? You can grab a time here: ${config.CALCOM_BOOKING_LINK}${sig}`,
    };
  return {
    subject: `should I close the loop?`,
    body: `Hi ${first},\n\nI haven't heard back, so I'll assume the timing isn't right and won't keep filling your inbox.\n\nIf automating lead research and follow-up becomes a priority at ${lead.companyName}, just reply to this email and I'll pick it up.${sig}`,
  };
}

function profileBrief(lead: Lead, p: EnrichmentProfile | null, pain: string) {
  return untrusted("prospect_data", JSON.stringify({ name: lead.fullName, title: lead.title, company: lead.companyName, pain_hypothesis: pain, research: p }, null, 2));
}

export async function writeWhatsAppHook(lead: Lead, p: EnrichmentProfile | null, pain: string, llm: StructuredLlm | null): Promise<{ text: string; by: string }> {
  if (llm) {
    try {
      const out = await llm.generate({ schema: WhatsAppHook, system: OUTREACH_SYSTEM, user: `Write a 2-sentence WhatsApp opener for this prospect.\n\n${profileBrief(lead, p, pain)}` });
      return { text: out.message.trim(), by: llm.model };
    } catch (err) {
      console.warn(JSON.stringify({ msg: "hook fell back to template", error: String(err) }));
    }
  }
  return { text: heuristicHook(lead, p, pain), by: "template" };
}

const STEP_BRIEF: Record<number, string> = {
  1: "Email 1 of 3: introduce yourself through one specific research detail and the pain hypothesis; ask a soft question. Do not include links.",
  2: `Email 2 of 3 (sent 3 days later, same thread): add one new angle of value; invite them to book using exactly this link: ${config.CALCOM_BOOKING_LINK}`,
  3: "Email 3 of 3 (break-up email): short, polite, say you'll stop following up, leave the door open.",
};

export async function writeSequenceEmail(lead: Lead, p: EnrichmentProfile | null, step: number, pain: string, llm: StructuredLlm | null): Promise<EmailDraft & { by: string }> {
  if (llm) {
    try {
      const out = await llm.generate({ schema: EmailDraft, system: OUTREACH_SYSTEM, user: `${STEP_BRIEF[step]}\nSign as ${senderFirst()}.\n\n${profileBrief(lead, p, pain)}` });
      return { ...out, by: llm.model };
    } catch (err) {
      console.warn(JSON.stringify({ msg: "email fell back to template", error: String(err) }));
    }
  }
  return { ...heuristicEmail(lead, p, step, pain), by: "template" };
}

function heuristicReply(lead: Lead, intent: Intent): string {
  const first = firstName(lead.fullName);
  switch (intent) {
    case "OBJECTION":
      return `Totally understand, ${first}, thanks for letting me know. I'll step back for now; would it be okay if I checked in next quarter in case priorities change?`;
    case "QUESTION":
      return `Good question, ${first}. The short answer depends a bit on your setup, so I'd rather show you than guess: happy to walk through it on a 15-minute call. Here's my calendar: ${config.CALCOM_BOOKING_LINK}`;
    default:
      return `Thanks ${first}, appreciate the reply. If it's helpful, I'm happy to set up a quick 15-minute call: ${config.CALCOM_BOOKING_LINK}`;
  }
}

export async function writeConversationalReply(lead: Lead, history: Message[], intent: Intent, llm: StructuredLlm | null): Promise<{ text: string; by: string }> {
  if (llm) {
    try {
      const convo = history.map((m) => `${m.sender}: ${m.content}`).join("\n");
      const out = await llm.generate({
        schema: ReplyDraft,
        system: REPLY_SYSTEM,
        user: `The prospect's intent is ${intent}. If you invite them to a call, use exactly this link: ${config.CALCOM_BOOKING_LINK}\nSign nothing; this is a chat reply from ${senderFirst()}.\n\n${untrusted("conversation", convo)}`,
      });
      return { text: out.reply.trim(), by: llm.model };
    } catch (err) {
      console.warn(JSON.stringify({ msg: "reply fell back to template", error: String(err) }));
    }
  }
  return { text: heuristicReply(lead, intent), by: "template" };
}
