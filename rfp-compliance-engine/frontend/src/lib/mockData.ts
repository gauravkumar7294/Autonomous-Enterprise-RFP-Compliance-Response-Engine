/**
 * Demo dataset. Fictional vendor ("Northwind Analytics") answering security
 * questionnaires from fictional clients. Used when the API is unreachable or
 * NEXT_PUBLIC_DEMO_MODE=1, so the dashboard can be explored without Postgres,
 * Redis or an LLM key.
 */
import type { AutomationSettings, ChunkDetail, Citation, InsightsResponse, KnowledgeDoc, Question, ReviewStatus, UserRow } from "./api";

export interface DemoProject {
  id: string;
  client_name: string;
  original_filename: string;
  status: string;
  error: string | null;
  created_at: string;
  output_file_key: string | null;
  /** epoch ms; while set, questions resolve progressively (simulated drafting). */
  draft_started_at: number | null;
  owner: string;
  due_at: string;
}

export interface DemoState {
  version: number;
  projects: DemoProject[];
  questions: Record<string, Question[]>;
  docs: (KnowledgeDoc & { processing_until?: number })[];
  activity: ActivityItem[];
  users: UserRow[];
  settings: AutomationSettings;
  insights: Record<string, InsightsResponse>;
  usage: { feature: string; model: string; calls: number; input_tokens: number; output_tokens: number; failures: number }[];
  /** demo only: plain-text passwords by email (the real backend stores scrypt hashes) */
  passwords: Record<string, string>;
  /** demo only: pending reset codes */
  resets: Record<string, { code: string; expires: number; attempts: number; sent: number }>;
  /** answer library, comments, go/no-go, deals, trust center */
  platform: PlatformState;
}

export { DEMO_ACCOUNTS, DEMO_PASSWORD } from "./demoAccounts";
import { initialPlatform, type PlatformState } from "./mockPlatform";
import { DEMO_PASSWORD } from "./demoAccounts";

export interface ActivityItem {
  id: string;
  at: string;
  actor: string;
  action: string;
  target: string;
  project_id?: string;
}

// ---------------------------------------------------------------- knowledge

export const DEMO_DOCS: KnowledgeDoc[] = [
  { id: "doc-soc2", filename: "soc2_type2_2026.pdf", title: "SOC 2 Type II Report 2026", doc_type: "SOC2", domain: "Security", version: "2026", effective_at: "2026-03-01", expires_at: "2027-02-28", status: "READY", error: null, expired: false, chunk_count: 38 },
  { id: "doc-isp", filename: "information_security_policy_v4.md", title: "Information Security Policy", doc_type: "POLICY", domain: "Security", version: "4.0", effective_at: "2025-06-01", expires_at: "2027-06-01", status: "READY", error: null, expired: false, chunk_count: 24 },
  { id: "doc-iso", filename: "iso27001_certificate_2025.pdf", title: "ISO/IEC 27001:2022 Certificate", doc_type: "ISO27001", domain: "Security", version: "2025", effective_at: "2025-04-12", expires_at: "2028-04-11", status: "READY", error: null, expired: false, chunk_count: 6 },
  { id: "doc-arch", filename: "architecture_overview.md", title: "Platform Architecture Overview", doc_type: "ARCHITECTURE", domain: "Architecture", version: "3.1", effective_at: "2026-01-15", expires_at: null, status: "READY", error: null, expired: false, chunk_count: 19 },
  { id: "doc-dpa", filename: "privacy_dpa.pdf", title: "Data Processing Addendum", doc_type: "DPA", domain: "Privacy", version: "2.0", effective_at: "2025-09-01", expires_at: null, status: "READY", error: null, expired: false, chunk_count: 15 },
  { id: "doc-rfp", filename: "past_rfp_globex_2026.xlsx", title: "Approved RFP Response – Globex 2026", doc_type: "PAST_RFP", domain: "General", version: "1.0", effective_at: "2026-05-10", expires_at: "2027-05-10", status: "READY", error: null, expired: false, chunk_count: 52 },
  { id: "doc-bcp", filename: "bcdr_plan_2026.pdf", title: "Business Continuity & DR Plan", doc_type: "POLICY", domain: "Resilience", version: "2.3", effective_at: "2026-02-01", expires_at: "2027-01-31", status: "READY", error: null, expired: false, chunk_count: 21 },
  { id: "doc-pentest", filename: "pentest_summary_jan2026.pdf", title: "Penetration Test Executive Summary", doc_type: "OTHER", domain: "Security", version: "Jan 2026", effective_at: "2026-01-28", expires_at: "2027-01-28", status: "READY", error: null, expired: false, chunk_count: 9 },
  { id: "doc-enc23", filename: "encryption_standard_2023.md", title: "Encryption Standard (Legacy)", doc_type: "POLICY", domain: "Encryption", version: "1.2", effective_at: "2023-01-01", expires_at: "2023-12-31", status: "READY", error: null, expired: true, chunk_count: 4 },
  { id: "doc-vendor", filename: "subprocessor_list_q4.csv", title: "Sub-processor Register Q4", doc_type: "OTHER", domain: "Privacy", version: "Q4-2026", effective_at: "2026-10-01", expires_at: "2026-12-31", status: "READY", error: null, expired: false, chunk_count: 3 },
];

