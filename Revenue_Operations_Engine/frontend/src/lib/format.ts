import type { LeadStatus, Tier } from "./types";

export const TIER_LABEL: Record<Tier, string> = { TIER_1_HOT: "Hot", TIER_2_WARM: "Warm", TIER_3_NURTURE: "Nurture" };
export const STATUS_LABEL: Record<LeadStatus, string> = {
  ENRICHING: "Researching", SCORED: "Scored", CONTACTED: "Contacted", IN_SEQUENCE: "In email sequence", NURTURE: "Nurture",
  ENGAGED: "Engaged", MEETING_BOOKED: "Meeting booked", NEEDS_HUMAN_REVIEW: "Needs review", UNSUBSCRIBED: "Unsubscribed", FAILED: "Failed",
};
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
};
export const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export function outboxSummary(e: { provider: string; action: string; payload: Record<string, any> }): string {
  const p = e.payload;
  if (e.provider === "whatsapp") return `To ${p.to}: ${p.body}`;
  if (e.provider === "email") return `To ${p.to} · "${p.subject}"`;
  if (e.provider === "calcom" && e.action === "booking.create") return `Booked ${p.start} for ${p.attendee}`;
  if (e.provider === "calcom") return `Checked availability ${String(p.start).slice(0, 16)} → ${String(p.end).slice(0, 16)} (${p.timeZone})`;
  if (e.provider === "slack") return p.text ?? `Approval card: ${p.lead} · ${p.reason}`;
  if (e.provider === "apollo") return `Firmographics for ${p.email}`;
  if (e.provider === "perplexity") return `News search: ${p.company}`;
  if (e.provider === "hubspot") return Object.entries(p).filter(([k]) => k !== "body").map(([k, v]) => `${k}: ${v}`).join(" · ");
  return JSON.stringify(p);
}

export const SERVICE_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp", email: "Email", calcom: "Cal.com", hubspot: "HubSpot", slack: "Slack", apollo: "Apollo", perplexity: "Perplexity", enrichment: "Enrichment",
};
