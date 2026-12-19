/**
 * Eval harness: runs the 30 synthetic cases through the same pipeline the Temporal worker uses
 * (render -> triage -> extract -> ground -> map -> 3-way match) and reports:
 *   - triage accuracy (doc-type classification from content, filename withheld)
 *   - field-level precision / recall / F1 against ground_truth.json
 *   - decision quality: FALSE-APPROVAL rate (must be 0%), false-rejection rate, code recall
 *
 *   npm run eval                              # extractor from env (vlm if ANTHROPIC_API_KEY is set)
 *   npm run eval -- --extractor=heuristic     # offline, text layer only
 *   npm run eval -- --extractor=oracle        # perfect extraction: isolates the reconciler
 *   npm run eval -- --cases=case-13,case-16 --concurrency=4
 *
 * Exit code 1 when any exception case is approved (false approval) or a case errors.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "backend/core/config.js";
import { PAID_HISTORY, poByNumber } from "backend/fixtures/erpFixtures.js";
import type { BolExtraction, InvoiceExtraction } from "backend/schemas/extraction.js";
import type { BolData, InvoiceData, MatchResult, PriorInvoice } from "backend/schemas/reconciliation.js";
import { chooseExtractor, extract, preprocess, triage, type ExtractorChoice } from "backend/services/documentPipeline.js";
import { bolFromExtraction, invoiceFromExtraction } from "backend/services/extractionMapper.js";
import { D } from "backend/services/money.js";
import { normaliseCompany, normaliseInvoiceNumber, normalisePo, normaliseSku } from "backend/services/normalise.js";
import { sha256 } from "backend/services/pdfProcessor.js";
import { reconcile } from "backend/services/reconciler.js";
import type { BolTruth, CaseTruth, InvoiceTruth } from "./generateSyntheticDocs.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
type Mode = ExtractorChoice | "oracle";

// ------------------------------------------------------------------------- args
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const mode: Mode = (arg("extractor") as Mode | undefined) ?? chooseExtractor();
if (!["vlm", "heuristic", "oracle"].includes(mode)) throw new Error(`--extractor must be vlm, heuristic or oracle`);
const only = arg("cases")?.split(",").map((s) => s.trim());
const concurrency = Number(arg("concurrency") ?? (mode === "vlm" ? 3 : 8));
const quiet = process.argv.includes("--quiet");
const minFieldConfidence = config.MIN_FIELD_CONFIDENCE;

// ------------------------------------------------------------------------- field scoring
interface Counts {
  tp: number;
  fp: number;
  fn: number;
}
const zero = (): Counts => ({ tp: 0, fp: 0, fn: 0 });
type Kind = "text" | "po" | "invoice_no" | "company" | "number" | "bool";

function same(kind: Kind, a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  switch (kind) {
    case "number":
      return D(String(a)).minus(D(String(b))).abs().lte("0.005");
    case "po":
      return normalisePo(String(a)) === normalisePo(String(b));
    case "invoice_no":
      return normaliseInvoiceNumber(String(a)) === normaliseInvoiceNumber(String(b));
    case "company":
      return normaliseCompany(String(a)) === normaliseCompany(String(b));
    case "bool":
      return a === b;
    default:
      return String(a).trim().toUpperCase().replace(/\s+/g, " ") === String(b).trim().toUpperCase().replace(/\s+/g, " ");
  }
}

class Scorer {
  readonly byField = new Map<string, Counts>();
  readonly errors: Array<{ field: string; expected: unknown; got: unknown }> = [];
  add(field: string, kind: Kind, expected: unknown, got: unknown) {
    const key = field.replace(/\[\d+\]/, "[]");
    const c = this.byField.get(key) ?? zero();
    const hasExp = expected !== null && expected !== undefined;
    const hasGot = got !== null && got !== undefined && got !== "";
    if (hasExp && hasGot && same(kind, expected, got)) c.tp++;
    else {
      if (hasGot) c.fp++;
      if (hasExp) c.fn++;
      if (hasGot || hasExp) this.errors.push({ field, expected: expected ?? null, got: got ?? null });
    }
    this.byField.set(key, c);
  }
}

const v = (f: { value: string | number | null } | null | undefined): string | number | null => (f ? f.value : null);

function scoreInvoice(s: Scorer, t: InvoiceTruth, ex: InvoiceExtraction) {
  s.add("invoice.invoice_number", "invoice_no", t.invoice_number, v(ex.invoice_number));
  s.add("invoice.po_number", "po", t.po_number, v(ex.po_number));
  s.add("invoice.vendor_name", "company", t.vendor_name, v(ex.vendor_name));
  s.add("invoice.vendor_id", "text", t.vendor_id, v(ex.vendor_id));
  s.add("invoice.currency", "text", t.currency, v(ex.currency));
  s.add("invoice.subtotal", "number", t.subtotal, v(ex.subtotal));
  s.add("invoice.tax_amount", "number", t.tax_amount, v(ex.tax_amount));
  s.add("invoice.freight_charges", "number", t.freight_charges, v(ex.freight_charges));
  s.add("invoice.invoice_total", "number", t.invoice_total, v(ex.invoice_total));
  // Lines are aligned by SKU; unmatched predicted lines are false positives on every field.
  const pred = new Map(ex.line_items.map((l) => [normaliseSku(l.sku.value ?? ""), l]));
  for (const [i, tl] of t.line_items.entries()) {
    const pl = pred.get(normaliseSku(tl.sku));
    pred.delete(normaliseSku(tl.sku));
    s.add(`invoice.line_items[${i}].sku`, "text", tl.sku, pl ? v(pl.sku) : null);
    s.add(`invoice.line_items[${i}].billed_qty`, "number", tl.billed_qty, pl ? v(pl.billed_qty) : null);
    s.add(`invoice.line_items[${i}].unit_price`, "number", tl.unit_price, pl ? v(pl.unit_price) : null);
    s.add(`invoice.line_items[${i}].line_amount`, "number", tl.line_amount, pl ? v(pl.line_amount) : null);
    s.add(`invoice.line_items[${i}].altered_by_hand`, "bool", tl.altered_by_hand || null, pl?.altered_by_hand || null);
  }
  for (const [, pl] of pred) {
    for (const f of ["sku", "billed_qty", "unit_price", "line_amount"] as const) s.add(`invoice.line_items[].${f}`, "text", null, v(pl[f]));
  }
}

function scoreBol(s: Scorer, t: BolTruth, ex: BolExtraction) {
  s.add("bol.bol_number", "text", t.bol_number, v(ex.bol_number));
  s.add("bol.po_number", "po", t.po_number, v(ex.po_number));
  s.add("bol.receiver_signature", "bool", t.receiver_signature, ex.receiver_signature.present);
  const pred = new Map(ex.line_items.map((l) => [normaliseSku(l.sku.value ?? ""), l]));
  for (const [i, tl] of t.line_items.entries()) {
    const pl = pred.get(normaliseSku(tl.sku));
    pred.delete(normaliseSku(tl.sku));
    s.add(`bol.line_items[${i}].sku`, "text", tl.sku, pl ? v(pl.sku) : null);
    s.add(`bol.line_items[${i}].shipped_qty`, "number", tl.shipped_qty, pl ? v(pl.shipped_qty) : null);
    s.add(`bol.line_items[${i}].received_qty`, "number", tl.received_qty, pl ? v(pl.received_qty) : null);
    s.add(`bol.line_items[${i}].damaged_qty`, "number", tl.damaged_qty, pl ? v(pl.damaged_qty) ?? 0 : null);
  }
  for (const [, pl] of pred) {
    for (const f of ["sku", "shipped_qty", "received_qty"] as const) s.add(`bol.line_items[].${f}`, "text", null, v(pl[f]));
  }
}

// ------------------------------------------------------------------------- oracle (perfect extraction)
function oracleInvoice(t: InvoiceTruth, documentId: string, hash: string): InvoiceData {
  return {
    documentId,
    sha256: hash,
    invoiceNumber: t.invoice_number,
    poNumber: t.po_number,
    vendorName: t.vendor_name,
    vendorId: t.vendor_id,
    currency: t.currency,
    subtotal: t.subtotal,
    tax: t.tax_amount,
    freight: t.freight_charges,
    total: t.invoice_total,
    lines: t.line_items.map((l, i) => ({
      lineNo: i + 1,
      sku: l.sku,
      description: l.description,
      billedQty: l.billed_qty,
      unitPrice: l.unit_price,
      lineAmount: l.line_amount,
      alteredByHand: l.altered_by_hand,
      printedQty: l.printed_qty,
    })),
    handwritingNotes: [],
    quality: { lowConfidence: [], missing: [] },
  };
}

function oracleBol(t: BolTruth, documentId: string): BolData {
  return {
    documentId,
    bolNumber: t.bol_number,
    poNumber: t.po_number,
    receiverSignature: t.receiver_signature,
    lines: t.line_items.map((l) => ({
      sku: l.sku,
      description: l.description,
      shippedQty: l.shipped_qty,
      receivedQty: l.received_qty,
      damagedQty: l.damaged_qty,
      note: null,
    })),
    handwritingNotes: [],
    handwritingReviewed: true,
    quality: { lowConfidence: [], missing: [] },
  };
}

// ------------------------------------------------------------------------- per case
interface CaseResult {
  id: string;
  title: string;
  expected: CaseTruth["expected"];
  status: "MATCHED" | "EXCEPTION" | "NEEDS_TRIAGE" | "ERROR";
  codes: string[];
  missingCodes: string[];
  triage: Array<{ file: string; expected: string; got: string; method: string }>;
  extractors: string[];
  recommendedPayable: string | null;
  variance: string | null;
  error?: string;
  fieldErrors: Scorer["errors"];
  ms: number;
}

const PRIORS: PriorInvoice[] = PAID_HISTORY.map((h, i) => ({
  source: "ledger",
  ref: `ledger-${i + 1}`,
  vendorId: h.vendorId,
  invoiceNumber: h.invoiceNumber,
  invoiceTotal: h.total,
  sha256: null,
  status: "PAID",
}));

async function runCase(c: CaseTruth, scorer: Scorer): Promise<CaseResult> {
  const started = Date.now();
  const res: CaseResult = {
    id: c.id,
    title: c.title,
    expected: c.expected,
    status: "ERROR",
    codes: [],
    missingCodes: [],
    triage: [],
    extractors: [],
    recommendedPayable: null,
    variance: null,
    fieldErrors: [],
    ms: 0,
  };
  const local = new Scorer();
  try {
    const invBytes = new Uint8Array(await readFile(path.join(ROOT, c.files.invoice)));
    const bolBytes = c.files.bol ? new Uint8Array(await readFile(path.join(ROOT, c.files.bol))) : null;
    let invoice: InvoiceData;
    let bol: BolData | null = null;
    let triaged = true;

    if (mode === "oracle") {
      invoice = oracleInvoice(c.invoice, `${c.id}-invoice`, sha256(invBytes));
      if (c.bol) bol = oracleBol(c.bol, `${c.id}-bol`);
      res.extractors.push("oracle");
    } else {
      const docs: Array<{ kind: "INVOICE" | "BOL"; bytes: Uint8Array }> = [{ kind: "INVOICE", bytes: invBytes }];
      if (bolBytes) docs.push({ kind: "BOL", bytes: bolBytes });
      for (const d of docs) {
        const processed = await preprocess(d.bytes, "application/pdf");
        // Neutral filename: the eval measures classification from content, not from the name.
        const t = await triage(processed, "scan.pdf", mode);
        res.triage.push({ file: d.kind.toLowerCase(), expected: d.kind, got: t.docType, method: t.method });
        if (t.docType !== d.kind) triaged = false;
        // Extract with the true type so field scores measure extraction, not triage.
        const out = await extract(processed, d.kind, mode);
        res.extractors.push(out.extractor);
        if (out.stored.doc_type === "INVOICE") {
          scoreInvoice(local, c.invoice, out.stored.data);
          invoice = invoiceFromExtraction(out.stored.data, { documentId: `${c.id}-invoice`, sha256: sha256(d.bytes) }, { minFieldConfidence });
        } else {
          scoreBol(local, c.bol!, out.stored.data);
          bol = bolFromExtraction(out.stored.data, { documentId: `${c.id}-bol`, handwritingReviewed: out.handwritingReviewed }, { minFieldConfidence });
        }
      }
    }

    const po = poByNumber(c.po_number) ?? null;
    const match: MatchResult = reconcile({ po, invoice: invoice!, bol, priorInvoices: PRIORS, policy: { priceTolerancePct: config.PRICE_TOLERANCE_PCT, amountTolerance: String(config.AMOUNT_TOLERANCE), requireReceiverSignature: true } });
    res.codes = [...new Set(match.discrepancies.filter((d) => d.severity === "BLOCKING").map((d) => d.code))];
    res.recommendedPayable = match.totals.recommendedPayable;
    res.variance = match.totals.variance;
    // A misclassified document never reaches the matcher in production: it goes to triage (a human).
    res.status = triaged ? match.status : "NEEDS_TRIAGE";
    res.missingCodes = c.expected.codes.filter((code) => !match.discrepancies.some((d) => d.code === code));
  } catch (err) {
    res.status = "ERROR";
    res.error = err instanceof Error ? err.message : String(err);
  }
  for (const [k, cnt] of local.byField) {
    const agg = scorer.byField.get(k) ?? zero();
    scorer.byField.set(k, { tp: agg.tp + cnt.tp, fp: agg.fp + cnt.fp, fn: agg.fn + cnt.fn });
  }
  res.fieldErrors = local.errors;
  res.ms = Date.now() - started;
  return res;
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

// ------------------------------------------------------------------------- main
const prf = (c: Counts) => {
  const p = c.tp + c.fp ? c.tp / (c.tp + c.fp) : 1;
  const r = c.tp + c.fn ? c.tp / (c.tp + c.fn) : 1;
  return { precision: p, recall: r, f1: p + r ? (2 * p * r) / (p + r) : 0 };
};
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

async function main() {
  const gt = JSON.parse(await readFile(path.join(ROOT, "ground_truth.json"), "utf8")) as { cases: CaseTruth[] };
  const cases = gt.cases.filter((c) => !only || only.includes(c.id));
  if (!cases.length) throw new Error("no cases selected (run `npm run sample:docs` first?)");
  if (mode === "vlm" && !config.ANTHROPIC_API_KEY) console.warn("warning: ANTHROPIC_API_KEY is not set; the SDK will try other credentials");

  const scorer = new Scorer();
  const results = await pool(cases, concurrency, async (c) => {
    const r = await runCase(c, scorer);
    if (!quiet) {
      const ok = r.status === r.expected.status ? "ok " : r.expected.status === "EXCEPTION" && r.status === "MATCHED" ? "FA!" : "-- ";
      console.log(`${ok} ${r.id}  expected ${r.expected.status.padEnd(9)} got ${r.status.padEnd(12)} ${r.codes.join(",") || ""}${r.error ? `  ERROR ${r.error}` : ""}`);
    }
    return r;
  });

  const shouldException = results.filter((r) => r.expected.status === "EXCEPTION");
  const shouldMatch = results.filter((r) => r.expected.status === "MATCHED");
  const falseApprovals = shouldException.filter((r) => r.status === "MATCHED");
  const falseRejections = shouldMatch.filter((r) => r.status !== "MATCHED");
  const errors = results.filter((r) => r.status === "ERROR");
  const codeHits = shouldException.filter((r) => r.status !== "ERROR" && r.missingCodes.length === 0);
  const triageAll = results.flatMap((r) => r.triage);

  const total = [...scorer.byField.values()].reduce((a, c) => ({ tp: a.tp + c.tp, fp: a.fp + c.fp, fn: a.fn + c.fn }), zero());
  const fields = Object.fromEntries([...scorer.byField.entries()].sort().map(([k, c]) => [k, { ...c, ...prf(c) }]));
  const summary = {
    mode,
    model: mode === "vlm" ? config.VLM_MODEL : null,
    cases: results.length,
    falseApprovalRate: shouldException.length ? falseApprovals.length / shouldException.length : 0,
    falseApprovals: falseApprovals.map((r) => r.id),
    falseRejectionRate: shouldMatch.length ? falseRejections.length / shouldMatch.length : 0,
    falseRejections: falseRejections.map((r) => ({ id: r.id, status: r.status, codes: r.codes })),
    exceptionCodeRecall: shouldException.length ? codeHits.length / shouldException.length : 1,
    triageAccuracy: triageAll.length ? triageAll.filter((t) => t.expected === t.got).length / triageAll.length : null,
    fieldMicro: mode === "oracle" ? null : { ...total, ...prf(total) },
    errors: errors.map((r) => ({ id: r.id, error: r.error })),
  };

  await mkdir(path.join(ROOT, "results"), { recursive: true });
  const file = path.join(ROOT, "results", `${mode}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(file, JSON.stringify({ summary, fields, results }, null, 2));

  console.log("\n================ eval summary ================");
  console.log(`mode                 ${mode}${summary.model ? ` (${summary.model})` : ""}`);
  console.log(`cases                ${results.length}`);
  console.log(`FALSE-APPROVAL rate  ${pct(summary.falseApprovalRate)}  (${falseApprovals.length}/${shouldException.length})${falseApprovals.length ? "  <-- " + summary.falseApprovals.join(", ") : ""}`);
  console.log(`false-rejection rate ${pct(summary.falseRejectionRate)}  (${falseRejections.length}/${shouldMatch.length} clean cases routed to a human)`);
  console.log(`exception code recall ${pct(summary.exceptionCodeRecall)}  (expected discrepancy code raised)`);
  if (summary.triageAccuracy !== null) console.log(`triage accuracy      ${pct(summary.triageAccuracy)}`);
  if (summary.fieldMicro) {
    console.log(`field micro P/R/F1   ${pct(summary.fieldMicro.precision)} / ${pct(summary.fieldMicro.recall)} / ${pct(summary.fieldMicro.f1)}`);
    if (!quiet) {
      console.log("\nper field                              P       R       F1");
      for (const [k, f] of Object.entries(fields)) console.log(`  ${k.padEnd(36)} ${pct(f.precision).padStart(6)}  ${pct(f.recall).padStart(6)}  ${pct(f.f1).padStart(6)}`);
    }
  }
  if (errors.length) console.log(`errors               ${errors.map((e) => `${e.id}: ${e.error}`).join("; ")}`);
  console.log(`results              ${path.relative(process.cwd(), file)}`);

  if (falseApprovals.length || errors.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
