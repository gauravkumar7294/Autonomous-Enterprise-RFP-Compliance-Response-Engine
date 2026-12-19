/** Data access. Plain SQL, parameterised; NUMERIC values travel as strings. */
import { pool, query, queryOne, readPool, type Queryable } from "../core/database.js";
import type { DocType, GroundedBox, PageInfo, StoredExtraction } from "../schemas/extraction.js";
import type { MatchResult, PriorInvoice, PurchaseOrder } from "../schemas/reconciliation.js";
import { normaliseInvoiceNumber, normalisePo, sqlNormalisePo } from "../services/normalise.js";

// ------------------------------------------------------------------------------- documents
export type DocumentStatus = "RECEIVED" | "PROCESSING" | "EXTRACTED" | "NEEDS_TRIAGE" | "FAILED";

export interface DocumentRow {
  id: string;
  po_number: string | null;
  doc_type: DocType;
  status: DocumentStatus;
  source: string;
  source_ref: string | null;
  original_filename: string;
  content_type: string;
  sha256: string;
  s3_url: string;
  storage_key: string;
  page_count: number | null;
  pages: PageInfo[];
  classification: { docType: DocType; confidence: number; method: string; poNumber: string | null } | null;
  raw_extraction: StoredExtraction | null;
  bounding_boxes: Record<string, GroundedBox>;
  handwriting_detected: boolean;
  extraction_confidence: string | null;
  extractor: string | null;
  workflow_id: string | null;
  error: string | null;
  created_at: Date;
  updated_at: Date;
}

