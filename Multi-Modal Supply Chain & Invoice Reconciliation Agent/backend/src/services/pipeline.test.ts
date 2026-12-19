import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { classifyByFilename, classifyByKeywords, extractPoNumber } from "./classifier.js";
import { findValue, groundExtraction } from "./grounding.js";
import { heuristicBol, heuristicInvoice } from "./heuristicExtractor.js";
import { normaliseInvoiceNumber, normalisePo, normaliseSku, companyMatches } from "./normalise.js";
import { processDocument, sniffContentType, visionFits, visionSize } from "./pdfProcessor.js";

/** Draws text rows with a top-left origin, the way vendor PDFs are laid out. */
async function pdf(rows: Array<[string, number, number, number?]>): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  for (const [text, x, top, size = 9] of rows) page.drawText(text, { x, y: 792 - top - size, size, font });
  return doc.save();
}

const INVOICE_ROWS: Array<[string, number, number, number?]> = [
  ["Acme Industrial Supply, Inc.", 50, 40, 16],
  ["INVOICE", 430, 40, 18],
  ["Invoice #:", 400, 80],
  ["INV-10001", 475, 80],
  ["PO Number:", 400, 94],
  ["PO-2026-0001", 475, 94],
  ["Vendor ID:", 400, 108],
  ["V-1001", 475, 108],
  ["Currency:", 400, 122],
  ["USD", 475, 122],
  ["Vendor: Acme Industrial Supply, Inc.", 50, 122],
  ["Line", 50, 185],
  ["SKU", 75, 185],
  ["Description", 150, 185],
  ["Qty", 360, 185],
  ["Unit Price", 415, 185],
  ["Amount", 490, 185],
  ["1", 50, 209],
  ["SKU-1104", 75, 209],
  ["Industrial caster 5in swivel", 150, 209],
  ["200", 360, 209],
  ["12.50", 415, 209],
  ["2500.00", 490, 209],
  ["2", 50, 227],
  ["SKU-1101", 75, 227],
  ["Steel shelving bracket", 150, 227],
  ["40", 360, 227],
  ["3.10", 415, 227],
  ["124.00", 490, 227],
  ["Subtotal", 380, 260, 10],
  ["2624.00", 490, 260, 10],
  ["Sales Tax (8.25%)", 380, 276, 10],
  ["216.48", 490, 276, 10],
  ["Freight", 380, 292, 10],
  ["35.00", 490, 292, 10],
  ["Total Due (USD)", 380, 308, 10],
  ["2875.48", 490, 308, 10],
];

describe("normalisers", () => {
  it("treats PO spellings as one PO", () => {
    expect(normalisePo("PO-2026-0001")).toBe(normalisePo("po 2026 0001"));
    expect(normalisePo("PO#20260001")).toBe("20260001");
  });
  it("treats zero-padded invoice numbers as one number", () => {
    expect(normaliseInvoiceNumber("NW-004512")).toBe(normaliseInvoiceNumber("NW-4512"));
    expect(normaliseInvoiceNumber("INV-77120")).toBe(normaliseInvoiceNumber("77120"));
    expect(normaliseInvoiceNumber("NW-4512")).not.toBe(normaliseInvoiceNumber("NW-4513"));
  });
  it("normalises SKUs and company names", () => {
    expect(normaliseSku("sku 1104")).toBe("SKU1104");
    expect(companyMatches("ACME Industrial Supply Inc", ["Acme Industrial Supply, Inc."])).toBe(true);
    expect(companyMatches("Northwind Packaging LLC", ["Acme Industrial Supply, Inc."])).toBe(false);
  });
});

describe("classifier", () => {
  it("classifies by content", () => {
    expect(classifyByKeywords("INVOICE\nInvoice #: 1\nBill To\nTotal Due 10.00\nRemit to").docType).toBe("INVOICE");
    expect(classifyByKeywords("STRAIGHT BILL OF LADING\nShipper\nConsignee\nCarrier").docType).toBe("BOL");
    expect(classifyByKeywords("hello world").docType).toBe("UNKNOWN");
  });
  it("classifies by filename only as a last resort", () => {
    expect(classifyByFilename("BOL_88001.pdf").docType).toBe("BOL");
    expect(classifyByFilename("invoice-123.pdf").docType).toBe("INVOICE");
    expect(classifyByFilename("scan.pdf").docType).toBe("UNKNOWN");
  });
  it("extracts PO numbers in common spellings", () => {
    expect(extractPoNumber("PO Number: PO-2026-0001")).toMatch(/2026-?0001/);
    expect(extractPoNumber("Purchase Order # 4500012345")).toBe("4500012345");
    expect(extractPoNumber("Please reference the PO on all payments")).toBeNull();
  });
});

