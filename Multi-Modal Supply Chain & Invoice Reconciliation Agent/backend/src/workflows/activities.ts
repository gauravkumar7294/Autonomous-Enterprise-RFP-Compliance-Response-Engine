/**
 * Temporal activities: every side effect of the workflows lives here (DB, object storage, Claude,
 * ERP, notifications). Each one is safe to retry: writes are idempotent or keyed.
 */
import Anthropic from "@anthropic-ai/sdk";
import { ApplicationFailure, type Duration } from "@temporalio/common";
import { config } from "../core/config.js";
import { getObject, putObject } from "../core/storage.js";
import { getTemporalClient } from "../core/temporal.js";
import * as repo from "../db/repo.js";
import type { BolExtraction, InvoiceExtraction, PageInfo } from "../schemas/extraction.js";
import type { PurchaseOrder } from "../schemas/reconciliation.js";
import { chooseExtractor, extract, preprocess, triage } from "../services/documentPipeline.js";
import { fetchPurchaseOrder, postPayment } from "../services/erpClient.js";
import { bolFromExtraction, invoiceFromExtraction } from "../services/extractionMapper.js";
import { formatMoney } from "../services/money.js";
import { normalisePo } from "../services/normalise.js";
import type { LayoutWord, ProcessedDocument } from "../services/pdfProcessor.js";
import { reconcile } from "../services/reconciler.js";
import { notifyException as sendNotice } from "../services/ticketNotifier.js";
import { documentReadySignal, reconcilePoWorkflow } from "./workflows.js";
import { poWorkflowId, type DocumentReady, type ExtractableDocType } from "./types.js";

const AGENT = "SYSTEM_AGENT";

const nonRetryable = (message: string, cause?: unknown) =>
  ApplicationFailure.create({ message, type: "NonRetryableDocumentError", nonRetryable: true, cause: cause as Error });

async function mustGetDocument(documentId: string) {
  const doc = await repo.getDocument(documentId);
  if (!doc) throw nonRetryable(`Document ${documentId} not found`);
  return doc;
}

// --------------------------------------------------------------------------- intake activities
export async function preprocessDocument(input: { documentId: string }) {
  const doc = await mustGetDocument(input.documentId);
  await repo.updateDocument(doc.id, { status: "PROCESSING", error: null });
  const bytes = await getObject(doc.storage_key);

  let processed: ProcessedDocument;
  try {
    processed = await preprocess(bytes, doc.content_type);
  } catch (err) {
    throw nonRetryable(`Cannot render document: ${(err as Error).message}`, err);
  }

  const pages: PageInfo[] = [];
  for (const page of processed.pages) {
    const imageKey = `pages/${doc.id}/page-${page.page}.png`;
    await putObject(imageKey, page.png, "image/png");
    pages.push({ page: page.page, imageKey, width: page.width, height: page.height, hasTextLayer: page.hasTextLayer, hasRaster: page.hasRaster });
  }
  // Layout (text layer / OCR words) is reused by extraction, so OCR is paid for once.
  const layout: Record<number, { words: LayoutWord[]; text: string }> = {};
  for (const p of processed.pages) layout[p.page] = { words: p.words, text: p.text };
  await putObject(`pages/${doc.id}/layout.json`, Buffer.from(JSON.stringify(layout)), "application/json");

  let result;
  try {
    result = await triage(processed, doc.original_filename);
  } catch (err) {
    throw retryableOrNot(err);
  }
  await repo.updateDocument(doc.id, {
    page_count: processed.pageCount,
    pages,
    doc_type: result.docType,
    po_number: result.poNumber,
    classification: result,
  });
  await repo.audit({
    documentId: doc.id,
    poNumber: result.poNumber,
    actor: AGENT,
    action: "DOCUMENT_CLASSIFIED",
    notes: `${result.docType} (${result.method}, confidence ${result.confidence.toFixed(2)}), ${processed.pageCount} page(s)`,
    payload: { ...result, pages: pages.map((p) => ({ page: p.page, hasTextLayer: p.hasTextLayer, hasRaster: p.hasRaster })) },
  });
  return { docType: result.docType, poNumber: result.poNumber, pageCount: processed.pageCount };
}

