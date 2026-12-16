import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { query } from "../core/database.js";
import { getObject } from "../core/storage.js";
import { audit } from "../db/audit.js";

/**
 * Trust Center: a public security page buyers can read and download from without a ticket.
 * - Profile (company, overview, certifications, controls, subprocessors, FAQ) lives in app_settings.
 * - Documents are knowledge-base files published as PUBLIC (open download) or NDA (request access).
 * - Access requests are approved by an admin; approval issues a 30-day download token
 *   (only its hash is stored).
 */

export const TrustProfile = z.object({
  published: z.boolean().default(false),
  company_name: z.string().max(120).default("Your Company"),
  tagline: z.string().max(240).default("Security, privacy and compliance at a glance."),
  overview: z.string().max(4000).default(""),
  contact_email: z.string().max(200).default(""),
  certifications: z
    .array(z.object({ name: z.string().max(80), status: z.enum(["CERTIFIED", "IN_PROGRESS", "COMPLIANT"]), detail: z.string().max(200).default("") }))
    .max(24)
    .default([]),
  controls: z
    .array(z.object({ area: z.string().max(80), items: z.array(z.string().max(200)).max(12) }))
    .max(16)
    .default([]),
  subprocessors: z
    .array(z.object({ name: z.string().max(120), purpose: z.string().max(200), location: z.string().max(80) }))
    .max(60)
    .default([]),
  faqs: z.array(z.object({ q: z.string().max(300), a: z.string().max(2000) })).max(40).default([]),
  /** Headline numbers shown under the hero, e.g. { value: "99.98%", label: "Uptime, last 12 months" }. */
  highlights: z.array(z.object({ value: z.string().max(20), label: z.string().max(80) })).max(8).default([]),
  /** Dated security notices: new reports, incidents, subprocessor changes. */
  updates: z.array(z.object({ date: z.string().max(10), title: z.string().max(160), body: z.string().max(1000) })).max(30).default([]),
  /** Responsible-disclosure policy text. */
  disclosure: z.string().max(3000).default(""),
  updated_at: z.string().nullable().default(null),
});
export type TrustProfile = z.infer<typeof TrustProfile>;

const KEY = "trust_center";
const TOKEN_DAYS = 30;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export async function getProfile(): Promise<TrustProfile> {
  const [row] = await query<{ value: unknown }>("SELECT value FROM app_settings WHERE key=$1", [KEY]);
  return TrustProfile.parse(row?.value ?? {});
}

