/** Core domain types: the TypeScript mirror of db/migrations/001_init.sql. */
export const TIERS = ["TIER_1_HOT", "TIER_2_WARM", "TIER_3_NURTURE"] as const;
export type Tier = (typeof TIERS)[number];

export const LEAD_STATUSES = [
  "ENRICHING", "SCORED", "CONTACTED", "IN_SEQUENCE", "NURTURE", "ENGAGED",
  "MEETING_BOOKED", "NEEDS_HUMAN_REVIEW", "UNSUBSCRIBED", "FAILED",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export type Channel = "WHATSAPP" | "EMAIL";
export type Sender = "AGENT" | "PROSPECT" | "HUMAN";
export type BookingStatus = "CONFIRMED" | "RESCHEDULED" | "CANCELLED";

export const INTENTS = ["BOOKING_INTENT", "PRICING_INQUIRY", "OBJECTION", "UNSUBSCRIBE", "QUESTION", "OTHER"] as const;
export type Intent = (typeof INTENTS)[number];

export interface Lead {
  id: string;
  email: string;
  phone: string | null;
  fullName: string;
  title: string | null;
  companyName: string;
  companyDomain: string | null;
  timezone: string;
  icpScore: number | null;
  tier: Tier | null;
  hubspotContactId: string | null;
  hubspotDealId: string | null;
  source: string;
  status: LeadStatus;
  sequenceStep: number;
  createdAt: string;
  updatedAt: string;
}

export interface EnrichmentProfile {
  leadId: string;
  industry: string | null;
  employeeCount: number | null;
  fundingStage: string | null;
  seniority: string | null;
  techStack: string[];
  recentNewsSummary: string;
  painPoints: string[];
  sources: string[];
}

export interface Conversation {
  id: string;
  leadId: string;
  channel: Channel;
  threadId: string;
  aiPaused: boolean;
  pausedReason: string | null;
  lastIntent: Intent | null;
  updatedAt: string;
}

export interface Message {
  id: string;
  conversationId: string;
  sender: Sender;
  content: string;
  metadata: Record<string, unknown>;
  sentAt: string;
}

export interface Booking {
  id: string;
  leadId: string;
  calBookingUid: string;
  startTime: string;
  endTime: string;
  meetingUrl: string | null;
  status: BookingStatus;
}

export interface HitlTask {
  id: string;
  leadId: string;
  conversationId: string;
  reason: string;
  intent: Intent;
  confidence: number;
  draftReply: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  resolvedBy: string | null;
  createdAt: string;
}