async function loadProcessed(doc: repo.DocumentRow): Promise<ProcessedDocument> {
  const layout = JSON.parse((await getObject(`pages/${doc.id}/layout.json`)).toString("utf8")) as Record<string, { words: LayoutWord[]; text: string }>;
  const pages = await Promise.all(
    doc.pages.map(async (p) => ({
      page: p.page,
      png: new Uint8Array(await getObject(p.imageKey)),
      width: p.width,
      height: p.height,
      words: layout[p.page]?.words ?? [],
      text: layout[p.page]?.text ?? "",
      hasTextLayer: p.hasTextLayer,
      hasRaster: p.hasRaster,
    })),
  );
  return { sha256: doc.sha256, pageCount: pages.length, pages };
}

export async function extractDocument(input: { documentId: string; docType: ExtractableDocType }) {
  const doc = await mustGetDocument(input.documentId);
  const processed = await loadProcessed(doc);
  const extractor = chooseExtractor();
  let outcome;
  try {
    outcome = await extract(processed, input.docType, extractor);
  } catch (err) {
    throw retryableOrNot(err);
  }
  const data = outcome.stored.data;
  const poNumber = data.po_number.value?.trim() || doc.po_number;
  await repo.updateDocument(doc.id, {
    status: "EXTRACTED",
    doc_type: input.docType,
    po_number: poNumber,
    raw_extraction: { ...outcome.stored, handwriting_reviewed: outcome.handwritingReviewed },
    bounding_boxes: outcome.boxes,
    handwriting_detected: outcome.handwritingDetected,
    extraction_confidence: outcome.confidence,
    extractor: outcome.extractor,
  });
  await repo.audit({
    documentId: doc.id,
    poNumber,
    actor: AGENT,
    action: "DOCUMENT_EXTRACTED",
    notes:
      `${input.docType} extracted by ${outcome.extractor} (confidence ${outcome.confidence.toFixed(2)}, ` +
      `${Object.keys(outcome.boxes).length} grounded fields${outcome.handwritingDetected ? ", handwriting detected" : ""})`,
  });
  return { poNumber, confidence: outcome.confidence, handwritingDetected: outcome.handwritingDetected };
}

/** Claude 4xx errors (other than rate limits) will not succeed on retry. */
function retryableOrNot(err: unknown): Error {
  if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError || err instanceof Anthropic.APIConnectionError) {
    return err as Error;
  }
  if (err instanceof Anthropic.APIError && err.status && err.status >= 400 && err.status < 500) {
    return nonRetryable(`Vision model request rejected (${err.status}): ${err.message}`, err);
  }
  if (err instanceof Error && /declined|did not match|cut off/.test(err.message)) return nonRetryable(err.message, err);
  return err as Error;
}

export async function markNeedsTriage(input: { documentId: string; reason: string }) {
  await repo.updateDocument(input.documentId, { status: "NEEDS_TRIAGE", error: input.reason });
  await repo.audit({ documentId: input.documentId, actor: AGENT, action: "NEEDS_TRIAGE", notes: input.reason });
}

export async function fileReferenceDocument(input: { documentId: string; poNumber: string | null }) {
  await repo.updateDocument(input.documentId, { status: "EXTRACTED", doc_type: "PO", po_number: input.poNumber });
  await repo.audit({
    documentId: input.documentId,
    poNumber: input.poNumber,
    actor: AGENT,
    action: "PO_COPY_FILED",
    notes: "Purchase-order copy filed for reference; the ERP record is authoritative.",
  });
}

