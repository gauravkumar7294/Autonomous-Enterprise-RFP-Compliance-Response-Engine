/**
 * Generates the eval corpus: evals/synthetic_docs/<case>/{invoice.pdf,bol.pdf} and
 * evals/ground_truth.json. Born-digital documents are drawn with pdf-lib; "scanned" ones are drawn,
 * then rasterised with MuPDF at a skew, converted to noisy grayscale JPEG and wrapped back into an
 * image-only PDF (no text layer), like a fax or a phone photo. Handwriting (notes, strikethroughs,
 * signatures) is drawn before rasterising, so it only exists as pixels.
 *
 *   npm run sample:docs        (deterministic: same output every run)
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as mupdf from "mupdf";
import { degrees, PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "pdf-lib";
import { PAID_HISTORY, poByNumber, type PoFixture, VENDORS } from "backend/fixtures/erpFixtures.js";
import { cents, D, sum, toMoneyString } from "backend/services/money.js";
import { type Scenario, SCENARIOS } from "./scenarios.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = path.join(ROOT, "synthetic_docs");

// ------------------------------------------------------------------------- ground-truth shapes
export interface InvoiceTruth {
  invoice_number: string;
  po_number: string;
  vendor_name: string;
  vendor_id: string | null;
  invoice_date: string;
  currency: string;
  subtotal: string;
  tax_amount: string;
  freight_charges: string;
  invoice_total: string;
  line_items: Array<{ sku: string; description: string; billed_qty: string; printed_qty: string | null; unit_price: string; line_amount: string; altered_by_hand: boolean }>;
}
export interface BolTruth {
  bol_number: string;
  po_number: string;
  shipper_name: string;
  carrier: string;
  line_items: Array<{ sku: string; description: string; shipped_qty: string; received_qty: string; damaged_qty: string }>;
  receiver_signature: boolean;
}
export interface CaseTruth {
  id: string;
  title: string;
  po_number: string;
  files: { invoice: string; bol: string | null };
  scanned: { invoice: boolean; bol: boolean };
  invoice: InvoiceTruth;
  bol: BolTruth | null;
  expected: Scenario["expect"];
}

// ------------------------------------------------------------------------- drawing helpers
const PAGE: [number, number] = [612, 792];
const INK = rgb(0.08, 0.08, 0.1);
const PEN = rgb(0.1, 0.18, 0.62);

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  hand: PDFFont;
}

/** Text with a top-left coordinate system. */
const text = (page: PDFPage, s: string, x: number, top: number, font: PDFFont, size = 9, color = INK) =>
  page.drawText(s, { x, y: PAGE[1] - top - size, size, font, color });

function hand(page: PDFPage, fonts: Fonts, s: string, x: number, top: number, size = 15, rotate = -4) {
  page.drawText(s, { x, y: PAGE[1] - top - size, size, font: fonts.hand, color: PEN, rotate: degrees(rotate) });
}

function strike(page: PDFPage, x: number, top: number, width: number) {
  page.drawLine({ start: { x: x - 2, y: PAGE[1] - top - 4 }, end: { x: x + width + 2, y: PAGE[1] - top - 7 }, thickness: 1.6, color: PEN });
}

function signature(page: PDFPage, x: number, top: number) {
  page.drawSvgPath("M0,0 C8,-18 14,10 22,-4 S34,-16 40,2 C44,10 50,-12 58,-2 S70,6 78,-6 L92,-2", {
    x,
    y: PAGE[1] - top,
    borderColor: PEN,
    borderWidth: 1.3,
  });
}

async function newDoc() {
  const doc = await PDFDocument.create();
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    hand: await doc.embedFont(StandardFonts.TimesRomanBoldItalic),
  };
  return { doc, fonts };
}

const money = (v: string) => D(v).toFixed(2);
const qtyStr = (v: number) => String(v);