export async function updateProfile(patch: Partial<TrustProfile>, actor: string) {
  const next = TrustProfile.parse({ ...(await getProfile()), ...patch, updated_at: new Date().toISOString() });
  await query(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1,$2,$3,now())
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`,
    [KEY, JSON.stringify(next), actor],
  );
  await audit("trust_center", "00000000-0000-0000-0000-000000000000", "PROFILE_UPDATED", { fields: Object.keys(patch) }, actor);
  return next;
}

export interface TrustDocument {
  id: string;
  doc_id: string;
  title: string;
  description: string;
  category: string;
  access: "PUBLIC" | "NDA";
  sort: number;
  expires_at: string | null;
  expired: boolean;
}

/** Published documents. Expired knowledge documents are never shown publicly. */
export const listTrustDocuments = (includeExpired = false) =>
  query<TrustDocument>(
    `SELECT t.id, t.doc_id, t.title, t.description, t.category, t.access, t.sort, d.expires_at,
            (d.expires_at IS NOT NULL AND d.expires_at < current_date) AS expired
     FROM trust_documents t JOIN knowledge_documents d ON d.id=t.doc_id
     ${includeExpired ? "" : "WHERE d.expires_at IS NULL OR d.expires_at >= current_date"}
     ORDER BY t.sort, t.title`,
  );

export async function publishDocument(input: { doc_id: string; title?: string; description?: string; category?: string; access: "PUBLIC" | "NDA" }, actor: string) {
  const [doc] = await query<{ title: string; doc_type: string }>("SELECT title, doc_type FROM knowledge_documents WHERE id=$1", [input.doc_id]);
  if (!doc) throw Object.assign(new Error("Knowledge document not found"), { statusCode: 404 });
  const category = input.category ?? (["SOC2", "ISO27001"].includes(doc.doc_type) ? "Compliance reports" : doc.doc_type === "DPA" ? "Legal & privacy" : "Policies");
  const [row] = await query<{ id: string }>(
    `INSERT INTO trust_documents (doc_id, title, description, category, access) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (doc_id) DO UPDATE SET title=EXCLUDED.title, description=EXCLUDED.description, category=EXCLUDED.category, access=EXCLUDED.access
     RETURNING id`,
    [input.doc_id, input.title ?? doc.title, input.description ?? "", category, input.access],
  );
  await audit("trust_center", row!.id, "DOCUMENT_PUBLISHED", { doc_id: input.doc_id, access: input.access }, actor);
  return row!;
}

export async function unpublishDocument(id: string, actor: string) {
  await query("DELETE FROM trust_documents WHERE id=$1", [id]);
  await audit("trust_center", id, "DOCUMENT_UNPUBLISHED", {}, actor);
}

// ---------------------------------------------------------------- public view

export async function publicView() {
  const profile = await getProfile();
  if (!profile.published) return null;
  const docs = await listTrustDocuments();
  return {
    profile,
    documents: docs.map(({ id, title, description, category, access }) => ({ id, title, description, category, access })),
  };
}

// ---------------------------------------------------------------- access requests

export const AccessRequestInput = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(200),
  company: z.string().trim().min(1).max(160),
  reason: z.string().trim().max(1000).default(""),
  nda_accepted: z.literal(true, { message: "Please accept the NDA to request access" }),
});

export async function createAccessRequest(input: z.infer<typeof AccessRequestInput>) {
  const [pending] = await query<{ id: string }>(
    "SELECT id FROM trust_access_requests WHERE email=$1 AND status='PENDING' LIMIT 1",
    [input.email],
  );
  if (pending) return { id: pending.id, status: "PENDING" as const };
  const [row] = await query<{ id: string }>(
    "INSERT INTO trust_access_requests (name, email, company, reason, nda_accepted) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    [input.name, input.email, input.company, input.reason, input.nda_accepted],
  );
  await audit("trust_request", row!.id, "REQUESTED", { company: input.company }, input.email);
  return { id: row!.id, status: "PENDING" as const };
}

export const listAccessRequests = () =>
  query(
    `SELECT id, name, email, company, reason, nda_accepted, status, expires_at, decided_by, decided_at, created_at
     FROM trust_access_requests ORDER BY (status='PENDING') DESC, created_at DESC LIMIT 200`,
  );

/** Approve -> returns the one-time-visible token (share it with the requester); deny -> null. */
export async function decideAccessRequest(id: string, approve: boolean, actor: string) {
  const token = approve ? randomBytes(24).toString("base64url") : null;
  const [row] = await query<{ email: string }>(
    `UPDATE trust_access_requests SET status=$2, token_hash=$3,
       expires_at=CASE WHEN $2='APPROVED' THEN now() + make_interval(days => $4) ELSE NULL END,
       decided_by=$5, decided_at=now()
     WHERE id=$1 RETURNING email`,
    [id, approve ? "APPROVED" : "DENIED", token ? hashToken(token) : null, TOKEN_DAYS, actor],
  );
  if (!row) throw Object.assign(new Error("Request not found"), { statusCode: 404 });
  await audit("trust_request", id, approve ? "APPROVED" : "DENIED", {}, actor);
  return { token, email: row.email, expires_in_days: approve ? TOKEN_DAYS : null };
}

/** Resolve a download: PUBLIC docs need no token; NDA docs need an approved, unexpired token. */
export async function documentForDownload(trustDocId: string, token: string | undefined) {
  const [doc] = await query<{ access: string; storage_key: string | null; filename: string; title: string }>(
    `SELECT t.access, d.storage_key, d.filename, t.title FROM trust_documents t JOIN knowledge_documents d ON d.id=t.doc_id
     WHERE t.id=$1 AND (d.expires_at IS NULL OR d.expires_at >= current_date)`,
    [trustDocId],
  );
  if (!doc?.storage_key) throw Object.assign(new Error("Document not found"), { statusCode: 404 });
  if (doc.access === "NDA") {
    if (!token) throw Object.assign(new Error("This document requires approved access"), { statusCode: 403 });
    const [ok] = await query<{ id: string; email: string }>(
      "SELECT id, email FROM trust_access_requests WHERE token_hash=$1 AND status='APPROVED' AND expires_at > now()",
      [hashToken(token)],
    );
    if (!ok) throw Object.assign(new Error("Access link is invalid or has expired"), { statusCode: 403 });
    await audit("trust_center", trustDocId, "DOCUMENT_DOWNLOADED", { request: ok.id }, ok.email);
  } else {
    await audit("trust_center", trustDocId, "DOCUMENT_DOWNLOADED", { access: "PUBLIC" }, "public");
  }
  return { data: await getObject(doc.storage_key), filename: doc.filename };
}

/** Downloads per published document, last 90 days. */
export const downloadsByDocument = () =>
  query<{ id: string; title: string; downloads: number }>(
    `SELECT t.id, t.title, count(a.id)::int AS downloads
     FROM trust_documents t
     LEFT JOIN audit_log a ON a.entity='trust_center' AND a.action='DOCUMENT_DOWNLOADED' AND a.entity_id=t.id
       AND a.created_at > now() - interval '90 days'
     GROUP BY t.id, t.title ORDER BY downloads DESC`,
  );

export async function trustStats() {
  const [r] = await query<{ pending: number; approved: number; downloads: number }>(
    `SELECT (SELECT count(*) FROM trust_access_requests WHERE status='PENDING')::int AS pending,
            (SELECT count(*) FROM trust_access_requests WHERE status='APPROVED')::int AS approved,
            (SELECT count(*) FROM audit_log WHERE entity='trust_center' AND action='DOCUMENT_DOWNLOADED'
               AND created_at > now() - interval '30 days')::int AS downloads`,
  );
  return r!;
}
