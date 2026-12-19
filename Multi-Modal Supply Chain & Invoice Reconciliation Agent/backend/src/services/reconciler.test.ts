import { describe, expect, it } from "vitest";
import type { BolData, InvoiceData, PriorInvoice, PurchaseOrder } from "../schemas/reconciliation.js";
import { DEFAULT_POLICY, reconcile } from "./reconciler.js";

const PO: PurchaseOrder = {
  poNumber: "PO-2026-0042",
  vendorId: "V-1001",
  vendorName: "Acme Industrial Supply, Inc.",
  vendorAliases: ["Acme Industrial"],
  currency: "USD",
  freightAllowance: "150.00",
  status: "OPEN",
  lines: [
    { lineNo: 1, sku: "SKU-100", description: "Bracket", orderedQty: "50", unitPrice: "10.00" },
    { lineNo: 2, sku: "SKU-200", description: "Caster", orderedQty: "20", unitPrice: "25.50" },
    { lineNo: 3, sku: "SKU-902", description: "Wheel", orderedQty: "100", unitPrice: "60.00" },
  ],
};

const quality = () => ({ lowConfidence: [] as string[], missing: [] as string[] });

/** A clean invoice billing the full PO: 500 + 510 + 6000 = 7010, tax 8.25% = 578.33, freight 100. */
function invoice(overrides: Partial<InvoiceData> = {}): InvoiceData {
  return {
    documentId: "doc-inv",
    sha256: "a".repeat(64),
    invoiceNumber: "INV-5001",
    poNumber: "PO-2026-0042",
    vendorName: "Acme Industrial Supply Inc",
    vendorId: null,
    currency: "USD",
    subtotal: "7010.00",
    tax: "578.33",
    freight: "100.00",
    total: "7688.33",
    lines: [
      { lineNo: 1, sku: "SKU-100", description: "Bracket", billedQty: "50", unitPrice: "10.00", lineAmount: "500.00", alteredByHand: false, printedQty: null },
      { lineNo: 2, sku: "SKU-200", description: "Caster", billedQty: "20", unitPrice: "25.50", lineAmount: "510.00", alteredByHand: false, printedQty: null },
      { lineNo: 3, sku: "SKU-902", description: "Wheel", billedQty: "100", unitPrice: "60.00", lineAmount: "6000.00", alteredByHand: false, printedQty: null },
    ],
    handwritingNotes: [],
    quality: quality(),
    ...overrides,
  };
}

function bol(overrides: Partial<BolData> = {}): BolData {
  return {
    documentId: "doc-bol",
    bolNumber: "BOL-1",
    poNumber: "PO-2026-0042",
    receiverSignature: true,
    lines: [
      { sku: "SKU-100", description: "Bracket", shippedQty: "50", receivedQty: "50", damagedQty: "0", note: null },
      { sku: "SKU-200", description: "Caster", shippedQty: "20", receivedQty: "20", damagedQty: "0", note: null },
      { sku: "SKU-902", description: "Wheel", shippedQty: "100", receivedQty: "100", damagedQty: "0", note: null },
    ],
    handwritingNotes: [],
    handwritingReviewed: true,
    quality: quality(),
    ...overrides,
  };
}

const run = (inv = invoice(), b: BolData | null = bol(), prior: PriorInvoice[] = [], po: PurchaseOrder | null = PO) =>
  reconcile({ po, invoice: inv, bol: b, priorInvoices: prior, policy: DEFAULT_POLICY });
const codes = (r: ReturnType<typeof run>) => r.discrepancies.filter((d) => d.severity === "BLOCKING").map((d) => d.code);

describe("reconcile: clean path", () => {
  it("auto-approves an invoice that matches PO, BOL and its own arithmetic", () => {
    const r = run();
    expect(r.status).toBe("MATCHED");
    expect(codes(r)).toEqual([]);
    expect(r.totals.recommendedPayable).toBe("7688.33");
    expect(r.totals.variance).toBe("0.00");
  });

  it("matches SKUs and PO numbers regardless of formatting, and vendor by alias", () => {
    const inv = invoice({ poNumber: "po 2026/0042", vendorName: "ACME INDUSTRIAL" });
    inv.lines[0]!.sku = "sku 100";
    expect(run(inv).status).toBe("MATCHED");
  });

  it("accepts a printed vendor id instead of a name", () => {
    expect(run(invoice({ vendorId: "V-1001", vendorName: null })).status).toBe("MATCHED");
  });
});