describe("vision sizing", () => {
  it("keeps images that fit the high-res tier unchanged", () => {
    expect(visionSize(1000, 1000)).toEqual([1000, 1000]);
    expect(visionFits(1000, 1000)).toBe(true);
  });
  it("shrinks oversized images within the edge and token limits", () => {
    const [w, h] = visionSize(5000, 6500);
    expect(Math.max(w, h)).toBeLessThanOrEqual(2576);
    expect(Math.ceil(w / 28) * Math.ceil(h / 28)).toBeLessThanOrEqual(4784);
    expect(Math.abs(w / h - 5000 / 6500)).toBeLessThan(0.01);
  });
});

describe("pdf processing + heuristic extraction", () => {
  it("renders pages at a size the VLM will not resize and keeps word boxes", async () => {
    const bytes = await pdf(INVOICE_ROWS);
    expect(sniffContentType(bytes)).toBe("application/pdf");
    const doc = processDocument(bytes, "application/pdf");
    const page = doc.pages[0]!;
    expect(page.hasTextLayer).toBe(true);
    expect(page.hasRaster).toBe(false);
    expect(visionFits(page.width, page.height)).toBe(true);
    const inv = page.words.find((w) => w.text === "INV-10001")!;
    expect(inv.box[0]).toBeGreaterThan(0.7); // right-hand column
    expect(inv.box[0]! + inv.box[2]!).toBeLessThanOrEqual(1);
  });

  it("reads header fields, totals and the line table from a two-column layout", async () => {
    const doc = processDocument(await pdf(INVOICE_ROWS), "application/pdf");
    const ex = heuristicInvoice(doc.pages);
    expect(ex.invoice_number.value).toBe("INV-10001");
    expect(ex.po_number.value).toBe("PO-2026-0001");
    expect(ex.vendor_id.value).toBe("V-1001");
    expect(ex.vendor_name.value).toBe("Acme Industrial Supply, Inc.");
    expect(ex.currency.value).toBe("USD");
    expect(ex.subtotal.value).toBe(2624);
    expect(ex.tax_amount.value).toBe(216.48);
    expect(ex.freight_charges.value).toBe(35);
    expect(ex.invoice_total.value).toBe(2875.48);
    expect(ex.line_items.map((l) => [l.sku.value, l.billed_qty.value, l.unit_price.value, l.line_amount.value])).toEqual([
      ["SKU-1104", 200, 12.5, 2500],
      ["SKU-1101", 40, 3.1, 124],
    ]);
    expect(ex.overall_confidence).toBeGreaterThanOrEqual(0.85);
  });

  it("does not merge a large title with the smaller rows beside it", async () => {
    const doc = processDocument(
      await pdf([
        ["STRAIGHT BILL OF LADING", 50, 40, 16],
        ["B/L Number:", 380, 40],
        ["BOL-880001", 460, 40],
        ["PO Number:", 380, 54],
        ["PO-2026-0001", 460, 54],
        ["SKU", 50, 170],
        ["Description", 125, 170],
        ["Shipped", 360, 170],
        ["SKU-1104", 50, 194],
        ["Industrial caster", 125, 194],
        ["200", 360, 194],
        ["Received by: M. Lopez - signed electronically by M. Lopez", 50, 600, 8],
      ]),
      "application/pdf",
    );
    const ex = heuristicBol(doc.pages);
    expect(ex.bol_number.value).toBe("BOL-880001");
    expect(ex.po_number.value).toBe("PO-2026-0001");
    expect(ex.line_items).toHaveLength(1);
    expect(ex.line_items[0]!.received_qty.value).toBe(200);
    expect(ex.receiver_signature.present).toBe(true);
  });

  it("grounds every extracted field to a normalised box on the text layer", async () => {
    const doc = processDocument(await pdf(INVOICE_ROWS), "application/pdf");
    const page = doc.pages[0]!;
    const { boxes } = groundExtraction(heuristicInvoice(doc.pages), [{ page: 1, width: page.width, height: page.height, words: page.words }]);
    const total = boxes["invoice_total"]!;
    expect(total.source).toBe("text_layer");
    expect(total.page).toBe(1);
    for (const v of total.box) expect(v).toBeGreaterThanOrEqual(0);
    expect(findValue(2875.48, page.words)).toHaveLength(1);
    expect(boxes["line_items[1].billed_qty"]).toBeDefined();
  });
});