export async function insertDocument(d: {
  source: string;
  sourceRef: string | null;
  filename: string;
  contentType: string;
  sha256: string;
  storageKey: string;
  s3Url: string;
  id?: string;
}): Promise<string> {
  const row = await queryOne<{ id: string }>(
    `INSERT INTO documents (id, source, source_ref, original_filename, content_type, sha256, storage_key, s3_url)
     VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [d.id ?? null, d.source, d.sourceRef, d.filename, d.contentType, d.sha256, d.storageKey, d.s3Url],
  );
  return row!.id;
}

export const getDocument = (id: string, db: Queryable = pool) =>
  queryOne<DocumentRow>("SELECT * FROM documents WHERE id = $1", [id], db);

const DOC_COLUMNS = new Set([
  "po_number", "doc_type", "status", "page_count", "pages", "classification", "raw_extraction",
  "bounding_boxes", "handwriting_detected", "extraction_confidence", "extractor", "workflow_id", "error",
]);
const JSON_COLUMNS = new Set(["pages", "classification", "raw_extraction", "bounding_boxes"]);

export async function updateDocument(id: string, patch: Record<string, unknown>, db: Queryable = pool): Promise<void> {
  const keys = Object.keys(patch).filter((k) => DOC_COLUMNS.has(k));
  if (!keys.length) return;
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(", ");
  const values = keys.map((k) => (JSON_COLUMNS.has(k) && patch[k] !== null ? JSON.stringify(patch[k]) : patch[k]));
  await query(`UPDATE documents SET ${sets}, updated_at = now() WHERE id = $1`, [id, ...values], db);
}

export async function listDocuments(filter: { status?: string; poNumber?: string; limit?: number }) {
  return query<Omit<DocumentRow, "raw_extraction" | "bounding_boxes" | "pages">>(
    `SELECT id, po_number, doc_type, status, source, source_ref, original_filename, content_type, sha256, page_count,
            classification, handwriting_detected, extraction_confidence, extractor, workflow_id, error, created_at, updated_at
       FROM documents
      WHERE ($1::text IS NULL OR status = $1) AND ($2::text IS NULL OR po_number = $2)
      ORDER BY created_at DESC LIMIT $3`,
    [filter.status ?? null, filter.poNumber ?? null, filter.limit ?? 100],
    readPool,
  );
}

export const findDocumentsBySha = async (sha: string) =>
  (await query<{ id: string }>("SELECT id FROM documents WHERE sha256 = $1 ORDER BY created_at", [sha])).map((r) => r.id);

/** What a PO workflow needs on (re)start: invoices not yet reconciled and the latest BOL. */
export async function loadPoDocuments(poNumber: string) {
  const norm = normalisePo(poNumber);
  const invoices = await query<{ id: string }>(
    `SELECT d.id FROM documents d
      WHERE d.doc_type = 'INVOICE' AND d.status = 'EXTRACTED'
        AND ${sqlNormalisePo("d.po_number")} = $1
        AND NOT EXISTS (SELECT 1 FROM reconciliation_runs r WHERE r.invoice_doc_id = d.id)
      ORDER BY d.created_at`,
    [norm],
  );
  const bol = await queryOne<{ id: string }>(
    `SELECT id FROM documents
      WHERE doc_type = 'BOL' AND status = 'EXTRACTED'
        AND ${sqlNormalisePo("po_number")} = $1
      ORDER BY created_at DESC LIMIT 1`,
    [norm],
  );
  return { invoiceIds: invoices.map((r) => r.id), bolId: bol?.id ?? null };
}

// ------------------------------------------------------------------------------- ERP mirror
export async function getPurchaseOrder(poNumber: string, db: Queryable = pool): Promise<PurchaseOrder | null> {
  const po = await queryOne<{
    po_number: string; vendor_id: string; name: string; aliases: string[]; currency: string;
    freight_allowance: string; status: PurchaseOrder["status"];
  }>(
    `SELECT p.po_number, p.vendor_id, v.name, v.aliases, p.currency, p.freight_allowance, p.status
       FROM purchase_orders p JOIN vendors v USING (vendor_id)
      WHERE ${sqlNormalisePo("p.po_number")} = $1`,
    [normalisePo(poNumber)],
    db,
  );
  if (!po) return null;
  const lines = await query<{ line_no: number; sku: string; description: string; ordered_qty: string; agreed_unit_price: string }>(
    "SELECT line_no, sku, description, ordered_qty, agreed_unit_price FROM po_line_items WHERE po_number = $1 ORDER BY line_no",
    [po.po_number],
    db,
  );
  return {
    poNumber: po.po_number,
    vendorId: po.vendor_id,
    vendorName: po.name,
    vendorAliases: po.aliases,
    currency: po.currency.trim(),
    freightAllowance: po.freight_allowance,
    status: po.status,
    lines: lines.map((l) => ({
      lineNo: l.line_no,
      sku: l.sku,
      description: l.description,
      orderedQty: l.ordered_qty,
      unitPrice: l.agreed_unit_price,
    })),
  };
}

export async function insertErpPayment(p: {
  idempotencyKey: string;
  poNumber: string;
  vendorId: string;
  invoiceNumber: string;
  amount: string;
  currency: string;
  paymentType: "FULL" | "SHORT_PAY";
  payload: unknown;
}): Promise<{ id: string; created: boolean }> {
  const inserted = await queryOne<{ id: string }>(
    `INSERT INTO erp_payments (idempotency_key, po_number, vendor_id, invoice_number, amount, currency, payment_type, payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
    [p.idempotencyKey, p.poNumber, p.vendorId, p.invoiceNumber, p.amount, p.currency, p.paymentType, JSON.stringify(p.payload)],
  );
  if (inserted) return { id: inserted.id, created: true };
  const existing = await queryOne<{ id: string }>("SELECT id FROM erp_payments WHERE idempotency_key = $1", [p.idempotencyKey]);
  return { id: existing!.id, created: false };
}

// ------------------------------------------------------------------------- duplicate history
export async function findPriorInvoices(args: {
  vendorId: string | null;
  sha256: string;
  excludeDocumentId: string;
}): Promise<PriorInvoice[]> {
  const ledger = await query<{ id: string; vendor_id: string; invoice_number: string; invoice_total: string; sha256: string | null; status: string }>(
    `SELECT id, vendor_id, invoice_number, invoice_total, sha256, status FROM invoice_ledger
      WHERE upper(vendor_id) = upper($1) OR sha256 = $2`,
    [args.vendorId ?? "", args.sha256],
  );
  // Invoices still in flight (or already matched) also count: the same invoice e-mailed twice.
  const inflight = await query<{ invoice_doc_id: string; vendor_id: string; invoice_number: string; invoice_total: string; sha256: string; status: string }>(
    `SELECT r.invoice_doc_id, r.vendor_id, r.invoice_number, r.invoice_total, d.sha256, r.status
       FROM reconciliation_runs r JOIN documents d ON d.id = r.invoice_doc_id
      WHERE r.invoice_doc_id <> $3
        AND (r.resolution IS NULL OR r.resolution <> 'REJECTED')
        AND r.invoice_number IS NOT NULL AND r.invoice_total IS NOT NULL
        AND (upper(r.vendor_id) = upper($1) OR d.sha256 = $2)`,
    [args.vendorId ?? "", args.sha256, args.excludeDocumentId],
  );
  return [
    ...ledger.map((l) => ({
      source: "ledger" as const,
      ref: l.id,
      vendorId: l.vendor_id,
      invoiceNumber: l.invoice_number,
      invoiceTotal: l.invoice_total,
      sha256: l.sha256,
      status: l.status,
    })),
    ...inflight.map((r) => ({
      source: "document" as const,
      ref: r.invoice_doc_id,
      vendorId: r.vendor_id,
      invoiceNumber: r.invoice_number,
      invoiceTotal: r.invoice_total,
      sha256: r.sha256,
      status: r.status === "MATCHED" ? "APPROVED" : "PENDING REVIEW",
    })),
  ];
}

export async function addToLedger(
  l: { vendorId: string; invoiceNumber: string; total: string; sha256: string; poNumber: string; runId: string; status: "APPROVED" | "PAID" },
  db: Queryable = pool,
) {
  await query(
    `INSERT INTO invoice_ledger (vendor_id, invoice_number, invoice_number_norm, invoice_total, sha256, po_number, run_id, status)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8 WHERE NOT EXISTS (SELECT 1 FROM invoice_ledger WHERE run_id = $7)`,
    [l.vendorId, l.invoiceNumber, normaliseInvoiceNumber(l.invoiceNumber), l.total, l.sha256, l.poNumber, l.runId, l.status],
    db,
  );
}

// ------------------------------------------------------------------------------ runs
export interface RunRow {
  id: string;
  po_number: string;
  invoice_doc_id: string;
  bol_doc_id: string | null;
  workflow_id: string;
  status: "MATCHED" | "EXCEPTION" | "RESOLVED";
  resolution: "AUTO_APPROVED" | "APPROVED_FULL" | "APPROVED_SHORT_PAY" | "REJECTED" | null;
  vendor_id: string | null;
  invoice_number: string | null;
  currency: string | null;
  invoice_total: string | null;
  recommended_payable: string | null;
  variance_amount: string | null;
  discrepancies: MatchResult["discrepancies"];
  match_result: MatchResult;
  ticket_url: string | null;
  erp_payment_id: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  created_at: Date;
}

export const getRun = (id: string, db: Queryable = pool) =>
  queryOne<RunRow>("SELECT * FROM reconciliation_runs WHERE id = $1", [id], db);

export const getRunByInvoice = (invoiceDocId: string, db: Queryable = pool) =>
  queryOne<RunRow>("SELECT * FROM reconciliation_runs WHERE invoice_doc_id = $1", [invoiceDocId], db);

/** Idempotent per invoice: a retried activity returns the run it already created. */
export async function createRun(
  r: {
    poNumber: string;
    invoiceDocId: string;
    bolDocId: string | null;
    workflowId: string;
    vendorId: string | null;
    invoiceNumber: string | null;
    result: MatchResult;
  },
  db: Queryable = pool,
): Promise<{ run: RunRow; created: boolean }> {
  const inserted = await queryOne<RunRow>(
    `INSERT INTO reconciliation_runs
       (po_number, invoice_doc_id, bol_doc_id, workflow_id, status, vendor_id, invoice_number, currency,
        invoice_total, recommended_payable, variance_amount, discrepancies, match_result)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (invoice_doc_id) DO NOTHING RETURNING *`,
    [
      r.poNumber, r.invoiceDocId, r.bolDocId, r.workflowId, r.result.status, r.vendorId, r.invoiceNumber,
      r.result.totals.currency, r.result.totals.invoiceTotal ?? r.result.totals.computedInvoiceTotal,
      r.result.totals.recommendedPayable, r.result.totals.variance,
      JSON.stringify(r.result.discrepancies), JSON.stringify(r.result),
    ],
    db,
  );
  if (inserted) return { run: inserted, created: true };
  const existing = await queryOne<RunRow>("SELECT * FROM reconciliation_runs WHERE invoice_doc_id = $1", [r.invoiceDocId], db);
  return { run: existing!, created: false };
}

export async function updateRun(
  id: string,
  patch: Partial<Pick<RunRow, "status" | "resolution" | "ticket_url" | "erp_payment_id" | "resolved_by">> & { resolved?: boolean },
  db: Queryable = pool,
) {
  await query(
    `UPDATE reconciliation_runs SET
        status = COALESCE($2, status),
        resolution = COALESCE($3, resolution),
        ticket_url = COALESCE($4, ticket_url),
        erp_payment_id = COALESCE($5, erp_payment_id),
        resolved_by = COALESCE($6, resolved_by),
        resolved_at = CASE WHEN $7 THEN COALESCE(resolved_at, now()) ELSE resolved_at END
      WHERE id = $1`,
    [id, patch.status ?? null, patch.resolution ?? null, patch.ticket_url ?? null, patch.erp_payment_id ?? null, patch.resolved_by ?? null, patch.resolved ?? false],
    db,
  );
}

export async function listRuns(filter: { status?: string; q?: string; limit?: number; offset?: number }) {
  return query<Omit<RunRow, "match_result">>(
    `SELECT r.id, r.po_number, r.invoice_doc_id, r.bol_doc_id, r.workflow_id, r.status, r.resolution, r.vendor_id,
            v.name AS vendor_name, r.invoice_number, r.currency, r.invoice_total, r.recommended_payable, r.variance_amount,
            r.discrepancies, r.ticket_url, r.resolved_by, r.resolved_at, r.created_at
       FROM reconciliation_runs r LEFT JOIN vendors v ON v.vendor_id = r.vendor_id
      WHERE ($1::text IS NULL OR r.status = $1)
        AND ($2::text IS NULL OR r.po_number ILIKE '%' || $2 || '%' OR r.invoice_number ILIKE '%' || $2 || '%' OR v.name ILIKE '%' || $2 || '%')
      ORDER BY CASE r.status WHEN 'EXCEPTION' THEN 0 ELSE 1 END, r.created_at DESC
      LIMIT $3 OFFSET $4`,
    [filter.status ?? null, filter.q ?? null, filter.limit ?? 50, filter.offset ?? 0],
    readPool,
  );
}

export async function runStats() {
  return queryOne<{
    total: string; matched: string; exceptions: string; resolved: string; open_variance: string;
    auto_approved_amount: string; awaiting_extraction: string; needs_triage: string;
  }>(
    `SELECT count(*)::text AS total,
            count(*) FILTER (WHERE status = 'MATCHED')::text AS matched,
            count(*) FILTER (WHERE status = 'EXCEPTION')::text AS exceptions,
            count(*) FILTER (WHERE status = 'RESOLVED')::text AS resolved,
            COALESCE(sum(variance_amount) FILTER (WHERE status = 'EXCEPTION'), 0)::text AS open_variance,
            COALESCE(sum(invoice_total) FILTER (WHERE status = 'MATCHED'), 0)::text AS auto_approved_amount,
            (SELECT count(*) FROM documents WHERE status IN ('RECEIVED','PROCESSING'))::text AS awaiting_extraction,
            (SELECT count(*) FROM documents WHERE status = 'NEEDS_TRIAGE')::text AS needs_triage
       FROM reconciliation_runs`,
    [],
    readPool,
  );
}

/** A vendor's recent reconciliations and how they were decided (reader pool). */
export async function vendorHistory(vendorId: string, limit = 20) {
  const [vendor, runs, summary] = await Promise.all([
    queryOne<{ vendor_id: string; name: string; aliases: string[] }>(
      "SELECT vendor_id, name, aliases FROM vendors WHERE vendor_id = $1", [vendorId], readPool),
    query<{ id: string; po_number: string; invoice_number: string | null; status: string; resolution: string | null;
            invoice_total: string | null; variance_amount: string | null; codes: string[]; created_at: Date }>(
      `SELECT id, po_number, invoice_number, status, resolution, invoice_total, variance_amount,
              ARRAY(SELECT DISTINCT d->>'code' FROM jsonb_array_elements(discrepancies) d) AS codes, created_at
         FROM reconciliation_runs WHERE vendor_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [vendorId, limit], readPool),
    queryOne<{ runs: string; exceptions: string; rejected: string; short_paid: string; total_billed: string; total_variance: string }>(
      `SELECT count(*)::text AS runs,
              count(*) FILTER (WHERE status = 'EXCEPTION' OR resolution IN ('APPROVED_FULL','APPROVED_SHORT_PAY','REJECTED'))::text AS exceptions,
              count(*) FILTER (WHERE resolution = 'REJECTED')::text AS rejected,
              count(*) FILTER (WHERE resolution = 'APPROVED_SHORT_PAY')::text AS short_paid,
              COALESCE(sum(invoice_total), 0)::text AS total_billed,
              COALESCE(sum(variance_amount), 0)::text AS total_variance
         FROM reconciliation_runs WHERE vendor_id = $1`,
      [vendorId], readPool),
  ]);
  return { vendor, summary, recentRuns: runs };
}

// ------------------------------------------------------------------------------ audit
export async function audit(
  e: { runId?: string | null; documentId?: string | null; poNumber?: string | null; actor: string; action: string; notes?: string | null; payload?: unknown },
  db: Queryable = pool,
) {
  await query(
    "INSERT INTO audit_logs (run_id, document_id, po_number, actor, action, notes, payload) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [e.runId ?? null, e.documentId ?? null, e.poNumber ?? null, e.actor, e.action, e.notes ?? null, e.payload === undefined ? null : JSON.stringify(e.payload)],
    db,
  );
}

export const auditTrail = (filter: { runId?: string; documentIds?: string[] }) =>
  query<{ id: string; run_id: string | null; document_id: string | null; actor: string; action: string; notes: string | null; payload: unknown; created_at: Date }>(
    `SELECT id, run_id, document_id, actor, action, notes, payload, created_at FROM audit_logs
      WHERE run_id = $1 OR document_id = ANY($2::uuid[]) ORDER BY created_at, id`,
    [filter.runId ?? null, filter.documentIds ?? []],
  );
