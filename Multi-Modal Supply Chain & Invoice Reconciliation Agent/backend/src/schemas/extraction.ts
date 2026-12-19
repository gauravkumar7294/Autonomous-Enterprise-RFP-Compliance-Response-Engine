import { z } from "zod";

/**
 * Extraction schemas. The same shapes are used for:
 *  - Claude structured output (boxes in PIXELS of the page image that was sent), and
 *  - stored extractions (boxes converted to NORMALISED page coordinates 0..1 after grounding).
 * Keep these JSON-Schema friendly for structured outputs: no tuples, no min/max constraints.
 * Range checks happen in code (see normaliseExtraction / validateBox).
 */

export const DocType = z.enum(["PO", "BOL", "INVOICE", "UNKNOWN"]);
export type DocType = z.infer<typeof DocType>;

const Box = z
  .array(z.number())
  .nullable()
  .describe("[x, y, width, height] in pixels of the page image, origin at the top-left. null if not visible.");

export const TextField = z.object({
  value: z.string().nullable().describe("Exactly as printed (or as corrected by hand, see instructions). null if absent."),
  page: z.number().int().nullable().describe("1-based page number where the value appears"),
  box: Box,
  confidence: z.number().describe("0..1: how sure you are the value is read correctly"),
});
export type TextField = z.infer<typeof TextField>;

export const NumField = z.object({
  value: z.number().nullable().describe("Numeric value without currency symbols or thousands separators. null if absent."),
  page: z.number().int().nullable(),
  box: Box,
  confidence: z.number(),
});
export type NumField = z.infer<typeof NumField>;

export const HandwritingKind = z.enum([
  "QUANTITY_CORRECTION",
  "SHORT_SHIP_NOTE",
  "DAMAGE_NOTE",
  "STRIKETHROUGH",
  "RECEIPT_CONFIRMATION",
  "SIGNATURE",
  "INITIALS",
  "OTHER",
]);

export const Handwriting = z.object({
  page: z.number().int(),
  box: Box,
  text: z.string().describe("Transcription of the handwriting"),
  kind: HandwritingKind,
  applies_to_sku: z.string().nullable().describe("SKU of the line the note refers to, if any"),
  interpretation: z.string().describe('What the note means for quantities, e.g. "received 48 of 50, 2 damaged"'),
});
export type Handwriting = z.infer<typeof Handwriting>;

export const Signature = z.object({
  present: z.boolean(),
  page: z.number().int().nullable(),
  box: Box,
  confidence: z.number(),
});

// ------------------------------------------------------------------------------------ Invoice
export const InvoiceLine = z.object({
  line_no: z.number().int().nullable(),
  sku: TextField,
  description: z.string(),
  billed_qty: NumField.describe("Quantity billed. If the printed quantity is struck through and corrected by hand, the corrected value."),
  printed_qty: z.number().nullable().describe("The originally printed quantity when it was altered by hand, else null"),
  unit_price: NumField,
  line_amount: NumField,
  altered_by_hand: z.boolean().describe("true if any value on this line was struck through or overwritten by hand"),
});
export type InvoiceLine = z.infer<typeof InvoiceLine>;

export const InvoiceExtraction = z.object({
  invoice_number: TextField,
  po_number: TextField,
  vendor_name: TextField,
  vendor_id: TextField.describe("Vendor/supplier account number printed on the invoice, if any"),
  invoice_date: TextField.describe("ISO date YYYY-MM-DD"),
  currency: TextField.describe("ISO 4217 code, e.g. USD"),
  line_items: z.array(InvoiceLine),
  subtotal: NumField,
  tax_amount: NumField,
  freight_charges: NumField,
  invoice_total: NumField,
  handwriting: z.array(Handwriting),
  legibility_issues: z.array(z.string()).describe("Anything you could not read with confidence"),
  overall_confidence: z.number(),
});
export type InvoiceExtraction = z.infer<typeof InvoiceExtraction>;

// ------------------------------------------------------------------------------- Bill of Lading
export const BolLine = z.object({
  sku: TextField,
  description: z.string(),
  shipped_qty: NumField.describe("Quantity printed as shipped"),
  received_qty: NumField.describe(
    "Quantity actually received after applying handwritten receiving notes and corrections. Equals shipped_qty only if nothing indicates otherwise.",
  ),
  damaged_qty: NumField.describe("Units noted as damaged/refused, 0 if none noted"),
  receiving_note: z.string().nullable().describe("Handwritten note for this line, transcribed"),
});
export type BolLine = z.infer<typeof BolLine>;

export const BolExtraction = z.object({
  bol_number: TextField,
  po_number: TextField,
  shipper_name: TextField,
  carrier: TextField,
  ship_date: TextField,
  delivery_date: TextField,
  line_items: z.array(BolLine),
  receiver_signature: Signature,
  driver_signature: Signature,
  handwriting: z.array(Handwriting),
  legibility_issues: z.array(z.string()),
  overall_confidence: z.number(),
});
export type BolExtraction = z.infer<typeof BolExtraction>;

export const Classification = z.object({
  doc_type: DocType,
  po_number: z.string().nullable(),
  confidence: z.number(),
});
export type Classification = z.infer<typeof Classification>;

// ------------------------------------------------------------------------ stored / grounded form
export type BoxSource = "text_layer" | "ocr" | "vlm";

/** A grounded location on a page: box is [x, y, w, h] normalised to 0..1 of the page. */
export interface GroundedBox {
  page: number;
  box: [number, number, number, number];
  source: BoxSource;
}

export type StoredExtraction =
  | { doc_type: "INVOICE"; data: InvoiceExtraction }
  | { doc_type: "BOL"; data: BolExtraction };

export interface PageInfo {
  page: number;
  imageKey: string;
  width: number; // pixels of the stored PNG
  height: number;
  hasTextLayer: boolean;
  hasRaster: boolean;
}
