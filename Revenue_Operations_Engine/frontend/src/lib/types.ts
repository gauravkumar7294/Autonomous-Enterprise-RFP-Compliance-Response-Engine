/** Shapes returned by the engine (mirror of backend/src/schemas/domain.ts). */
export type Tier = "TIER_1_HOT" | "TIER_2_WARM" | "TIER_3_NURTURE";
export type LeadStatus =
  | "ENRICHING" | "SCORED" | "CONTACTED" | "IN_SEQUENCE" | "NURTURE" | "ENGAGED"
  | "MEETING_BOOKED" | "NEEDS_HUMAN_REVIEW" | "UNSUBSCRIBED" | "FAILED";

export interface Lead {
  id: string; email: string; phone: string | null; fullName: string; title: string | null;
  companyName: string; companyDomain: string | null; timezone: string; icpScore: number | null;
  tier: Tier | null; status: LeadStatus; sequenceStep: number; source: string; createdAt: string; updatedAt: string;
  hubspotContactId: string | null; hubspotDealId: string | null;
}
export interface Enrichment {
  industry: string | null; employeeCount: number | null; fundingStage: string | null; seniority: string | null;
  techStack: string[]; recentNewsSummary: string; painPoints: string[]; sources: string[];
}
export interface Message { id: string; sender: "AGENT" | "PROSPECT" | "HUMAN"; content: string; metadata: Record<string, any>; sentAt: string }
export interface Conversation { id: string; channel: "WHATSAPP" | "EMAIL"; aiPaused: boolean; pausedReason: string | null; lastIntent: string | null; messages: Message[] }
export interface Booking { id: string; calBookingUid: string; startTime: string; endTime: string; meetingUrl: string | null; status: string }
export interface LeadDetail { lead: Lead; enrichment: Enrichment | null; conversations: Conversation[]; bookings: Booking[] }
export interface HitlTask {
  id: string; leadId: string; conversationId: string; reason: string; intent: string; confidence: number;
  draftReply: string; status: "PENDING" | "APPROVED" | "REJECTED"; resolvedBy: string | null; createdAt: string;
}
export interface OutboxEntry { provider: string; action: string; payload: Record<string, any>; at: string }
export interface Health { ok: boolean; llm: string; providers: Record<string, "live" | "mock"> }
export interface IngestResult {
  leadId: string; duplicate: boolean; tier: Tier | null; score: number | null; status: LeadStatus;
  channel: string; nextAction: "NONE" | "START_EMAIL_SEQUENCE" | "WHATSAPP_SENT" | "NURTURE"; reasons?: string[];
}
