/** The agents the console lists. `core` agents are part of the safety path and cannot be switched off. */
export type AgentKind = "llm" | "deterministic" | "hybrid";
export type AgentInfo = {
  id: string;
  number: string;
  name: string;
  tagline: string;
  description: string;
  kind: AgentKind;
  core: boolean;
  stage: "intake" | "diagnosis" | "guardrail" | "review" | "insight";
  outputs: string[];
};

export const AGENT_CATALOG: AgentInfo[] = [
  {
    id: "triage",
    number: "01",
    name: "Triage Agent",
    tagline: "Priority, sentiment and urgency in seconds",
    description: "Reads every new ticket and assigns a P1–P4 priority, sentiment, urgency, language and intents, so the queue is worked in the right order.",
    kind: "hybrid",
    core: false,
    stage: "intake",
    outputs: ["priority", "sentiment", "urgency", "intents"],
  },
  {
    id: "diagnostic",
    number: "02",
    name: "Diagnostic Agent",
    tagline: "Investigates billing, CRM, logs and SOPs",
    description: "A bounded tool-using agent (max 6 steps, read-only tools) that finds the root cause and proposes exactly one action with evidence.",
    kind: "llm",
    core: true,
    stage: "diagnosis",
    outputs: ["root cause", "evidence", "proposed action", "reply draft"],
  },
  {
    id: "policy_guard",
    number: "03",
    name: "Policy Guard",
    tagline: "Deterministic guardrail on every write",
    description: "Re-reads Stripe and the CRM and enforces ownership, refund caps, SOP entitlement, tier parity and rate limits — at proposal time and again at approval.",
    kind: "deterministic",
    core: true,
    stage: "guardrail",
    outputs: ["decision", "risk", "violations", "entitlement"],
  },
  {
    id: "reply_qa",
    number: "04",
    name: "Reply QA Agent",
    tagline: "Checks every reply before a human sends it",
    description: "Scores the draft reply for accuracy against the action, tone, internal-id leaks and redaction placeholders, and suggests a safer rewrite.",
    kind: "hybrid",
    core: false,
    stage: "review",
    outputs: ["score", "issues", "suggested reply"],
  },
  {
    id: "churn_risk",
    number: "05",
    name: "Churn Risk Agent",
    tagline: "Flags accounts at risk of leaving",
    description: "Combines tone, billing pain, repeat contacts and cancellation language into a churn score with a concrete retention play.",
    kind: "hybrid",
    core: false,
    stage: "insight",
    outputs: ["risk", "score", "drivers", "retention play"],
  },
  {
    id: "handoff_summary",
    number: "06",
    name: "Handoff Summarizer",
    tagline: "A 10-second brief for whoever picks it up",
    description: "Writes a TL;DR, key facts and next steps so a teammate or another tier can take over without re-reading the thread.",
    kind: "hybrid",
    core: false,
    stage: "review",
    outputs: ["tl;dr", "key facts", "next steps"],
  },
  {
    id: "knowledge_gap",
    number: "07",
    name: "Knowledge Gap Agent",
    tagline: "Turns repeat questions into help articles",
    description: "Spots tickets the knowledge base could not answer and drafts the missing help-center article outline.",
    kind: "hybrid",
    core: false,
    stage: "insight",
    outputs: ["gap found", "article title", "outline"],
  },
  {
    id: "incident_radar",
    number: "08",
    name: "Incident Radar",
    tagline: "Clusters tickets into live incidents",
    description: "Groups recent tickets by shared incident, known bug or category and raises a spike alert when several arrive within an hour.",
    kind: "deterministic",
    core: false,
    stage: "insight",
    outputs: ["clusters", "spike alerts"],
  },
];

export const AGENT_IDS = new Set(AGENT_CATALOG.map((a) => a.id));
