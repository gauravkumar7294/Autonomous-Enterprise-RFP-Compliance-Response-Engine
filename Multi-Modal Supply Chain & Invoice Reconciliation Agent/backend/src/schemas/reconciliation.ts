import { z } from "zod";

// ------------------------------------------------------------------ reconciler inputs (plain data)
export interface PurchaseOrder {
  poNumber: string;
  vendorId: string;
  vendorName: string;
  vendorAliases: string[];
  currency: string;
  freightAllowance: string; // decimal strings: money never travels as float
  status: "OPEN" | "CLOSED" | "CANCELLED";
  lines: Array<{ lineNo: number; sku: string; description: string; orderedQty: string; unitPrice: string }>;
}

export interface FieldQuality {
  /** Field paths (e.g. "invoice_total", "line_items[2].billed_qty") read below the confidence floor. */
  lowConfidence: string[];
  /** Required fields that could not be read at all. */
  missing: string[];
}

export interface InvoiceData {
  documentId: string;
  sha256: string;
  invoiceNumber: string | null;
  poNumber: string | null;
  vendorName: string | null;
  vendorId: string | null;
  currency: string | null;
  subtotal: string | null;
  tax: string | null;
  freight: string | null;
  total: string | null;
  lines: Array<{
    lineNo: number;
    sku: string | null;
    description: string;
    billedQty: string | null;
    unitPrice: string | null;
    lineAmount: string | null;
    alteredByHand: boolean;
    printedQty: string | null;
  }>;
  handwritingNotes: string[];
  quality: FieldQuality;
}

export interface BolData {
  documentId: string;
  bolNumber: string | null;
  poNumber: string | null;
  receiverSignature: boolean | null;
  lines: Array<{
    sku: string | null;
    description: string;
    shippedQty: string | null;
    receivedQty: string | null;
    damagedQty: string | null;
    note: string | null;
  }>;
  handwritingNotes: string[];
  /** false when a page has raster content (a scan, a photo) that no vision model has looked at. */
  handwritingReviewed: boolean;
  quality: FieldQuality;
}

export interface PriorInvoice {
  source: "ledger" | "document";
  ref: string; // ledger id or document id
  vendorId: string;
  invoiceNumber: string;
  invoiceTotal: string;
  sha256: string | null;
  status: string;
}

export interface MatchPolicy {
  priceTolerancePct: number; // 0.02 = 2%
  amountTolerance: string; // rounding slack for arithmetic checks, e.g. "0.01"
  requireReceiverSignature: boolean;
}

// ---------------------------------------------------------------------------- reconciler output
export const DiscrepancyCode = z.enum([
  "MISSING_BOL",
  "PO_NOT_FOUND",
  "PO_NOT_OPEN",
  "PO_NUMBER_MISMATCH",
  "VENDOR_MISMATCH",
  "CURRENCY_MISMATCH",
  "DUPLICATE_INVOICE",
  "QTY_EXCEEDS_RECEIVED",
  "QTY_EXCEEDS_ORDERED",
  "QTY_BELOW_RECEIVED",
  "NOT_ON_BOL",
  "UNORDERED_ITEM",
  "PRICE_OVER_TOLERANCE",
  "PRICE_WITHIN_TOLERANCE",
  "PRICE_BELOW_PO",
  "MATH_LINE_MISMATCH",
  "MATH_SUBTOTAL_MISMATCH",
  "MATH_TOTAL_MISMATCH",
  "FREIGHT_OVER_ALLOWANCE",
  "INVOICE_ALTERED_BY_HAND",
  "MISSING_RECEIVER_SIGNATURE",
  "HANDWRITING_NOT_REVIEWED",
  "LOW_CONFIDENCE_EXTRACTION",
  "EXTRACTION_INCOMPLETE",
]);
export type DiscrepancyCode = z.infer<typeof DiscrepancyCode>;

export const Severity = z.enum(["BLOCKING", "WARNING", "INFO"]);
export type Severity = z.infer<typeof Severity>;

export const DiscrepancyItem = z.object({
  code: DiscrepancyCode,
  severity: Severity,
  lineNo: z.number().int().nullable(),
  sku: z.string().nullable(),
  message: z.string(),
  expected: z.string().nullable(),
  actual: z.string().nullable(),
  varianceAmount: z.string().nullable(), // signed, in invoice currency
  /** Field paths on the source documents, so the UI can highlight the evidence. */
  evidence: z.array(z.object({ doc: z.enum(["PO", "BOL", "INVOICE"]), field: z.string() })),
});
export type DiscrepancyItem = z.infer<typeof DiscrepancyItem>;

export interface ThreeWayLine {
  sku: string;
  description: string;
  poLineNo: number | null;
  invoiceLineIndex: number | null; // index into invoice line_items
  bolLineIndex: number | null;
  orderedQty: string | null;
  receivedQty: string | null;
  billedQty: string | null;
  poUnitPrice: string | null;
  invoiceUnitPrice: string | null;
  pricePctDiff: string | null;
  billedAmount: string | null;
  payableQty: string;
  payableAmount: string;
  status: "OK" | "VARIANCE" | "INFO";
}

export interface MatchResult {
  status: "MATCHED" | "EXCEPTION";
  discrepancies: DiscrepancyItem[];
  lines: ThreeWayLine[];
  totals: {
    currency: string;
    invoiceTotal: string | null;
    computedInvoiceTotal: string | null;
    recommendedPayable: string;
    variance: string; // recommendedPayable - invoiceTotal (negative = short-pay)
  };
  summary: string;
  policy: MatchPolicy;
}

// ------------------------------------------------------------------------------ human decision
export const HumanDecision = z.object({
  runId: z.uuid(),
  decision: z.enum(["APPROVE_SHORT_PAY", "APPROVE_FULL", "REJECT"]),
  actor: z.email(),
  notes: z.string().trim().max(4000).default(""),
});
export type HumanDecision = z.infer<typeof HumanDecision>;
