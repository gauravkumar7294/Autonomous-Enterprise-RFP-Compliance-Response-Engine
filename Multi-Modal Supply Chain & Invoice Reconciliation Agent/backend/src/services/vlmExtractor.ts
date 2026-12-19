/**
 * Vision-language extraction with Claude + strict structured output (Zod schema), the TypeScript
 * equivalent of Instructor + Pydantic. Pages are sent as PNGs at a size Claude does not resize, and
 * the model returns pixel boxes for every value, which grounding.ts then snaps to the text layer.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { config } from "../core/config.js";
import { BolExtraction, Classification, InvoiceExtraction } from "../schemas/extraction.js";

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ apiKey: config.ANTHROPIC_API_KEY || undefined }));

export interface PageImage {
  page: number;
  png: Uint8Array;
  width: number;
  height: number;
}

// Server-side refusal fallback. The fallback is pinned to a model on the same high-resolution
// vision tier, so pixel coordinates mean the same thing whichever model answers.
const FALLBACK: { betas: Anthropic.Beta.AnthropicBeta[]; fallbacks: Anthropic.Beta.BetaFallbackParam[] } = {
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: [{ model: "claude-opus-4-8" }],
};

const COMMON_RULES = `
You are a meticulous accounts-payable document reader for a logistics company. You read scanned,
skewed, faxed and photographed documents. Your output feeds a deterministic audit engine: never
compute, infer or "fix" numbers. Report what is on the page.

Reading rules:
- Copy identifiers (invoice numbers, PO numbers, SKUs) exactly as printed, including dashes and leading zeros.
- Numbers: plain decimals, no currency symbols or thousands separators. A value that is not on the
  document is null, never 0 and never a guess.
- confidence is your honest probability (0..1) that the value is read correctly. Use < 0.85 when a
  value is blurred, partly covered, ambiguous between characters (1/7, 5/6, 0/8) or handwritten and hard to read.
- Handwriting matters: look for strikethroughs, overwritten quantities, short-ship notes such as
  "Received 48/50 - 2 damaged", "short 3", "refused 2 cs", receipt confirmations, initials and signatures.
  List every handwritten mark in "handwriting" with its kind and what it means for quantities.
- Coordinates: every "box" is [x, y, width, height] in PIXELS of the page image it is on, origin at the
  top-left corner of that image, tightly around the value. The pixel size of each page is stated before
  the image. "page" is the 1-based page number.
`.trim();

const INVOICE_RULES = `
This is a VENDOR INVOICE.
- billed_qty is the quantity the vendor bills. If a printed quantity is struck through and a new one is
  written by hand, billed_qty is the handwritten value, printed_qty is the printed value, and
  altered_by_hand is true. Do the same for prices and amounts (set altered_by_hand).
- line_amount, subtotal, tax_amount, freight_charges and invoice_total are the amounts PRINTED on the
  invoice, even if they look arithmetically wrong. Do not recompute them.
- freight_charges covers freight/shipping/delivery charges. tax_amount covers sales tax/VAT/GST.
- vendor_id is a vendor/supplier/account number printed on the invoice (null if there is none).
`.trim();

const BOL_RULES = `
This is a BILL OF LADING / DELIVERY RECEIPT / GOODS RECEIPT.
- shipped_qty is the printed quantity shipped.
- received_qty is what the warehouse actually received: apply handwritten receiving notes and corrections.
  Example: printed 50, note "Received 48/50 - 2 damaged" -> received_qty 48, damaged_qty 2.
  If a note says damaged units were accepted, they still count as received; if refused/rejected, they do not.
  If nothing indicates otherwise, received_qty equals shipped_qty.
- receiver_signature: the consignee/receiver signature or "received by" signature (not the driver's).
  present=false if that signature line is blank.
`.trim();

function pageContent(pages: PageImage[]): Anthropic.Beta.BetaContentBlockParam[] {
  return pages.flatMap((p) => [
    { type: "text" as const, text: `Page ${p.page} (${p.width} x ${p.height} px):` },
    {
      type: "image" as const,
      source: { type: "base64" as const, media_type: "image/png" as const, data: Buffer.from(p.png).toString("base64") },
    },
  ]);
}

async function parse<S extends z.ZodType>(
  schema: S,
  model: string,
  system: string,
  content: Anthropic.Beta.BetaContentBlockParam[],
  effort: "low" | "medium" | "high" | "xhigh" | "max",
): Promise<{ data: z.infer<S>; model: string }> {
  const response = await anthropic().beta.messages.parse({
    model,
    max_tokens: 16000,
    system,
    messages: [{ role: "user", content }],
    output_config: { effort, format: betaZodOutputFormat(schema) },
    ...(model.startsWith("claude-opus-5") ? FALLBACK : {}),
  });
  if (response.stop_reason === "refusal") {
    throw new Error(`Model declined to read the document (${response.stop_details?.category ?? "unknown"})`);
  }
  if (response.stop_reason === "max_tokens") throw new Error("Extraction was cut off (max_tokens)");
  if (!response.parsed_output) throw new Error("Model output did not match the extraction schema");
  return { data: response.parsed_output as z.infer<S>, model: response.model };
}

export async function extractInvoice(pages: PageImage[]) {
  return parse(
    InvoiceExtraction,
    config.VLM_MODEL,
    `${COMMON_RULES}\n\n${INVOICE_RULES}`,
    [...pageContent(pages), { type: "text", text: "Extract the invoice." }],
    config.VLM_EFFORT,
  );
}

export async function extractBol(pages: PageImage[]) {
  return parse(
    BolExtraction,
    config.VLM_MODEL,
    `${COMMON_RULES}\n\n${BOL_RULES}`,
    [...pageContent(pages), { type: "text", text: "Extract the Bill of Lading / delivery receipt." }],
    config.VLM_EFFORT,
  );
}

/** Cheap first-page triage for documents without a usable text layer. */
export async function classifyWithVlm(firstPage: PageImage) {
  return parse(
    Classification,
    config.CLASSIFIER_MODEL,
    "Classify a logistics/finance document. PO = a purchase order issued by the buyer. BOL = bill of lading, " +
      "delivery receipt, packing slip signed on delivery or goods receipt. INVOICE = a vendor invoice/bill requesting payment. " +
      "UNKNOWN = anything else. Also return the purchase-order number it references, exactly as printed (null if none).",
    [...pageContent([firstPage]), { type: "text", text: "Classify this document." }],
    "low",
  );
}