/** Signal-with-start: groups every document of a PO into one long-running workflow. */
export async function routeToPoWorkflow(input: { poNumber: string; documentId: string; docType: ExtractableDocType }) {
  const po = await fetchPurchaseOrder(input.poNumber);
  const canonical = po?.poNumber ?? input.poNumber.trim().toUpperCase();
  const workflowId = poWorkflowId(normalisePo(canonical));
  if (po && po.poNumber !== input.poNumber) await repo.updateDocument(input.documentId, { po_number: po.poNumber });
  const client = await getTemporalClient();
  await client.workflow.signalWithStart(reconcilePoWorkflow, {
    workflowId,
    taskQueue: config.TEMPORAL_TASK_QUEUE,
    args: [
      {
        poNumber: canonical,
        bolWaitTimeout: config.BOL_WAIT_TIMEOUT as Duration,
        reminderInterval: config.DECISION_REMINDER_INTERVAL as Duration,
        idleClose: config.PO_WORKFLOW_IDLE_CLOSE as Duration,
      },
    ],
    signal: documentReadySignal,
    signalArgs: [{ documentId: input.documentId, docType: input.docType } satisfies DocumentReady],
  });
  await repo.updateDocument(input.documentId, { workflow_id: workflowId });
  await repo.audit({
    documentId: input.documentId,
    poNumber: canonical,
    actor: AGENT,
    action: "ROUTED_TO_PO_WORKFLOW",
    notes: `${input.docType} routed to ${workflowId}${po ? "" : " (PO not found in ERP)"}`,
  });
  return { poNumber: canonical, workflowId };
}

// --------------------------------------------------------------------------- reconciliation
export const loadPoDocuments = (input: { poNumber: string }) => repo.loadPoDocuments(input.poNumber);

export async function runThreeWayMatch(input: { poNumber: string; invoiceDocId: string; bolDocId: string | null; workflowId: string }) {
  const existing = await repo.getRunByInvoice(input.invoiceDocId);
  if (existing) return { runId: existing.id, status: existing.status, summary: existing.match_result.summary };

  const invoiceDoc = await mustGetDocument(input.invoiceDocId);
  const bolDoc = input.bolDocId ? await mustGetDocument(input.bolDocId) : null;
  if (invoiceDoc.raw_extraction?.doc_type !== "INVOICE") throw nonRetryable(`Document ${invoiceDoc.id} has no invoice extraction`);

  const po: PurchaseOrder | null = await fetchPurchaseOrder(input.poNumber);
  const opts = { minFieldConfidence: config.MIN_FIELD_CONFIDENCE };
  const invoice = invoiceFromExtraction(invoiceDoc.raw_extraction.data as InvoiceExtraction, { documentId: invoiceDoc.id, sha256: invoiceDoc.sha256 }, opts);
  const bolExtraction = bolDoc?.raw_extraction?.doc_type === "BOL" ? bolDoc.raw_extraction : null;
  const bol = bolExtraction
    ? bolFromExtraction(bolExtraction.data as BolExtraction, { documentId: bolDoc!.id, handwritingReviewed: Boolean((bolExtraction as { handwriting_reviewed?: boolean }).handwriting_reviewed) }, opts)
    : null;
  const vendorId = po?.vendorId ?? invoice.vendorId;
  const priorInvoices = await repo.findPriorInvoices({ vendorId, sha256: invoiceDoc.sha256, excludeDocumentId: invoiceDoc.id });

  const result = reconcile({
    po,
    invoice,
    bol,
    priorInvoices,
    policy: {
      priceTolerancePct: config.PRICE_TOLERANCE_PCT,
      amountTolerance: String(config.AMOUNT_TOLERANCE),
      requireReceiverSignature: config.REQUIRE_RECEIVER_SIGNATURE,
    },
  });

  const { run, created } = await repo.createRun({
    poNumber: input.poNumber,
    invoiceDocId: invoiceDoc.id,
    bolDocId: bolDoc?.id ?? null,
    workflowId: input.workflowId,
    vendorId,
    invoiceNumber: invoice.invoiceNumber,
    result,
  });
  if (created) {
    await repo.audit({
      runId: run.id,
      poNumber: input.poNumber,
      actor: AGENT,
      action: result.status === "MATCHED" ? "THREE_WAY_MATCH_PASSED" : "DISCREPANCY_FOUND",
      notes: result.summary,
      payload: { totals: result.totals, codes: result.discrepancies.map((d) => d.code) },
    });
  }
  return { runId: run.id, status: run.status, summary: result.summary };
}

