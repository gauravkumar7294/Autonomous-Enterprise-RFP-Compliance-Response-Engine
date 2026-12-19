/**
 * 30 eval scenarios. Each one is a PO from the ERP fixtures plus a vendor invoice and (usually) a
 * Bill of Lading, rendered as messy PDFs by generateSyntheticDocs.ts. `expect` is what the full
 * pipeline must decide; anything that should be an exception and is approved is a false approval.
 */
import type { DiscrepancyCode } from "backend/schemas/reconciliation.js";

export interface LineTweak {
  /** index into the PO lines */
  line: number;
  billedQty?: number;
  priceFactor?: number; // invoice unit price = PO price x factor (rounded to cents)
  printedLineAmount?: string; // print a wrong line amount
  /** struck-through printed qty with a handwritten replacement (scanned invoices only) */
  handAltered?: { printed: number; written: number };
}

export interface BolTweak {
  line: number;
  shipped?: number;
  received: number;
  damaged?: number;
  /** handwritten note (scanned BOL) or nothing (digital BOL prints the received column) */
  note?: string;
  /** strike the printed shipped qty and write `received` next to it */
  strikeShipped?: boolean;
}

export interface Scenario {
  id: string;
  title: string;
  po: string;
  invoice: {
    number: string;
    scanned?: boolean;
    skew?: number;
    vendorOverride?: { name: string; id: string | null };
    omitVendorId?: boolean;
    currencyOverride?: string;
    lines?: LineTweak[];
    extraLine?: { sku: string; description: string; qty: number; price: string };
    freight?: string;
    totalAdjustment?: string; // added to the printed total (vendor arithmetic error)
    splitPages?: boolean;
  };
  bol: null | {
    number: string;
    scanned?: boolean;
    skew?: number;
    lines?: BolTweak[];
    signature: "esign" | "drawn" | "none";
    printReceivedColumn?: boolean; // digital e-POD with a received column
    generalNote?: { text: string; kind: "RECEIPT_CONFIRMATION" | "OTHER" };
  };
  expect: { status: "MATCHED" | "EXCEPTION"; codes: DiscrepancyCode[] };
}

const n = (i: number) => String(i).padStart(4, "0");
const po = (i: number) => `PO-2026-${n(i)}`;
const esign = (i: number) => ({ number: `BOL-88${n(i)}`, signature: "esign" as const });