export const DOC_SUMMARIES: Record<string, string> = {
  "doc-soc2": "Independent SOC 2 Type II examination of the Northwind SaaS platform (Mar 2025 – Feb 2026) with an unqualified opinion. Covers access control, change management, vulnerability management and incident response.",
  "doc-isp": "Company-wide security policy owned by the CISO: AES-256 encryption at rest, TLS 1.2+, BYOK for Enterprise, SSO with MFA, annual training and centralized logging.",
  "doc-iso": "ISO/IEC 27001:2022 certificate for the SaaS analytics ISMS, valid until April 2028.",
  "doc-arch": "Describes AWS hosting in us-east-1 and eu-west-1 across three availability zones, network segmentation and inherited physical controls.",
  "doc-dpa": "GDPR-aligned processing terms: sub-processor notice, data return and deletion within 30 days (90 for backups), breach notification and audit rights.",
  "doc-rfp": "Previously approved answers from the 2026 Globex questionnaire. Used as precedent wording for recurring questions.",
  "doc-bcp": "Recovery objectives (RTO 4h / RPO 15m), cross-region replication and semi-annual failover testing.",
  "doc-pentest": "Executive summary of the January 2026 third-party penetration test: no critical or high findings outstanding.",
  "doc-enc23": "Superseded 2023 encryption standard (AES-128, TLS 1.0). Expired and excluded from retrieval.",
  "doc-vendor": "Current list of sub-processors with purpose and data location, plus the 30-day change-notice commitment.",
};