/** Deterministic PRNG for noise. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rasterise every page at a skew, add scanner noise, and rebuild an image-only PDF. */
async function scanify(pdf: Uint8Array, skewDeg: number, seed: number): Promise<Uint8Array> {
  const src = mupdf.Document.openDocument(pdf, "application/pdf");
  const out = await PDFDocument.create();
  const rand = rng(seed);
  for (let i = 0; i < src.countPages(); i++) {
    const page = src.loadPage(i);
    const dpi = 150;
    const matrix = mupdf.Matrix.concat(mupdf.Matrix.scale(dpi / 72, dpi / 72), mupdf.Matrix.rotate(skewDeg));
    const rgbPix = page.toPixmap(matrix, mupdf.ColorSpace.DeviceRGB, false, true);
    const gray = rgbPix.convertToColorSpace(mupdf.ColorSpace.DeviceGray);
    rgbPix.destroy();
    const px = gray.getPixels();
    const w = gray.getWidth();
    for (let p = 0; p < px.length; p++) {
      // Paper tone, slight blur-free contrast loss, speckles, a faint vertical streak.
      let v = px[p]! * 0.9 + 18;
      if (rand() < 0.004) v -= 120 * rand();
      if (p % w === Math.floor(w * 0.73)) v -= 25;
      px[p] = v + (rand() - 0.5) * 22;
    }
    const jpeg = gray.asJPEG(55);
    gray.destroy();
    page.destroy();
    const img = await out.embedJpg(jpeg);
    const p = out.addPage(PAGE);
    const scale = Math.min(PAGE[0] / img.width, PAGE[1] / img.height);
    p.drawImage(img, { x: (PAGE[0] - img.width * scale) / 2, y: (PAGE[1] - img.height * scale) / 2, width: img.width * scale, height: img.height * scale });
  }
  src.destroy();
  return out.save();
}

// ------------------------------------------------------------------------- invoice
function invoiceTruth(s: Scenario, po: PoFixture, index: number): InvoiceTruth {
  const vendor = VENDORS.find((v) => v.vendorId === po.vendorId)!;
  const name = s.invoice.vendorOverride?.name ?? vendor.name;
  const vendorId = s.invoice.omitVendorId ? null : (s.invoice.vendorOverride ? s.invoice.vendorOverride.id : vendor.vendorId);
  const lines = po.lines.map((l, i) => {
    const t = s.invoice.lines?.find((x) => x.line === i);
    const ordered = Number(l.orderedQty);
    const price = t?.priceFactor ? cents(D(l.unitPrice).times(t.priceFactor)) : D(l.unitPrice);
    const printed = ordered + (t?.billedQty ?? 0) + (t?.handAltered?.printed ?? 0);
    const billed = t?.handAltered ? ordered + t.handAltered.written : printed;
    let amount = cents(price.times(printed));
    if (t?.printedLineAmount) amount = amount.plus(t.printedLineAmount);
    return {
      sku: l.sku,
      description: l.description,
      billed_qty: qtyStr(billed),
      printed_qty: t?.handAltered ? qtyStr(printed) : null,
      unit_price: money(price.toString()),
      line_amount: toMoneyString(amount),
      altered_by_hand: Boolean(t?.handAltered),
    };
  });
  if (s.invoice.extraLine) {
    const e = s.invoice.extraLine;
    lines.push({ sku: e.sku, description: e.description, billed_qty: qtyStr(e.qty), printed_qty: null, unit_price: money(e.price), line_amount: toMoneyString(D(e.price).times(e.qty)), altered_by_hand: false });
  }
  const subtotal = cents(sum(lines.map((l) => D(l.line_amount))));
  const tax = cents(subtotal.times(po.taxRate));
  const freightSpec = s.invoice.freight ?? "35.00";
  const freight = freightSpec.startsWith("+") ? D(po.freightAllowance).plus(freightSpec.slice(1)) : D(freightSpec);
  const total = subtotal.plus(tax).plus(freight).plus(s.invoice.totalAdjustment ?? "0");
  return {
    invoice_number: s.invoice.number,
    po_number: po.poNumber,
    vendor_name: name,
    vendor_id: vendorId,
    invoice_date: `2026-03-${String((index % 27) + 1).padStart(2, "0")}`,
    currency: s.invoice.currencyOverride ?? po.currency,
    subtotal: toMoneyString(subtotal),
    tax_amount: toMoneyString(tax),
    freight_charges: toMoneyString(freight),
    invoice_total: toMoneyString(total),
    line_items: lines,
  };
}