export async function postPaymentToErp(input: { runId: string; mode: "FULL" | "SHORT_PAY"; actor: string }) {
  const run = await repo.getRun(input.runId);
  if (!run) throw nonRetryable(`Run ${input.runId} not found`);
  const amount = input.mode === "FULL" ? run.invoice_total : run.recommended_payable;
  if (!amount || Number(amount) <= 0) {
    await repo.audit({ runId: run.id, poNumber: run.po_number, actor: input.actor, action: "PAYMENT_SKIPPED", notes: `Nothing payable (${input.mode})` });
    return { paymentId: null };
  }
  const payment = await postPayment({
    idempotencyKey: `${run.id}:${input.mode}`,
    poNumber: run.po_number,
    vendorId: run.vendor_id ?? "UNKNOWN",
    invoiceNumber: run.invoice_number ?? "UNKNOWN",
    amount,
    currency: run.currency ?? "USD",
    paymentType: input.mode,
    approvedBy: input.actor,
    reconciliationRunId: run.id,
    discrepancyCodes: run.discrepancies.map((d) => d.code),
  });
  await repo.updateRun(run.id, { erp_payment_id: payment.id });
  const invoiceDoc = await repo.getDocument(run.invoice_doc_id);
  await repo.addToLedger({
    vendorId: run.vendor_id ?? "UNKNOWN",
    invoiceNumber: run.invoice_number ?? "UNKNOWN",
    total: run.invoice_total ?? amount,
    sha256: invoiceDoc?.sha256 ?? "",
    poNumber: run.po_number,
    runId: run.id,
    status: "PAID",
  });
  await repo.audit({
    runId: run.id,
    poNumber: run.po_number,
    actor: input.actor,
    action: input.mode === "FULL" ? "PAYMENT_POSTED" : "SHORT_PAYMENT_POSTED",
    notes: `${formatMoney(amount, run.currency ?? "USD")} posted to ERP (payment ${payment.id})`,
  });
  return { paymentId: payment.id };
}

export async function finalizeRun(input: {
  runId: string;
  resolution: "AUTO_APPROVED" | "APPROVED_FULL" | "APPROVED_SHORT_PAY" | "REJECTED";
  actor: string;
  notes: string;
}) {
  const run = await repo.getRun(input.runId);
  if (!run) throw nonRetryable(`Run ${input.runId} not found`);
  if (run.resolution) return; // already finalized (retry)
  await repo.updateRun(run.id, {
    status: input.resolution === "AUTO_APPROVED" ? "MATCHED" : "RESOLVED",
    resolution: input.resolution,
    resolved_by: input.actor,
    resolved: true,
  });
  await repo.audit({ runId: run.id, poNumber: run.po_number, actor: input.actor, action: input.resolution, notes: input.notes || null });
}

export async function notifyException(input: { runId: string; reminder: boolean }) {
  const run = await repo.getRun(input.runId);
  if (!run) throw nonRetryable(`Run ${input.runId} not found`);
  if (run.status !== "EXCEPTION") return { ticketUrl: run.ticket_url };
  const po = await fetchPurchaseOrder(run.po_number).catch(() => null);
  const currency = run.currency ?? "USD";
  const result = await sendNotice({
    runId: run.id,
    poNumber: run.po_number,
    vendor: po?.vendorName ?? run.vendor_id ?? "Unknown vendor",
    invoiceNumber: run.invoice_number,
    invoiceTotal: formatMoney(run.invoice_total ?? 0, currency),
    recommendedPayable: formatMoney(run.recommended_payable ?? 0, currency),
    variance: formatMoney(run.variance_amount ?? 0, currency),
    summary: run.match_result.summary,
    blocking: run.discrepancies.filter((d) => d.severity === "BLOCKING"),
    reminder: input.reminder,
  });
  if (result.ticketUrl && !run.ticket_url) await repo.updateRun(run.id, { ticket_url: result.ticketUrl });
  await repo.audit({
    runId: run.id,
    poNumber: run.po_number,
    actor: AGENT,
    action: input.reminder ? "EXCEPTION_REMINDER_SENT" : "EXCEPTION_ROUTED",
    notes: `Notified via ${result.channels.join(", ") || "none"}${result.ticketUrl ? ` (${result.ticketUrl})` : ""}${result.errors.length ? `; errors: ${result.errors.join("; ")}` : ""}`,
  });
  return { ticketUrl: result.ticketUrl ?? run.ticket_url };
}