describe("reconcile: quantity check (invoice vs BOL)", () => {
  it("flags billing for short-shipped units with the exact variance and the handwritten note", () => {
    const b = bol();
    b.lines[2] = { sku: "SKU-902", description: "Wheel", shippedQty: "100", receivedQty: "92", damagedQty: "8", note: "Rec'd 92/100 - 8 damaged" };
    const r = run(invoice(), b);
    expect(r.status).toBe("EXCEPTION");
    const d = r.discrepancies.find((x) => x.code === "QTY_EXCEEDS_RECEIVED")!;
    expect(d.message).toBe(
      'Line 3 SKU-902: Billed for 100 units, BOL handwritten note confirms 92 received ("Rec\'d 92/100 - 8 damaged"). Variance: -$480.00',
    );
    expect(d.varianceAmount).toBe("-480.00");
    // Pay 92 x 60 = 5520 + other lines 1010 = 6530, tax prorated 578.33 * 6530/7010 = 538.73, freight 100.
    expect(r.totals.recommendedPayable).toBe("7168.73");
    expect(r.totals.variance).toBe("-519.60");
  });

  it("flags billed quantity above the ordered quantity even when received", () => {
    // 22 casters received and billed, 20 ordered: 500 + 561 + 6000 = 7061, tax 582.53, freight 100.
    const inv = invoice({ subtotal: "7061.00", tax: "582.53", total: "7743.53" });
    inv.lines[1] = { ...inv.lines[1]!, billedQty: "22", lineAmount: "561.00" };
    const b = bol();
    b.lines[1] = { ...b.lines[1]!, shippedQty: "22", receivedQty: "22" };
    const r = run(inv, b);
    expect(codes(r)).toContain("QTY_EXCEEDS_ORDERED");
    expect(codes(r)).not.toContain("QTY_EXCEEDS_RECEIVED");
    expect(r.discrepancies.find((d) => d.code === "QTY_EXCEEDS_ORDERED")!.varianceAmount).toBe("-51.00");
  });

  it("treats partial billing (billed < received) as informational", () => {
    // Bills 50 of 100 wheels received: 500 + 510 + 3000 = 4010, tax 330.83, freight 100.
    const inv = invoice({ subtotal: "4010.00", tax: "330.83", total: "4440.83" });
    inv.lines[2] = { ...inv.lines[2]!, billedQty: "50", lineAmount: "3000.00" };
    const r = run(inv);
    expect(r.status).toBe("MATCHED");
    expect(r.discrepancies.map((d) => d.code)).toContain("QTY_BELOW_RECEIVED");
  });

  it("blocks invoice lines missing from the BOL", () => {
    const b = bol();
    b.lines.splice(1, 1);
    const r = run(invoice(), b);
    expect(codes(r)).toContain("NOT_ON_BOL");
  });
});

describe("reconcile: price tolerance (invoice vs PO)", () => {
  const priced = (price: string) => {
    const inv = invoice();
    const amount = (Number(price) * 50).toFixed(2);
    inv.lines[0] = { ...inv.lines[0]!, unitPrice: price, lineAmount: amount };
    const subtotal = (Number(amount) + 6510).toFixed(2);
    const tax = (Math.round(Number(subtotal) * 0.0825 * 100) / 100).toFixed(2);
    return { ...inv, subtotal, tax, total: (Number(subtotal) + Number(tax) + 100).toFixed(2) };
  };

  it("approves a price increase within 2%", () => {
    const r = run(priced("10.19")); // +1.9%
    expect(r.status).toBe("MATCHED");
    expect(r.discrepancies.map((d) => d.code)).toContain("PRICE_WITHIN_TOLERANCE");
  });

  it("blocks a price increase at exactly 2.1%, short-paying at the PO price", () => {
    const r = run(priced("10.21"));
    expect(r.status).toBe("EXCEPTION");
    const d = r.discrepancies.find((x) => x.code === "PRICE_OVER_TOLERANCE")!;
    expect(d.varianceAmount).toBe("-10.50");
    expect(d.message).toContain("2.1% above the PO price $10.00");
  });

  it("allows exactly 2.00%", () => {
    expect(run(priced("10.20")).status).toBe("MATCHED");
  });
});

describe("reconcile: duplicate detection", () => {
  const paid = (o: Partial<PriorInvoice>): PriorInvoice => ({
    source: "ledger",
    ref: "1",
    vendorId: "V-1001",
    invoiceNumber: "INV-5001",
    invoiceTotal: "7688.33",
    sha256: null,
    status: "PAID",
    ...o,
  });

  it("catches the same vendor + invoice number + total", () => {
    const r = run(invoice(), bol(), [paid({})]);
    expect(codes(r)).toEqual(["DUPLICATE_INVOICE"]);
    expect(r.totals.recommendedPayable).toBe("0.00");
  });

  it("catches a reformatted invoice number (INV-05001 vs INV5001)", () => {
    expect(codes(run(invoice({ invoiceNumber: "INV-05001" }), bol(), [paid({ invoiceNumber: "INV5001" })]))).toContain("DUPLICATE_INVOICE");
  });

  it("catches an identical file by hash even from another vendor record", () => {
    expect(codes(run(invoice(), bol(), [paid({ vendorId: "V-9999", invoiceNumber: "X", sha256: "a".repeat(64) })]))).toContain("DUPLICATE_INVOICE");
  });

  it("catches a near-identical number for the same amount (one typo)", () => {
    expect(codes(run(invoice({ invoiceNumber: "INV-5007" }), bol(), [paid({})]))).toContain("DUPLICATE_INVOICE");
  });

  it("does not flag a different invoice from the same vendor", () => {
    expect(run(invoice(), bol(), [paid({ invoiceNumber: "INV-4410", invoiceTotal: "900.00" })]).status).toBe("MATCHED");
  });

  it("ignores its own document record", () => {
    expect(run(invoice(), bol(), [paid({ source: "document", ref: "doc-inv", sha256: "a".repeat(64) })]).status).toBe("MATCHED");
  });
});