async function drawInvoice(s: Scenario, po: PoFixture, t: InvoiceTruth): Promise<Uint8Array> {
  const { doc, fonts } = await newDoc();
  const vendor = VENDORS.find((v) => v.vendorId === po.vendorId)!;
  const cur = t.currency;
  let page = doc.addPage(PAGE);

  const header = (p: PDFPage, continued: boolean) => {
    text(p, t.vendor_name, 50, 40, fonts.bold, 15);
    text(p, s.invoice.vendorOverride ? "1200 Harbor Way, Tacoma, WA 98421" : vendor.remitTo, 50, 60, fonts.regular, 9);
    text(p, continued ? "INVOICE (continued)" : "INVOICE", 430, 40, fonts.bold, 18);
  };
  header(page, false);
  const meta: Array<[string, string]> = [
    ["Invoice #:", t.invoice_number],
    ["Invoice Date:", t.invoice_date],
    ["PO Number:", t.po_number],
    ...(t.vendor_id ? ([["Vendor ID:", t.vendor_id]] as Array<[string, string]>) : []),
    ["Currency:", cur],
    ["Terms:", "Net 30"],
  ];
  meta.forEach(([k, v], i) => {
    text(page, k, 400, 80 + i * 14, fonts.bold, 9);
    text(page, v, 475, 80 + i * 14, fonts.regular, 9);
  });
  text(page, "Bill To:", 50, 95, fonts.bold, 9);
  text(page, "Accounts Payable - Contoso Distribution", 50, 109, fonts.regular, 9);
  text(page, po.shipTo, 50, 123, fonts.regular, 9);
  text(page, `Vendor: ${t.vendor_name}`, 50, 150, fonts.regular, 9);

  const cols = { line: 50, sku: 75, desc: 150, qty: 360, price: 415, amount: 490 };
  const tableHeader = (p: PDFPage, top: number) => {
    p.drawLine({ start: { x: 48, y: PAGE[1] - top + 4 }, end: { x: 562, y: PAGE[1] - top + 4 }, thickness: 0.6, color: INK });
    text(p, "Line", cols.line, top, fonts.bold, 9);
    text(p, "SKU", cols.sku, top, fonts.bold, 9);
    text(p, "Description", cols.desc, top, fonts.bold, 9);
    text(p, "Qty", cols.qty, top, fonts.bold, 9);
    text(p, "Unit Price", cols.price, top, fonts.bold, 9);
    text(p, "Amount", cols.amount, top, fonts.bold, 9);
    p.drawLine({ start: { x: 48, y: PAGE[1] - top - 14 }, end: { x: 562, y: PAGE[1] - top - 14 }, thickness: 0.6, color: INK });
  };
  let top = 185;
  tableHeader(page, top);
  top += 24;
  for (const [i, l] of t.line_items.entries()) {
    if (s.invoice.splitPages && i === 2) {
      text(page, "Continued on next page", 50, 700, fonts.regular, 8);
      text(page, "Page 1 of 2", 520, 740, fonts.regular, 8);
      page = doc.addPage(PAGE);
      header(page, true);
      text(page, `Invoice #: ${t.invoice_number}`, 400, 80, fonts.regular, 9);
      top = 120;
      tableHeader(page, top);
      top += 24;
    }
    const printedQty = l.printed_qty ?? l.billed_qty;
    text(page, String(i + 1), cols.line, top, fonts.regular, 9);
    text(page, l.sku, cols.sku, top, fonts.regular, 9);
    text(page, l.description, cols.desc, top, fonts.regular, 9);
    text(page, printedQty, cols.qty, top, fonts.regular, 9);
    text(page, money(l.unit_price), cols.price, top, fonts.regular, 9);
    text(page, l.line_amount, cols.amount, top, fonts.regular, 9);
    if (l.altered_by_hand) {
      strike(page, cols.qty, top, fonts.regular.widthOfTextAtSize(printedQty, 9));
      hand(page, fonts, l.billed_qty, cols.qty + 22, top - 10, 16, -6);
    }
    top += 18;
  }
  top += 12;
  const totals: Array<[string, string]> = [
    ["Subtotal", t.subtotal],
    [Number(po.taxRate) > 0 ? `Sales Tax (${(Number(po.taxRate) * 100).toFixed(2)}%)` : "Tax", t.tax_amount],
    ["Freight", t.freight_charges],
    [`Total Due (${cur})`, t.invoice_total],
  ];
  for (const [k, v] of totals) {
    text(page, k, 380, top, k.startsWith("Total") ? fonts.bold : fonts.regular, 10);
    text(page, v, cols.amount, top, k.startsWith("Total") ? fonts.bold : fonts.regular, 10);
    top += 16;
  }
  text(page, `Please remit to ${t.vendor_name}. Payment terms: Net 30. Reference the PO number on all payments.`, 50, 720, fonts.regular, 8);
  if (s.invoice.splitPages) text(page, "Page 2 of 2", 520, 740, fonts.regular, 8);
  return doc.save();
}

