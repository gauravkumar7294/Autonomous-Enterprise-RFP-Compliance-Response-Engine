/**
 * Turns a (grounded) extraction into the plain inputs of the reconciler, and decides which
 * fields are too uncertain to trust. Anything below the confidence floor becomes a BLOCKING
 * discrepancy in the reconciler, so a misread can never be auto-approved.
 */
import type { BolExtraction, InvoiceExtraction, NumField, TextField } from "../schemas/extraction.js";
import type { BolData, FieldQuality, InvoiceData } from "../schemas/reconciliation.js";
import { D } from "./money.js";

export interface MapperOptions {
  minFieldConfidence: number;
}

const num = (f: NumField | undefined | null) =>
  f && f.value !== null && Number.isFinite(f.value) ? D(String(f.value)).toString() : null;
const text = (f: TextField | undefined | null) => (f && f.value !== null && f.value.trim() ? f.value.trim() : null);

class QualityTracker {
  readonly q: FieldQuality = { lowConfidence: [], missing: [] };
  constructor(private readonly min: number) {}
  /** Present value with low confidence -> lowConfidence. Absent value -> missing (if required). */
  check(path: string, f: { value: unknown; confidence: number } | null | undefined, required: boolean) {
    const present = f && f.value !== null && f.value !== "";
    if (!present) {
      if (required) this.q.missing.push(path);
      return;
    }
    if (f.confidence < this.min) this.q.lowConfidence.push(path);
  }
}

export function invoiceFromExtraction(
  ex: InvoiceExtraction,
  meta: { documentId: string; sha256: string },
  opts: MapperOptions,
): InvoiceData {
  const qt = new QualityTracker(opts.minFieldConfidence);
  qt.check("invoice_number", ex.invoice_number, true);
  qt.check("po_number", ex.po_number, true);
  qt.check("invoice_total", ex.invoice_total, true);
  qt.check("subtotal", ex.subtotal, false);
  qt.check("tax_amount", ex.tax_amount, false);
  qt.check("freight_charges", ex.freight_charges, false);
  qt.check("currency", ex.currency, false);
  if (text(ex.vendor_id)) qt.check("vendor_id", ex.vendor_id, true);
  else qt.check("vendor_name", ex.vendor_name, true);
  if (ex.line_items.length === 0) qt.q.missing.push("line_items");
  ex.line_items.forEach((l, i) => {
    qt.check(`line_items[${i}].sku`, l.sku, true);
    qt.check(`line_items[${i}].billed_qty`, l.billed_qty, true);
    qt.check(`line_items[${i}].unit_price`, l.unit_price, true);
    qt.check(`line_items[${i}].line_amount`, l.line_amount, false);
  });
  if (ex.overall_confidence < opts.minFieldConfidence) qt.q.lowConfidence.push("overall_confidence");

  return {
    documentId: meta.documentId,
    sha256: meta.sha256,
    invoiceNumber: text(ex.invoice_number),
    poNumber: text(ex.po_number),
    vendorName: text(ex.vendor_name),
    vendorId: text(ex.vendor_id),
    currency: text(ex.currency)?.toUpperCase() ?? null,
    subtotal: num(ex.subtotal),
    tax: num(ex.tax_amount),
    freight: num(ex.freight_charges),
    total: num(ex.invoice_total),
    lines: ex.line_items.map((l, i) => ({
      lineNo: l.line_no ?? i + 1,
      sku: text(l.sku),
      description: l.description,
      billedQty: num(l.billed_qty),
      unitPrice: num(l.unit_price),
      lineAmount: num(l.line_amount),
      alteredByHand: l.altered_by_hand,
      printedQty: l.printed_qty === null ? null : D(String(l.printed_qty)).toString(),
    })),
    handwritingNotes: ex.handwriting.map((h) => `${h.text} (${h.interpretation})`),
    quality: qt.q,
  };
}

export function bolFromExtraction(
  ex: BolExtraction,
  meta: { documentId: string; handwritingReviewed: boolean },
  opts: MapperOptions,
): BolData {
  const qt = new QualityTracker(opts.minFieldConfidence);
  qt.check("po_number", ex.po_number, true);
  if (ex.line_items.length === 0) qt.q.missing.push("line_items");
  ex.line_items.forEach((l, i) => {
    qt.check(`line_items[${i}].sku`, l.sku, true);
    qt.check(`line_items[${i}].received_qty`, l.received_qty, true);
    qt.check(`line_items[${i}].damaged_qty`, l.damaged_qty, false);
  });
  const sig = ex.receiver_signature;
  if (sig.present && sig.confidence < opts.minFieldConfidence) qt.q.lowConfidence.push("receiver_signature");
  if (ex.overall_confidence < opts.minFieldConfidence) qt.q.lowConfidence.push("overall_confidence");

  return {
    documentId: meta.documentId,
    bolNumber: text(ex.bol_number),
    poNumber: text(ex.po_number),
    receiverSignature: sig.present ? (sig.confidence >= opts.minFieldConfidence ? true : null) : false,
    lines: ex.line_items.map((l) => ({
      sku: text(l.sku),
      description: l.description,
      shippedQty: num(l.shipped_qty),
      receivedQty: num(l.received_qty),
      damagedQty: num(l.damaged_qty),
      note: l.receiving_note?.trim() || null,
    })),
    handwritingNotes: ex.handwriting.map((h) => `${h.text} (${h.interpretation})`),
    handwritingReviewed: meta.handwritingReviewed,
    quality: qt.q,
  };
}