export const DEMO_CHUNKS: Record<string, ChunkDetail> = {
  "c-enc": {
    id: "c-enc", document_title: "Information Security Policy", section_title: "Encryption", page_number: 4, version: "4.0", expires_at: "2027-06-01",
    content: "All customer data is encrypted at rest using AES-256 via cloud-provider managed keys in AWS KMS. Customers on the Enterprise plan may supply their own customer-managed keys (BYOK). Data in transit over public networks is encrypted with TLS 1.2 or higher; TLS 1.0 and 1.1 are disabled on all endpoints. Encryption keys are rotated automatically every 365 days.",
  },
  "c-access": {
    id: "c-access", document_title: "SOC 2 Type II Report 2026", section_title: "Access Control (CC6.1 – CC6.3)", page_number: 17, version: "2026", expires_at: "2027-02-28",
    content: "Access to production systems requires single sign-on through the corporate identity provider with phishing-resistant multi-factor authentication (FIDO2 hardware keys). Production access is granted on a just-in-time basis for a maximum of 4 hours and requires approval from a second engineer. User access reviews are performed quarterly by system owners. Terminated employees are deprovisioned within 24 hours of separation.",
  },
  "c-sso": {
    id: "c-sso", document_title: "Information Security Policy", section_title: "Password and Authentication Requirements", page_number: 5, version: "4.0", expires_at: "2027-06-01",
    content: "Employee accounts authenticate through SSO with mandatory multi-factor authentication. Where passwords are used, they must be at least 14 characters. The customer-facing application supports SAML 2.0 and OIDC single sign-on, and enforces MFA optionally per customer tenant.",
  },
  "c-vuln": {
    id: "c-vuln", document_title: "SOC 2 Type II Report 2026", section_title: "Vulnerability Management (CC7.1)", page_number: 22, version: "2026", expires_at: "2027-02-28",
    content: "Automated vulnerability scanning runs daily against all internet-facing assets and container images. Critical vulnerabilities are remediated within 7 days and high vulnerabilities within 30 days. An independent third party performs a penetration test at least annually; the most recent test was completed in January 2026 with no critical or high findings outstanding.",
  },
  "c-ir": {
    id: "c-ir", document_title: "SOC 2 Type II Report 2026", section_title: "Incident Response (CC7.3 – CC7.5)", page_number: 24, version: "2026", expires_at: "2027-02-28",
    content: "Northwind maintains a documented incident response plan that is tested through tabletop exercises twice per year. Customers are notified of a confirmed security incident affecting their data within 48 hours of confirmation, in line with contractual and regulatory obligations.",
  },
  "c-retention": {
    id: "c-retention", document_title: "Data Processing Addendum", section_title: "§ 9 Return and Deletion", page_number: 7, version: "2.0", expires_at: null,
    content: "Upon termination of the Agreement, Processor shall, at Controller's choice, return or delete all Personal Data within 30 days, and delete existing copies from backups within 90 days, unless retention is required by applicable law. A certificate of deletion is provided on request.",
  },
  "c-hosting": {
    id: "c-hosting", document_title: "Platform Architecture Overview", section_title: "Hosting & Physical Security", page_number: 3, version: "3.1", expires_at: null,
    content: "Northwind does not operate its own data centers. The platform is hosted on AWS in the us-east-1 and eu-west-1 regions across three availability zones. Physical security controls are inherited from AWS and validated annually through AWS's SOC 2 and ISO 27001 reports.",
  },
  "c-bcdr": {
    id: "c-bcdr", document_title: "Business Continuity & DR Plan", section_title: "Recovery Objectives", page_number: 6, version: "2.3", expires_at: "2027-01-31",
    content: "The production platform targets a Recovery Time Objective (RTO) of 4 hours and a Recovery Point Objective (RPO) of 15 minutes. Database snapshots are taken continuously with point-in-time recovery and replicated cross-region. Failover is tested semi-annually.",
  },
  "c-training": {
    id: "c-training", document_title: "Information Security Policy", section_title: "Security Awareness Training", page_number: 6, version: "4.0", expires_at: "2027-06-01",
    content: "All employees and contractors complete security awareness training during onboarding and annually thereafter. Engineers complete additional secure-coding training annually. Phishing simulations are conducted quarterly.",
  },
  "c-iso": {
    id: "c-iso", document_title: "ISO/IEC 27001:2022 Certificate", section_title: "Certificate Scope", page_number: 1, version: "2025", expires_at: "2028-04-11",
    content: "Northwind Analytics, Inc. operates an Information Security Management System which complies with the requirements of ISO/IEC 27001:2022 for the provision of SaaS analytics services. Certificate No. IS 784512. Valid until 11 April 2028.",
  },
  "c-subproc": {
    id: "c-subproc", document_title: "Sub-processor Register Q4", section_title: "Register", page_number: null, version: "Q4-2026", expires_at: "2026-12-31",
    content: "AWS (hosting, US/EU) · Snowflake (analytics warehouse, US/EU) · Datadog (monitoring, US) · Zendesk (support tickets, US). Customers are notified 30 days before a new sub-processor is engaged.",
  },
  "c-logging": {
    id: "c-logging", document_title: "Information Security Policy", section_title: "Logging and Monitoring", page_number: 7, version: "4.0", expires_at: "2027-06-01",
    content: "Security-relevant logs from production systems are centralized in a SIEM and retained for 13 months. Alerts are triaged 24x7 by the on-call security engineer, with a 15-minute response target for high-severity alerts.",
  },
};