// ------------------------------------------------------------------------- bill of lading
const CARRIERS = ["Crossroads Freight Lines", "BlueRiver LTL", "Keystone Carriers", "Atlas Regional Express"];

function bolTruth(s: Scenario, po: PoFixture, index: number): BolTruth | null {
  if (!s.bol) return null;
  const vendor = VENDORS.find((v) => v.vendorId === po.vendorId)!;
  return {
    bol_number: s.bol.number,
    po_number: po.poNumber,
    shipper_name: vendor.name,
    carrier: CARRIERS[index % CARRIERS.length]!,
    line_items: po.lines.map((l, i) => {
      const t = s.bol!.lines?.find((x) => x.line === i);
      const shipped = Number(l.orderedQty) + (t?.shipped ?? 0);
      const received = shipped + (t ? t.received - (t.shipped ?? 0) : 0);
      return { sku: l.sku, description: l.description, shipped_qty: qtyStr(shipped), received_qty: qtyStr(received), damaged_qty: qtyStr(t?.damaged ?? 0) };
    }),
    receiver_signature: s.bol.signature !== "none",
  };
}

async function drawBol(s: Scenario, t: BolTruth, index: number): Promise<Uint8Array> {
  const bol = s.bol!;
  const { doc, fonts } = await newDoc();
  const page = doc.addPage(PAGE);
  text(page, "STRAIGHT BILL OF LADING", 50, 40, fonts.bold, 16);
  text(page, bol.signature === "esign" ? "Electronic Proof of Delivery" : "Short Form - Not Negotiable", 50, 60, fonts.regular, 9);
  const meta: Array<[string, string]> = [
    ["B/L Number:", t.bol_number],
    ["PO Number:", t.po_number],
    ["Ship Date:", `2026-02-${String((index % 25) + 2).padStart(2, "0")}`],
    ["Delivery Date:", `2026-03-${String((index % 25) + 1).padStart(2, "0")}`],
  ];
  meta.forEach(([k, v], i) => {
    text(page, k, 380, 40 + i * 14, fonts.bold, 9);
    text(page, v, 460, 40 + i * 14, fonts.regular, 9);
  });
  text(page, `Shipper: ${t.shipper_name}`, 50, 105, fonts.regular, 9);
  text(page, "Consignee: Contoso Distribution - Receiving Dock 4", 50, 119, fonts.regular, 9);
  text(page, `Carrier: ${t.carrier}`, 50, 133, fonts.regular, 9);
  text(page, `PRO Number: ${700000 + index * 131}`, 330, 133, fonts.regular, 9);

  const withReceived = Boolean(bol.printReceivedColumn);
  const cols = { sku: 50, desc: 125, shipped: 360, received: 420, damaged: 485 };
  let top = 170;
  page.drawLine({ start: { x: 48, y: PAGE[1] - top + 4 }, end: { x: 562, y: PAGE[1] - top + 4 }, thickness: 0.6, color: INK });
  text(page, "SKU", cols.sku, top, fonts.bold, 9);
  text(page, "Description", cols.desc, top, fonts.bold, 9);
  text(page, "Shipped", cols.shipped, top, fonts.bold, 9);
  if (withReceived) {
    text(page, "Received", cols.received, top, fonts.bold, 9);
    text(page, "Damaged", cols.damaged, top, fonts.bold, 9);
  }
  top += 24;
  for (const [i, l] of t.line_items.entries()) {
    const tweak = bol.lines?.find((x) => x.line === i);
    text(page, l.sku, cols.sku, top, fonts.regular, 9);
    text(page, l.description, cols.desc, top, fonts.regular, 9);
    text(page, l.shipped_qty, cols.shipped, top, fonts.regular, 9);
    if (withReceived) {
      text(page, l.received_qty, cols.received, top, fonts.regular, 9);
      text(page, l.damaged_qty, cols.damaged, top, fonts.regular, 9);
    }
    if (tweak?.strikeShipped) {
      strike(page, cols.shipped, top, fonts.regular.widthOfTextAtSize(l.shipped_qty, 9));
      hand(page, fonts, l.received_qty, cols.shipped + 24, top - 10, 17, -5);
    }
    if (tweak?.note) {
      const note = tweak.note.replace("{r}", l.received_qty).replace("{s}", l.shipped_qty);
      hand(page, fonts, note, cols.received, top - 4, 14, -3);
    }
    top += 22;
  }
  if (bol.generalNote) hand(page, fonts, bol.generalNote.text, 330, top + 30, 18, -7);

  top = 560;
  text(page, "Received in good order, except as noted.", 50, top, fonts.regular, 9);
  text(page, "Receiver signature:", 50, top + 40, fonts.bold, 9);
  page.drawLine({ start: { x: 150, y: PAGE[1] - top - 50 }, end: { x: 330, y: PAGE[1] - top - 50 }, thickness: 0.5, color: INK });
  text(page, "Driver signature:", 350, top + 40, fonts.bold, 9);
  page.drawLine({ start: { x: 440, y: PAGE[1] - top - 50 }, end: { x: 560, y: PAGE[1] - top - 50 }, thickness: 0.5, color: INK });
  if (bol.signature === "esign") {
    text(page, "Received by: Maria Lopez - signed electronically by M. Lopez 2026-03-04 14:22", 50, top + 70, fonts.regular, 8);
    text(page, "Driver: signed electronically by T. Nguyen 2026-03-04 14:20", 50, top + 84, fonts.regular, 8);
  } else {
    signature(page, 448, top + 40);
    if (bol.signature === "drawn") signature(page, 165, top + 42);
  }
  return doc.save();
}

