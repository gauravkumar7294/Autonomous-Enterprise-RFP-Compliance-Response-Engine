/**
 * Offline extractor for born-digital PDFs (no API key needed): reads the text layer by labels and
 * table columns. It cannot see handwriting, stamps or drawn signatures, so it never claims to: pages
 * with raster content make the BOL "handwriting not reviewed" and scanned pages yield nothing, which
 * the reconciler turns into BLOCKING discrepancies (fail closed). Use the VLM extractor in production.
 */
import type { BolExtraction, BolLine, InvoiceExtraction, InvoiceLine, NumField, TextField } from "../schemas/extraction.js";
import { parseAmount } from "./money.js";
import type { LayoutWord, ProcessedPage } from "./pdfProcessor.js";
import { extractPoNumber } from "./classifier.js";

const CONF = 0.9;

interface PxWord {
  text: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Line {
  page: number;
  words: PxWord[];
  text: string;
}

function toPx(word: LayoutWord, page: ProcessedPage): PxWord {
  const [x, y, w, h] = word.box;
  return { text: word.text, page: word.page, x: x * page.width, y: y * page.height, w: w * page.width, h: h * page.height };
}

function linesOf(pages: ProcessedPage[]): Line[] {
  const lines: Line[] = [];
  for (const page of pages) {
    const words = page.words.map((w) => toPx(w, page)).sort((a, b) => a.y - b.y || a.x - b.x);
    // A word joins a line when their vertical centres are within half the SMALLER height and it does
    // not overlap a word already on that line (a 16pt title must not swallow the 9pt rows beside it).
    const buckets: Array<{ cy: number; h: number; words: PxWord[] }> = [];
    const centre = (w: PxWord) => w.y + w.h / 2;
    for (const w of words) {
      const target = buckets.find(
        (b) =>
          Math.abs(centre(w) - b.cy) <= Math.min(w.h, b.h) * 0.5 &&
          !b.words.some((o) => w.x < o.x + o.w - 1 && o.x < w.x + w.w - 1),
      );
      if (target) target.words.push(w);
      else buckets.push({ cy: centre(w), h: w.h, words: [w] });
    }
    buckets.sort((a, b) => a.cy - b.cy);
    for (const b of buckets) lines.push(makeLine(b.words));
  }
  return lines;
}
const makeLine = (words: PxWord[]): Line => {
  const sorted = [...words].sort((a, b) => a.x - b.x);
  return { page: sorted[0]!.page, words: sorted, text: sorted.map((w) => w.text).join(" ") };
};

const boxOf = (words: PxWord[]): number[] => {
  const x0 = Math.min(...words.map((w) => w.x));
  const y0 = Math.min(...words.map((w) => w.y));
  const x1 = Math.max(...words.map((w) => w.x + w.w));
  const y1 = Math.max(...words.map((w) => w.y + w.h));
  return [x0, y0, x1 - x0, y1 - y0];
};

const emptyText = (): TextField => ({ value: null, page: null, box: null, confidence: 0 });
const emptyNum = (): NumField => ({ value: null, page: null, box: null, confidence: 0 });

/** Splits a visual line where words are far apart (two-column layouts: "Bill To" | "Invoice #"). */
function segments(line: Line): Line[] {
  const out: Line[] = [];
  let current: PxWord[] = [];
  for (const w of line.words) {
    const prev = current[current.length - 1];
    if (prev && w.x - (prev.x + prev.w) > prev.h * 4) {
      out.push(makeLine(current));
      current = [];
    }
    current.push(w);
  }
  if (current.length) out.push(makeLine(current));
  return out;
}

/** Finds `label: value` and returns the value with the box of the words that hold it. */
function labelled(lines: Line[], label: RegExp, valuePattern = /([A-Z0-9][A-Z0-9\-/.]*)/i): TextField {
  for (const line of lines.flatMap(segments)) {
    const m = new RegExp(`${label.source}\\s*[:#\\-]?\\s*${valuePattern.source}`, "i").exec(line.text);
    if (!m?.[1]) continue;
    const value = m[1].trim();
    const words = line.words.filter((w) => value.includes(w.text.replace(/[:,]$/, "")) && w.text.length > 0);
    return { value, page: line.page, box: words.length ? boxOf(words) : null, confidence: CONF };
  }
  return emptyText();
}

/** Last number on the first line starting with one of the labels (amount columns are right-aligned). */
function amountAfter(lines: Line[], label: RegExp): NumField {
  for (const line of lines) {
    if (!label.test(line.text)) continue;
    for (let i = line.words.length - 1; i >= 0; i--) {
      const w = line.words[i]!;
      const v = parseAmount(w.text);
      if (v !== null) return { value: v.toNumber(), page: line.page, box: boxOf([w]), confidence: CONF };
    }
  }
  return emptyNum();
}

interface Column {
  key: string;
  x0: number;
  x1: number;
}

/** Locates a table by its header row and slices the following rows into columns. */
function table(lines: Line[], headers: Record<string, RegExp>, stop: RegExp): Array<{ line: Line; cells: Record<string, PxWord[]> }> {
  const headerHits = (l: Line) => Object.values(headers).filter((re) => l.words.some((w) => re.test(w.text))).length;
  const headerIdx = lines.findIndex((l) => headerHits(l) >= 3);
  if (headerIdx < 0) return [];
  const header = lines[headerIdx]!;
  const cols: Column[] = [];
  for (const [key, re] of Object.entries(headers)) {
    const word = header.words.find((w) => re.test(w.text));
    if (word) cols.push({ key, x0: word.x, x1: word.x + word.w });
  }
  cols.sort((a, b) => a.x0 - b.x0);
  const rows: Array<{ line: Line; cells: Record<string, PxWord[]> }> = [];
  for (const line of lines.slice(headerIdx + 1)) {
    if (line.page !== header.page && rows.length === 0) break;
    if (stop.test(line.text)) break;
    if (headerHits(line) >= 3) continue; // header repeated on a continuation page
    const cells: Record<string, PxWord[]> = {};
    for (const w of line.words) {
      // Numbers are right-aligned under their header, text is left-aligned: pick the column whose
      // span (extended to the next column) contains the word's centre.
      const cx = w.x + w.w / 2;
      let chosen: Column | null = null;
      for (const c of cols) if (cx >= c.x0 - 4) chosen = c;
      if (chosen) (cells[chosen.key] ??= []).push(w); // words left of the first column (line numbers) are ignored
    }
    rows.push({ line, cells });
  }
  return rows;
}

const cellText = (ws: PxWord[] | undefined): TextField =>
  ws?.length ? { value: ws.map((w) => w.text).join(" "), page: ws[0]!.page, box: boxOf(ws), confidence: CONF } : emptyText();
const cellNum = (ws: PxWord[] | undefined): NumField => {
  const t = cellText(ws);
  const v = t.value === null ? null : parseAmount(t.value);
  return v === null ? emptyNum() : { value: v.toNumber(), page: t.page, box: t.box, confidence: CONF };
};

const isCode = (ws: PxWord[] | undefined) => Boolean(ws?.length && ws.length <= 2 && /\d/.test(ws.map((w) => w.text).join("")));

const notReadable = (pages: ProcessedPage[]) =>
  pages.filter((p) => !p.hasTextLayer).map((p) => `page ${p.page} has no text layer (scanned); a vision model is required`);

export function heuristicInvoice(pages: ProcessedPage[]): InvoiceExtraction {
  const lines = linesOf(pages);
  const all = lines.map((l) => l.text).join("\n");
  const rows = table(
    lines,
    { sku: /^(sku|item|part)/i, description: /^desc/i, qty: /^(qty|quantity)/i, price: /^(unit|price|rate)/i, amount: /^(amount|total|ext)/i },
    /^(sub\s*total|total|tax|freight|shipping|amount\s+due)/i,
  );
  const line_items: InvoiceLine[] = rows
    .filter((r) => isCode(r.cells.sku) && r.cells.qty?.length)
    .map((r, i) => ({
      line_no: i + 1,
      sku: cellText(r.cells.sku),
      description: cellText(r.cells.description).value ?? "",
      billed_qty: cellNum(r.cells.qty),
      printed_qty: null,
      unit_price: cellNum(r.cells.price),
      line_amount: cellNum(r.cells.amount),
      altered_by_hand: false,
    }));
  const po = extractPoNumber(all);
  const poField = po ? labelled(lines, /P\.?\s?O\.?\s*(?:#|No\.?|Number)?/, new RegExp(`((?:PO[-\\s]?)?${po.replace(/^PO[-\s]?/i, "").replace(/[-/]/g, "[-/]?")})`)) : emptyText();
  const vendor = labelled(lines, /(?:vendor|supplier|from)(?!\s*(?:id|#|no))/, /([A-Za-z0-9&.,' ]{3,60})/);
  const currencyMatch = /\b(USD|EUR|GBP|CAD|AUD|INR|MXN)\b/.exec(all);
  const required = [line_items.length > 0, /invoice/i.test(all)];
  return {
    invoice_number: labelled(lines, /invoice\s*(?:#|no\.?|number)/),
    po_number: poField,
    vendor_name: vendor.value ? { ...vendor, value: vendor.value.replace(/\s+(Vendor|Invoice|Date)\b.*$/i, "").trim() } : vendor,
    vendor_id: labelled(lines, /(?:vendor|supplier)\s*(?:id|#|no\.?|number)/),
    invoice_date: labelled(lines, /(?:invoice\s+)?date/, /(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/),
    currency: currencyMatch
      ? { value: currencyMatch[1]!, page: 1, box: null, confidence: CONF }
      : /\$/.test(all)
        ? { value: "USD", page: 1, box: null, confidence: CONF }
        : emptyText(),
    line_items,
    subtotal: amountAfter(lines, /^sub\s*total/i),
    tax_amount: amountAfter(lines, /^(sales\s+)?(tax|vat|gst)\b/i),
    freight_charges: amountAfter(lines, /^(freight|shipping|delivery)\b/i),
    invoice_total: amountAfter(lines, /^(invoice\s+total|total\s+due|amount\s+due|balance\s+due|total)\b/i),
    handwriting: [],
    legibility_issues: notReadable(pages),
    overall_confidence: required.every(Boolean) && pages.every((p) => p.hasTextLayer) ? CONF : 0.3,
  };
}

export function heuristicBol(pages: ProcessedPage[]): BolExtraction {
  const lines = linesOf(pages);
  const all = lines.map((l) => l.text).join("\n");
  const rows = table(
    lines,
    { sku: /^(sku|item|part)/i, description: /^desc/i, shipped: /^(shipped|qty)/i, received: /^(received|rec'?d)/i, damaged: /^(damaged|dmg|refused)/i },
    /^(received\s+(by|in\s+good)|receiver|driver|carrier\s+signature|total|notes?|special\s+instructions)\b/i,
  );
  const line_items: BolLine[] = rows
    .filter((r) => isCode(r.cells.sku))
    .map((r) => {
      const shipped = cellNum(r.cells.shipped);
      const received = r.cells.received?.length ? cellNum(r.cells.received) : shipped;
      return {
        sku: cellText(r.cells.sku),
        description: cellText(r.cells.description).value ?? "",
        shipped_qty: shipped,
        received_qty: received,
        damaged_qty: r.cells.damaged?.length ? cellNum(r.cells.damaged) : { value: 0, page: received.page, box: null, confidence: CONF },
        receiving_note: null,
      };
    });
  const po = extractPoNumber(all);
  // Only an electronic proof-of-delivery signature is visible in a text layer.
  const eSig = lines.find((l) => /signed\s+(electronically\s+)?by\s+[A-Za-z]/i.test(l.text) && !/driver|carrier/i.test(l.text));
  return {
    bol_number: labelled(lines, /(?:bill\s+of\s+lading|b\/l|bol)\s*(?:#|no\.?|number)?/),
    po_number: po ? labelled(lines, /P\.?\s?O\.?\s*(?:#|No\.?|Number)?/, new RegExp(`((?:PO[-\\s]?)?${po.replace(/^PO[-\s]?/i, "").replace(/[-/]/g, "[-/]?")})`)) : emptyText(),
    shipper_name: labelled(lines, /shipper/, /([A-Za-z0-9&.,' ]{3,60})/),
    carrier: labelled(lines, /carrier(?!\s+signature)/, /([A-Za-z0-9&.,' ]{3,60})/),
    ship_date: labelled(lines, /ship\s+date/, /(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/),
    delivery_date: labelled(lines, /deliver(?:y|ed)\s+date/, /(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/),
    line_items,
    receiver_signature: eSig
      ? { present: true, page: eSig.page, box: boxOf(eSig.words), confidence: CONF }
      : { present: false, page: null, box: null, confidence: 0.3 },
    driver_signature: { present: false, page: null, box: null, confidence: 0.3 },
    handwriting: [],
    legibility_issues: notReadable(pages),
    overall_confidence: line_items.length > 0 && pages.every((p) => p.hasTextLayer) ? CONF : 0.3,
  };
}