function cite(chunkId: string, quote: string): Citation {
  const c = DEMO_CHUNKS[chunkId]!;
  return { chunk_id: chunkId, document: c.document_title, section: c.section_title, page: c.page_number, quote };
}

// ---------------------------------------------------------------- question bank

interface BankItem {
  code: string;
  category: string;
  text: string;
  format: string;
  answer: string;
  citations: Citation[];
  confidence: number;
  status: ReviewStatus;
  notes?: string;
}

export const QUESTION_BANK: BankItem[] = [
  { code: "DP-01", category: "Encryption", text: "Is customer data encrypted at rest? If yes, specify the algorithm.", format: "YES_NO_EXPLAIN",
    answer: "Yes. All customer data is encrypted at rest using AES-256 with keys managed in AWS KMS. Keys are rotated automatically every 365 days.",
    citations: [cite("c-enc", "All customer data is encrypted at rest using AES-256 via cloud-provider managed keys in AWS KMS.")], confidence: 0.96, status: "AUTO_APPROVED" },
  { code: "DP-02", category: "Encryption", text: "Which TLS versions are supported for data in transit?", format: "FREE_TEXT",
    answer: "Data in transit over public networks is encrypted with TLS 1.2 or higher. TLS 1.0 and 1.1 are disabled on all endpoints.",
    citations: [cite("c-enc", "Data in transit over public networks is encrypted with TLS 1.2 or higher; TLS 1.0 and 1.1 are disabled on all endpoints.")], confidence: 0.94, status: "AUTO_APPROVED",
    notes: "Superseded source excluded: “Encryption Standard (Legacy)” (expired 2023-12-31) stated TLS 1.0." },
  { code: "DP-03", category: "Encryption", text: "Do you support customer-managed encryption keys (BYOK)?", format: "YES_NO_EXPLAIN",
    answer: "Yes. Customers on the Enterprise plan may supply their own customer-managed keys (BYOK) through AWS KMS.",
    citations: [cite("c-enc", "Customers on the Enterprise plan may supply their own customer-managed keys (BYOK).")], confidence: 0.81, status: "APPROVED" },
  { code: "DP-04", category: "Retention", text: "How long after contract termination is customer data deleted?", format: "FREE_TEXT",
    answer: "Customer data is returned or deleted within 30 days of termination, and backup copies are deleted within 90 days, unless retention is required by law. A certificate of deletion is available on request.",
    citations: [cite("c-retention", "return or delete all Personal Data within 30 days, and delete existing copies from backups within 90 days")], confidence: 0.88, status: "AUTO_APPROVED" },
  { code: "AC-01", category: "IAM", text: "Is multi-factor authentication required for administrative access to production?", format: "YES_NO",
    answer: "Yes. Production access requires SSO with phishing-resistant MFA (FIDO2 hardware keys), granted just-in-time for a maximum of 4 hours with second-engineer approval.",
    citations: [cite("c-access", "phishing-resistant multi-factor authentication (FIDO2 hardware keys)")], confidence: 0.97, status: "AUTO_APPROVED" },
  { code: "AC-02", category: "IAM", text: "How frequently are user access reviews performed?", format: "FREE_TEXT",
    answer: "User access reviews are performed quarterly by system owners. Terminated employees are deprovisioned within 24 hours.",
    citations: [cite("c-access", "User access reviews are performed quarterly by system owners.")], confidence: 0.92, status: "AUTO_APPROVED" },
  { code: "AC-03", category: "SSO", text: "Does the application support SAML-based single sign-on for our users?", format: "YES_NO_EXPLAIN",
    answer: "Yes. The customer-facing application supports SAML 2.0 and OIDC single sign-on. MFA can be enforced per customer tenant.",
    citations: [cite("c-sso", "The customer-facing application supports SAML 2.0 and OIDC single sign-on")], confidence: 0.9, status: "AUTO_APPROVED" },
  { code: "OP-01", category: "Vuln. Mgmt", text: "Describe your vulnerability remediation timelines for critical and high findings.", format: "FREE_TEXT",
    answer: "Critical vulnerabilities are remediated within 7 days and high vulnerabilities within 30 days. Automated scanning runs daily against internet-facing assets and container images.",
    citations: [cite("c-vuln", "Critical vulnerabilities are remediated within 7 days and high vulnerabilities within 30 days.")], confidence: 0.95, status: "AUTO_APPROVED" },
  { code: "OP-02", category: "Pentest", text: "When was your most recent third-party penetration test?", format: "FREE_TEXT",
    answer: "January 2026, performed by an independent third party. No critical or high findings remain outstanding.",
    citations: [cite("c-vuln", "the most recent test was completed in January 2026 with no critical or high findings outstanding")], confidence: 0.71, status: "PENDING_SME",
    notes: "Confidence below 0.75 — client may require the full report under NDA; confirm sharing policy." },
  { code: "OP-03", category: "Incident Resp.", text: "Within what timeframe will you notify us of a security incident affecting our data?", format: "FREE_TEXT",
    answer: "Customers are notified within 48 hours of confirming a security incident affecting their data.",
    citations: [cite("c-ir", "Customers are notified of a confirmed security incident affecting their data within 48 hours of confirmation")], confidence: 0.66, status: "PENDING_SME",
    notes: "Client template asks for 24h. Our documented commitment is 48h — SME should decide whether to flag a deviation." },
  { code: "OP-04", category: "Physical", text: "Do you operate your own data centers? If so, describe physical security controls.", format: "YES_NO_EXPLAIN",
    answer: "No. The platform is hosted on AWS (us-east-1, eu-west-1) across three availability zones. Physical security controls are inherited from AWS and validated through AWS's SOC 2 and ISO 27001 reports.",
    citations: [cite("c-hosting", "Northwind does not operate its own data centers.")], confidence: 0.89, status: "EDITED" },
  { code: "OP-05", category: "Cryptography", text: "Have you implemented post-quantum cryptography for all key exchanges?", format: "YES_NO_EXPLAIN",
    answer: "No supporting evidence was found in the approved knowledge base for post-quantum cryptography.",
    citations: [], confidence: 0.18, status: "PENDING_SME",
    notes: "No grounded context retrieved. Confidence capped at 0.4. Route to the CISO." },
  { code: "BC-01", category: "Resilience", text: "What are your RTO and RPO for the production service?", format: "FREE_TEXT",
    answer: "RTO is 4 hours and RPO is 15 minutes. Databases use continuous snapshots with point-in-time recovery, replicated cross-region; failover is tested semi-annually.",
    citations: [cite("c-bcdr", "Recovery Time Objective (RTO) of 4 hours and a Recovery Point Objective (RPO) of 15 minutes")], confidence: 0.93, status: "AUTO_APPROVED" },
  { code: "HR-01", category: "People", text: "Do all employees complete security awareness training? How often?", format: "YES_NO_EXPLAIN",
    answer: "Yes. All employees and contractors complete training at onboarding and annually thereafter, with quarterly phishing simulations.",
    citations: [cite("c-training", "complete security awareness training during onboarding and annually thereafter")], confidence: 0.91, status: "AUTO_APPROVED" },
  { code: "GV-01", category: "Compliance", text: "Please list your current security certifications and their validity.", format: "FREE_TEXT",
    answer: "ISO/IEC 27001:2022 (certificate IS 784512, valid until 11 April 2028) and SOC 2 Type II (period ending 28 February 2026, unqualified opinion).",
    citations: [cite("c-iso", "Valid until 11 April 2028"), cite("c-access", "User access reviews are performed quarterly")], confidence: 0.84, status: "APPROVED" },
  { code: "PR-01", category: "Privacy", text: "List all sub-processors that will handle our data and their locations.", format: "FREE_TEXT",
    answer: "AWS (hosting, US/EU), Snowflake (analytics warehouse, US/EU), Datadog (monitoring, US), Zendesk (support, US). Customers receive 30 days' notice of new sub-processors.",
    citations: [cite("c-subproc", "AWS (hosting, US/EU) · Snowflake (analytics warehouse, US/EU)")], confidence: 0.62, status: "PENDING_SME",
    notes: "Source document expires 2026-12-31 (in 15 days). Verify the Q1 register before submitting." },
  { code: "LG-01", category: "Monitoring", text: "How long are security logs retained, and are they monitored 24x7?", format: "FREE_TEXT",
    answer: "Security logs are centralized in a SIEM and retained for 13 months. Alerts are triaged 24x7 by the on-call security engineer with a 15-minute response target for high-severity alerts.",
    citations: [cite("c-logging", "retained for 13 months"), cite("c-logging", "Alerts are triaged 24x7 by the on-call security engineer")], confidence: 0.9, status: "AUTO_APPROVED" },
  { code: "AI-01", category: "AI Governance", text: "Is customer data used to train machine-learning models?", format: "YES_NO_EXPLAIN",
    answer: "Unable to draft an answer: the retrieved context does not address model training on customer data.",
    citations: [], confidence: 0.22, status: "FAILED",
    notes: "Verifier rejected 2 drafts as ungrounded. Add an AI-usage policy to the knowledge base or answer manually." },
];