// ------------------------------------------------------------------------- main
export async function generate(): Promise<CaseTruth[]> {
  await rm(OUT, { recursive: true, force: true });
  const truths: CaseTruth[] = [];
  for (const [index, s] of SCENARIOS.entries()) {
    const po = poByNumber(s.po);
    if (!po) throw new Error(`${s.id}: unknown PO ${s.po}`);
    const dir = path.join(OUT, s.id);
    await mkdir(dir, { recursive: true });

    const inv = invoiceTruth(s, po, index);
    let invoicePdf = await drawInvoice(s, po, inv);
    if (s.invoice.scanned) invoicePdf = await scanify(invoicePdf, s.invoice.skew ?? 1, 1000 + index);
    await writeFile(path.join(dir, "invoice.pdf"), invoicePdf);

    const bol = bolTruth(s, po, index);
    if (bol) {
      let bolPdf = await drawBol(s, bol, index);
      if (s.bol?.scanned) bolPdf = await scanify(bolPdf, s.bol.skew ?? 1, 2000 + index);
      await writeFile(path.join(dir, "bol.pdf"), bolPdf);
    }
    truths.push({
      id: s.id,
      title: s.title,
      po_number: s.po,
      files: { invoice: `synthetic_docs/${s.id}/invoice.pdf`, bol: bol ? `synthetic_docs/${s.id}/bol.pdf` : null },
      scanned: { invoice: Boolean(s.invoice.scanned), bol: Boolean(s.bol?.scanned) },
      invoice: inv,
      bol,
      expected: s.expect,
    });
  }

  // Sanity: the duplicate scenarios must reproduce the paid totals exactly.
  for (const h of PAID_HISTORY) {
    const t = truths.find((c) => c.po_number === h.poNumber)!;
    if (t.invoice.invoice_total !== h.total) throw new Error(`${t.id}: total ${t.invoice.invoice_total} != paid ${h.total}`);
  }
  await writeFile(path.join(ROOT, "ground_truth.json"), JSON.stringify({ generated: "deterministic", cases: truths }, null, 2) + "\n");
  return truths;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generate()
    .then((t) => console.log(`Wrote ${t.length} cases to ${path.relative(process.cwd(), OUT)} and ground_truth.json`))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
