/**
 * Lightweight document triage: keyword scoring on the text layer first (free, instant), a small
 * vision model only when there is no usable text (scans), and the filename as a last hint.
 */
import type { DocType } from "../schemas/extraction.js";

export interface TriageResult {
  docType: DocType;
  confidence: number;
  poNumber: string | null;
  method: "keywords" | "vlm" | "filename" | "none";
}

const SIGNALS: Record<Exclude<DocType, "UNKNOWN">, Array<[RegExp, number]>> = {
  INVOICE: [
    [/\b(tax\s+)?invoice\b/i, 3],
    [/\bamount\s+due\b|\bbalance\s+due\b|\btotal\s+due\b/i, 3],
    [/\bremit\s+to\b|\bpayment\s+terms\b|\bnet\s*\d{2}\b/i, 2],
    [/\bbill\s+to\b/i, 1],
    [/\binvoice\s*(#|no|number|date)/i, 3],
  ],
  BOL: [
    [/\bbill\s+of\s+lading\b|\bb\/l\b/i, 5],
    [/\bdelivery\s+receipt\b|\bgoods\s+receipt\b|\bproof\s+of\s+delivery\b|\bpacking\s+slip\b/i, 4],
    [/\bconsignee\b|\bshipper\b|\bcarrier\b|\bpro\s*(#|no|number)\b/i, 2],
    [/\breceived\s+by\b|\bdriver\s+signature\b|\breceiver\s+signature\b/i, 2],
    [/\bqty\s+shipped\b|\bshipped\b/i, 1],
  ],
  PO: [
    [/^\s*purchase\s+order\b/im, 5],
    [/\bbuyer\b|\bship\s+to\b|\bdeliver\s+to\b/i, 1],
    [/\bauthori[sz]ed\s+by\b/i, 1],
  ],
};

// "PO Number: PO-2026-0012", "P.O. # 4410-778", "Purchase Order: 2026-0012". Not "PO Box", not "Pomona".
const PO_PATTERN =
  /\b(?:purchase\s+order|P\.?\s?O\.?)(?![a-z])\s*(?:#|No\.?|Number|Num\.?)?\s*[:\-]?\s*((?:PO[-\s]?)?[0-9][A-Z0-9\-/]{3,24})/i;

export function extractPoNumber(text: string): string | null {
  const m = PO_PATTERN.exec(text);
  return m?.[1]?.replace(/[-/]$/, "").replace(/\s+/g, "-") ?? null;
}

export function classifyByKeywords(text: string): TriageResult {
  const head = text.slice(0, 600);
  const scores = Object.entries(SIGNALS).map(([type, signals]) => {
    let score = 0;
    for (const [re, weight] of signals) {
      if (re.test(head)) score += weight * 1.5; // titles live at the top
      else if (re.test(text)) score += weight;
    }
    return [type as DocType, score] as const;
  });
  scores.sort((a, b) => b[1] - a[1]);
  const [best, second] = scores;
  if (!best || best[1] < 4) return { docType: "UNKNOWN", confidence: 0, poNumber: extractPoNumber(text), method: "none" };
  const margin = best[1] - (second?.[1] ?? 0);
  const confidence = Math.min(0.99, 0.5 + margin / 20);
  return { docType: best[0], confidence, poNumber: extractPoNumber(text), method: "keywords" };
}

export function classifyByFilename(filename: string): TriageResult {
  const f = filename.toLowerCase();
  const docType: DocType = /(^|[^a-z])(bol|lading|delivery|receipt|pod|packing)/.test(f)
    ? "BOL"
    : /(^|[^a-z])(inv|invoice|bill)/.test(f)
      ? "INVOICE"
      : /(^|[^a-z])(po|purchase)/.test(f)
        ? "PO"
        : "UNKNOWN";
  return { docType, confidence: docType === "UNKNOWN" ? 0 : 0.4, poNumber: extractPoNumber(filename), method: "filename" };
}