// ---------------------------------------------------------------- generator

let seed = 7;
function rand() {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
}

const SHEETS = ["Security", "Privacy", "Operations"];

export function buildQuestions(projectId: string, count: number, mode: "review" | "done" | "fresh"): Question[] {
  const out: Question[] = [];
  for (let i = 0; i < count; i++) {
    const b = QUESTION_BANK[i % QUESTION_BANK.length]!;
    const loop = Math.floor(i / QUESTION_BANK.length);
    let status: ReviewStatus = b.status;
    if (mode === "done") status = b.status === "PENDING_SME" || b.status === "FAILED" ? (rand() > 0.5 ? "EDITED" : "APPROVED") : b.status;
    const sheet = SHEETS[Math.min(SHEETS.length - 1, Math.floor((i / count) * SHEETS.length))]!;
    const row = 6 + i + Math.floor(i / 5);
    const jitter = loop ? (rand() - 0.5) * 0.12 : 0;
    const conf = Math.max(0.05, Math.min(0.99, b.confidence + jitter));
    const final = status === "AUTO_APPROVED" || status === "APPROVED" ? b.answer : status === "EDITED" ? b.answer + " Evidence available under NDA." : null;
    out.push({
      id: `${projectId}-q${i + 1}`,
      sheet_name: sheet,
      row_number: row,
      question_cell: `C${row}`,
      answer_cell: `D${row}`,
      question_text: loop ? b.text.replace("?", ` (${["platform", "mobile app", "API"][loop % 3]})?`) : b.text,
      row_context: `${b.code}${loop ? `.${loop}` : ""} | ${b.category}`,
      category: b.category,
      answer_format: b.format,
      draft_answer: b.answer,
      final_answer: final,
      citations: b.citations,
      confidence_score: Math.round(conf * 100) / 100,
      guardrail_notes: b.notes ?? null,
      review_status: mode === "fresh" ? b.status : status,
      reviewed_by: status === "APPROVED" || status === "EDITED" ? ["priya.n@northwind.io", "marcus.l@northwind.io", "j.okafor@northwind.io"][i % 3]! : null,
    });
  }
  return out;
}