describe("reconcile: math verification", () => {
  it("recomputes Σ(qty × price) + tax + freight and blocks a wrong total", () => {
    const r = run(invoice({ total: "7788.33" }));
    const d = r.discrepancies.find((x) => x.code === "MATH_TOTAL_MISMATCH")!;
    expect(d.varianceAmount).toBe("-100.00");
    expect(r.status).toBe("EXCEPTION");
  });

  it("blocks a wrong line amount and a wrong subtotal", () => {
    const inv = invoice({ subtotal: "7100.00" });
    inv.lines[1] = { ...inv.lines[1]!, lineAmount: "600.00" };
    const c = codes(run(inv));
    expect(c).toContain("MATH_LINE_MISMATCH");
    expect(c).toContain("MATH_SUBTOTAL_MISMATCH");
  });

  it("tolerates one cent of rounding", () => {
    expect(run(invoice({ total: "7688.34" })).status).toBe("MATCHED");
  });
});

describe("reconcile: fail-closed gates", () => {
  it("never approves without a Bill of Lading", () => {
    expect(codes(run(invoice(), null))).toEqual(["MISSING_BOL"]);
  });

  it("blocks low-confidence or missing extraction fields", () => {
    const r = run(invoice({ quality: { lowConfidence: ["line_items[2].billed_qty"], missing: [] } }));
    expect(codes(r)).toEqual(["LOW_CONFIDENCE_EXTRACTION"]);
    const r2 = run(invoice({ total: null, quality: { lowConfidence: [], missing: ["invoice_total"] } }));
    expect(codes(r2)).toContain("EXTRACTION_INCOMPLETE");
  });

  it("blocks unreadable line quantities instead of guessing", () => {
    const inv = invoice({ quality: { lowConfidence: [], missing: ["line_items[0].billed_qty"] } });
    inv.lines[0] = { ...inv.lines[0]!, billedQty: null };
    expect(run(inv).status).toBe("EXCEPTION");
  });

  it("blocks scanned BOLs nobody has checked for handwriting", () => {
    expect(codes(run(invoice(), bol({ handwritingReviewed: false })))).toContain("HANDWRITING_NOT_REVIEWED");
  });

  it("requires the receiver signature on the BOL", () => {
    expect(codes(run(invoice(), bol({ receiverSignature: false })))).toContain("MISSING_RECEIVER_SIGNATURE");
    expect(codes(run(invoice(), bol({ receiverSignature: null })))).toContain("MISSING_RECEIVER_SIGNATURE");
  });

  it("blocks hand-altered invoices", () => {
    const inv = invoice();
    inv.lines[2] = { ...inv.lines[2]!, alteredByHand: true, printedQty: "110" };
    expect(codes(run(inv))).toContain("INVOICE_ALTERED_BY_HAND");
  });

  it("blocks unknown vendors, unknown POs, closed POs and foreign currency", () => {
    expect(codes(run(invoice({ vendorName: "Totally Different Corp" })))).toContain("VENDOR_MISMATCH");
    expect(codes(run(invoice(), bol(), [], null))).toContain("PO_NOT_FOUND");
    expect(codes(run(invoice(), bol(), [], { ...PO, status: "CLOSED" }))).toContain("PO_NOT_OPEN");
    expect(codes(run(invoice({ currency: "EUR" })))).toContain("CURRENCY_MISMATCH");
  });

  it("blocks items that were never ordered", () => {
    const inv = invoice({ subtotal: "7110.00", tax: "586.58", total: "7796.58" });
    inv.lines.push({ lineNo: 4, sku: "SKU-999", description: "Mystery", billedQty: "1", unitPrice: "100.00", lineAmount: "100.00", alteredByHand: false, printedQty: null });
    const r = run(inv);
    expect(codes(r)).toContain("UNORDERED_ITEM");
    expect(r.totals.recommendedPayable).toBe("7688.33");
  });

  it("blocks freight above the PO allowance", () => {
    const r = run(invoice({ freight: "180.00", total: "7768.33" }));
    const d = r.discrepancies.find((x) => x.code === "FREIGHT_OVER_ALLOWANCE")!;
    expect(d.varianceAmount).toBe("-30.00");
  });
});