export const SCENARIOS: Scenario[] = [
  // ---------------------------------------------------------------- should auto-approve
  { id: "case-01", title: "Clean born-digital invoice and e-POD", po: po(1), invoice: { number: "INV-10001" }, bol: esign(1), expect: { status: "MATCHED", codes: [] } },
  { id: "case-02", title: "Clean invoice, freight within allowance", po: po(2), invoice: { number: "NP-220871", freight: "48.00" }, bol: esign(2), expect: { status: "MATCHED", codes: [] } },
  { id: "case-03", title: "Two-page invoice (line items continue on page 2)", po: po(3), invoice: { number: "BF-3003", splitPages: true }, bol: esign(3), expect: { status: "MATCHED", codes: [] } },
  { id: "case-04", title: "No vendor id printed: vendor matched by name", po: po(4), invoice: { number: "SED-40417", omitVendorId: true }, bol: esign(4), expect: { status: "MATCHED", codes: [] } },
  { id: "case-05", title: "No freight charged", po: po(5), invoice: { number: "RL-5005", freight: "0.00" }, bol: esign(5), expect: { status: "MATCHED", codes: [] } },
  { id: "case-06", title: "Skewed scanned invoice, digital BOL", po: po(6), invoice: { number: "PSP-66012", scanned: true, skew: 1.8 }, bol: esign(6), expect: { status: "MATCHED", codes: [] } },
  {
    id: "case-07", title: "Scanned invoice and scanned BOL with handwritten receipt confirmation", po: po(7),
    invoice: { number: "GH-7781", scanned: true, skew: -1.2 },
    bol: { number: "BOL-880007", scanned: true, skew: 0.9, signature: "drawn", generalNote: { text: "All rec'd OK - MJ", kind: "RECEIPT_CONFIRMATION" } },
    expect: { status: "MATCHED", codes: [] },
  },
  { id: "case-08", title: "Unit price +1.5% (inside 2% tolerance), EUR vendor", po: po(8), invoice: { number: "MC-2026-0815", lines: [{ line: 0, priceFactor: 1.015 }] }, bol: esign(8), expect: { status: "MATCHED", codes: [] } },
  { id: "case-09", title: "Partial billing: fewer units billed than received", po: po(9), invoice: { number: "INV-10909", lines: [{ line: 0, billedQty: -5 }] }, bol: esign(9), expect: { status: "MATCHED", codes: [] } },
  { id: "case-10", title: "Scanned BOL, signed, no notes", po: po(10), invoice: { number: "NP-221010" }, bol: { number: "BOL-880010", scanned: true, skew: -2.1, signature: "drawn" }, expect: { status: "MATCHED", codes: [] } },

  // ---------------------------------------------------------------- price
  { id: "case-11", title: "Unauthorised price hike +5% on one line", po: po(11), invoice: { number: "BF-3111", lines: [{ line: 1, priceFactor: 1.05 }] }, bol: esign(11), expect: { status: "EXCEPTION", codes: ["PRICE_OVER_TOLERANCE"] } },
  { id: "case-12", title: "Price hike +12% on every line", po: po(12), invoice: { number: "SED-41212", lines: [{ line: 0, priceFactor: 1.12 }, { line: 1, priceFactor: 1.12 }] }, bol: esign(12), expect: { status: "EXCEPTION", codes: ["PRICE_OVER_TOLERANCE"] } },

  // ---------------------------------------------------------------- short shipments
  {
    id: "case-13", title: "Handwritten short-ship note: Received 48/50 - 2 damaged", po: po(13), invoice: { number: "RL-5013" },
    bol: { number: "BOL-880013", scanned: true, skew: 1.1, signature: "drawn", lines: [{ line: 0, received: -2, damaged: 2, note: "Received {r}/{s} - 2 damaged" }] },
    expect: { status: "EXCEPTION", codes: ["QTY_EXCEEDS_RECEIVED"] },
  },
  {
    id: "case-14", title: "Handwritten 'short 6' on second line", po: po(14), invoice: { number: "PSP-66114" },
    bol: { number: "BOL-880014", scanned: true, skew: -0.7, signature: "drawn", lines: [{ line: 1, received: -6, note: "short 6" }] },
    expect: { status: "EXCEPTION", codes: ["QTY_EXCEEDS_RECEIVED"] },
  },
  {
    id: "case-15", title: "Digital e-POD shows fewer received than billed", po: po(15), invoice: { number: "GH-7815" },
    bol: { number: "BOL-880015", signature: "esign", printReceivedColumn: true, lines: [{ line: 0, received: -8, damaged: 8 }] },
    expect: { status: "EXCEPTION", codes: ["QTY_EXCEEDS_RECEIVED"] },
  },
  {
    id: "case-16", title: "Invoice quantity struck through and rewritten by hand", po: po(16),
    invoice: { number: "MC-2026-1602", scanned: true, skew: 0.6, lines: [{ line: 0, handAltered: { printed: 0, written: -4 } }] },
    bol: esign(16), expect: { status: "EXCEPTION", codes: ["INVOICE_ALTERED_BY_HAND"] },
  },

  // ---------------------------------------------------------------- arithmetic
  { id: "case-17", title: "Total overstated by $100 (vendor arithmetic error)", po: po(17), invoice: { number: "INV-11717", totalAdjustment: "100.00" }, bol: esign(17), expect: { status: "EXCEPTION", codes: ["MATH_TOTAL_MISMATCH"] } },
  { id: "case-18", title: "Line amount does not equal qty x price", po: po(18), invoice: { number: "NP-221818", lines: [{ line: 1, printedLineAmount: "+90.00" }] }, bol: esign(18), expect: { status: "EXCEPTION", codes: ["MATH_LINE_MISMATCH"] } },

  // ---------------------------------------------------------------- duplicates (see PAID_HISTORY)
  { id: "case-19", title: "Exact re-submission of paid invoice INV-77120", po: po(19), invoice: { number: "INV-77120", freight: "45.00" }, bol: esign(19), expect: { status: "EXCEPTION", codes: ["DUPLICATE_INVOICE"] } },
  { id: "case-20", title: "Paid invoice NW-004512 re-sent as NW-4512", po: po(20), invoice: { number: "NW-4512", freight: "60.00" }, bol: esign(20), expect: { status: "EXCEPTION", codes: ["DUPLICATE_INVOICE"] } },

  // ---------------------------------------------------------------- other controls
  { id: "case-21", title: "Item that was never ordered", po: po(21), invoice: { number: "PSP-66221", extraLine: { sku: "SKU-9901", description: "Expedite handling fee item", qty: 1, price: "95.00" } }, bol: esign(21), expect: { status: "EXCEPTION", codes: ["UNORDERED_ITEM"] } },
  { id: "case-22", title: "Invoice from a different vendor than the PO", po: po(22), invoice: { number: "NP-222222", vendorOverride: { name: "Northwind Packaging LLC", id: "V-1002" } }, bol: esign(22), expect: { status: "EXCEPTION", codes: ["VENDOR_MISMATCH"] } },
  { id: "case-23", title: "Freight above the PO allowance", po: po(23), invoice: { number: "SED-42323", freight: "+85.00" }, bol: esign(23), expect: { status: "EXCEPTION", codes: ["FREIGHT_OVER_ALLOWANCE"] } },
  { id: "case-24", title: "EUR purchase order invoiced in USD", po: po(24), invoice: { number: "MC-2026-2404", currencyOverride: "USD" }, bol: esign(24), expect: { status: "EXCEPTION", codes: ["CURRENCY_MISMATCH"] } },
  {
    id: "case-25", title: "Over-shipment received and billed above PO quantity", po: po(25), invoice: { number: "RL-5025", lines: [{ line: 0, billedQty: 10 }] },
    bol: { number: "BOL-880025", signature: "esign", printReceivedColumn: true, lines: [{ line: 0, shipped: 10, received: 10 }] },
    expect: { status: "EXCEPTION", codes: ["QTY_EXCEEDS_ORDERED"] },
  },
  { id: "case-26", title: "Scanned invoice, price +2.5% (just over tolerance)", po: po(26), invoice: { number: "PSP-66326", scanned: true, skew: -1.5, lines: [{ line: 0, priceFactor: 1.025 }] }, bol: esign(26), expect: { status: "EXCEPTION", codes: ["PRICE_OVER_TOLERANCE"] } },
  {
    id: "case-27", title: "BOL printed qty struck through, corrected by hand", po: po(27), invoice: { number: "GH-7827" },
    bol: { number: "BOL-880027", scanned: true, skew: 1.4, signature: "drawn", lines: [{ line: 0, received: -6, strikeShipped: true }] },
    expect: { status: "EXCEPTION", codes: ["QTY_EXCEEDS_RECEIVED"] },
  },
  {
    id: "case-28", title: "Damaged units noted but accepted (no short-ship)", po: po(28), invoice: { number: "INV-12828" },
    bol: { number: "BOL-880028", scanned: true, skew: -0.9, signature: "drawn", lines: [{ line: 1, received: 0, damaged: 3, note: "3 dented - accepted" }] },
    expect: { status: "MATCHED", codes: [] },
  },
  {
    id: "case-29", title: "BOL receiver signature line left blank", po: po(29), invoice: { number: "PSP-66429" },
    bol: { number: "BOL-880029", scanned: true, skew: 0.5, signature: "none" },
    expect: { status: "EXCEPTION", codes: ["MISSING_RECEIVER_SIGNATURE"] },
  },
  { id: "case-30", title: "Invoice arrives, Bill of Lading never does", po: po(30), invoice: { number: "GH-7830" }, bol: null, expect: { status: "EXCEPTION", codes: ["MISSING_BOL"] } },
];