const daysAgo = (d: number, h = 0) => new Date(Date.now() - d * 864e5 - h * 36e5).toISOString();
const daysAhead = (d: number) => new Date(Date.now() + d * 864e5).toISOString();

export function initialState(): DemoState {
  seed = 7;
  const projects: DemoProject[] = [
    { id: "globex", client_name: "Globex Corporation", original_filename: "globex_security_questionnaire.xlsx", status: "IN_REVIEW", error: null, created_at: daysAgo(0, 3), output_file_key: null, draft_started_at: null, owner: "Priya Nair", due_at: daysAhead(4) },
    { id: "umbrella", client_name: "Umbrella Health", original_filename: "UH_Vendor_Risk_Assessment_v7.xlsx", status: "DRAFTING", error: null, created_at: daysAgo(0, 0), output_file_key: null, draft_started_at: Date.now(), owner: "Marcus Lee", due_at: daysAhead(9) },
    { id: "initech", client_name: "Initech", original_filename: "Initech_CAIQ_Lite_2026.xlsx", status: "COMPLETED", error: null, created_at: daysAgo(3, 5), output_file_key: "initech.xlsx", draft_started_at: null, owner: "Jo Okafor", due_at: daysAgo(1) },
    { id: "soylent", client_name: "Soylent Foods", original_filename: "SIG_Core_2026_Soylent.xlsx", status: "IN_REVIEW", error: null, created_at: daysAgo(1, 2), output_file_key: null, draft_started_at: null, owner: "Priya Nair", due_at: daysAhead(2) },
    { id: "vandelay", client_name: "Vandelay Industries", original_filename: "vendor_due_diligence_FINAL(2).xlsx", status: "COMPLETED", error: null, created_at: daysAgo(8), output_file_key: "vandelay.xlsx", draft_started_at: null, owner: "Marcus Lee", due_at: daysAgo(5) },
    { id: "hooli", client_name: "Hooli", original_filename: "hooli-infosec-rfp.xlsx", status: "FAILED", error: "No question column detected in sheet “Vendor Qs” (header row not found in first 40 rows).", created_at: daysAgo(2, 6), output_file_key: null, draft_started_at: null, owner: "Jo Okafor", due_at: daysAhead(6) },
  ];
  const questions: Record<string, Question[]> = {
    globex: buildQuestions("globex", 18, "fresh"),
    umbrella: buildQuestions("umbrella", 36, "fresh"),
    initech: buildQuestions("initech", 42, "done"),
    soylent: buildQuestions("soylent", 64, "fresh"),
    vandelay: buildQuestions("vandelay", 27, "done"),
    hooli: [],
  };
  // Soylent: part-way through review.
  questions.soylent!.forEach((q, i) => {
    if (q.review_status === "PENDING_SME" && i < 30) {
      q.review_status = "APPROVED";
      q.final_answer = q.draft_answer;
      q.reviewed_by = "priya.n@northwind.io";
    }
  });
  // A few open rows already routed to experts.
  const experts = ["you@northwind.io", "j.okafor@northwind.io", "reviewer@demo.rfpengine.app"];
  [questions.globex!, questions.soylent!].forEach((list) =>
    list.filter((q) => q.review_status === "PENDING_SME").slice(0, 4).forEach((q, i) => (q.assignee = experts[i % experts.length])),
  );
  const activity: ActivityItem[] = [
    { id: "a1", at: daysAgo(0, 0.05), actor: "Drafting agent", action: "started drafting", target: "Umbrella Health", project_id: "umbrella" },
    { id: "a2", at: daysAgo(0, 0.6), actor: "Priya Nair", action: "approved 6 answers in", target: "Soylent Foods", project_id: "soylent" },
    { id: "a3", at: daysAgo(0, 2.9), actor: "Drafting agent", action: "routed 4 questions to SME review in", target: "Globex Corporation", project_id: "globex" },
    { id: "a4", at: daysAgo(0, 5), actor: "Knowledge base", action: "flagged expiring source", target: "Sub-processor Register Q4" },
    { id: "a5", at: daysAgo(1, 1), actor: "Jo Okafor", action: "exported completed workbook for", target: "Initech", project_id: "initech" },
    { id: "a6", at: daysAgo(2, 6), actor: "Parser", action: "failed to parse", target: "Hooli", project_id: "hooli" },
    { id: "a7", at: daysAgo(0, 1.4), actor: "Marcus Lee", action: "assigned 2 questions to Jo Okafor in", target: "Globex Corporation", project_id: "globex" },
    { id: "a8", at: daysAgo(0, 2.2), actor: "Insights agent", action: "flagged 3 deal risks in", target: "Globex Corporation", project_id: "globex" },
    { id: "a9", at: daysAgo(0, 3.1), actor: "Parser", action: "detected 18 questions in", target: "Globex Corporation", project_id: "globex" },
    { id: "a10", at: daysAgo(1, 3), actor: "Priya Nair", action: "commented on PR-01 in", target: "Soylent Foods", project_id: "soylent" },
    { id: "a11", at: daysAgo(1, 4), actor: "Drafting agent", action: "auto-approved 31 answers in", target: "Soylent Foods", project_id: "soylent" },
    { id: "a12", at: daysAgo(3, 2), actor: "Jo Okafor", action: "marked as won", target: "Initech", project_id: "initech" },
    { id: "a13", at: daysAgo(3, 6), actor: "Go/No-Go agent", action: "recommended GO (86) for", target: "Initech", project_id: "initech" },
    { id: "a14", at: daysAgo(4, 1), actor: "Priya Nair", action: "approved Trust Center access for", target: "Orbit Logistics" },
    { id: "a15", at: daysAgo(5, 2), actor: "Marcus Lee", action: "exported completed workbook for", target: "Vandelay Industries", project_id: "vandelay" },
    { id: "a16", at: daysAgo(8, 1), actor: "Parser", action: "detected 27 questions in", target: "Vandelay Industries", project_id: "vandelay" },
  ];
  const users: UserRow[] = [
    { id: "u1", email: "admin@demo.rfpengine.app", name: "Priya Nair", role: "ADMIN", active: true, created_at: daysAgo(120), last_login_at: daysAgo(0, 0.2) },
    { id: "u2", email: "reviewer@demo.rfpengine.app", name: "Marcus Lee", role: "REVIEWER", active: true, created_at: daysAgo(90), last_login_at: daysAgo(0, 4) },
    { id: "u3", email: "j.okafor@northwind.io", name: "Jo Okafor", role: "REVIEWER", active: true, created_at: daysAgo(60), last_login_at: daysAgo(1) },
    { id: "u4", email: "viewer@demo.rfpengine.app", name: "Dana Whitfield", role: "VIEWER", active: true, created_at: daysAgo(30), last_login_at: daysAgo(6) },
    { id: "u5", email: "contractor@northwind.io", name: "Sam Ortiz", role: "REVIEWER", active: false, created_at: daysAgo(200), last_login_at: daysAgo(80) },
  ];
  const settings: AutomationSettings = { auto_redraft_on_kb_update: true, auto_tag_documents: true, auto_export_on_complete: true, auto_insights: true, expiry_alert_days: 30, auto_capture_library: true, library_review_days: 180 };
  const usage = [
    { feature: "draft", model: "claude-opus-5-5", calls: 412, input_tokens: 1_236_000, output_tokens: 98_400, failures: 3 },
    { feature: "verify", model: "claude-opus-5-5", calls: 437, input_tokens: 1_090_500, output_tokens: 41_200, failures: 0 },
    { feature: "triage", model: "claude-haiku-5-5", calls: 22, input_tokens: 88_000, output_tokens: 19_800, failures: 0 },
    { feature: "copilot", model: "claude-opus-5-5", calls: 64, input_tokens: 172_800, output_tokens: 22_400, failures: 0 },
    { feature: "rewrite", model: "claude-opus-5-5", calls: 37, input_tokens: 51_800, output_tokens: 6_700, failures: 0 },
    { feature: "insights", model: "claude-opus-5-5", calls: 9, input_tokens: 162_000, output_tokens: 13_500, failures: 0 },
    { feature: "autotag", model: "claude-haiku-5-5", calls: 10, input_tokens: 42_000, output_tokens: 3_100, failures: 0 },
  ];
  const passwords = Object.fromEntries(users.map((u) => [u.email, DEMO_PASSWORD]));
  return { version: 8, platform: initialPlatform(), passwords, resets: {}, projects, questions, docs: DEMO_DOCS.map((d) => ({ ...d, summary: DOC_SUMMARIES[d.id] ?? null })), activity, users, settings, insights: {}, usage };
}
