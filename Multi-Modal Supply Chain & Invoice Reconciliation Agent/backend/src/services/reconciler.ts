/**
 * Deterministic 3-way matching engine: Purchase Order vs Bill of Lading vs Vendor Invoice.
 *
 * The LLM only reads documents. Every number that decides whether money moves is checked here,
 * in plain code with decimal arithmetic. The engine fails closed: anything missing, unreadable or
 * unreviewed is a BLOCKING discrepancy, so an invoice is auto-approved only when every check passes.
 */
import type {
  BolData,
  DiscrepancyCode,
  DiscrepancyItem,
  InvoiceData,
  MatchPolicy,
  MatchResult,
  PriorInvoice,
  PurchaseOrder,
  Severity,
  ThreeWayLine,
} from "../schemas/reconciliation.js";
import { cents, D, Decimal, formatMoney, formatQty, sum, toMoneyString, ZERO } from "./money.js";
import {
  companyMatches,
  levenshtein,
  normaliseInvoiceNumber,
  normalisePo,
  normaliseSku,
} from "./normalise.js";

export const DEFAULT_POLICY: MatchPolicy = {
  priceTolerancePct: 0.02,
  amountTolerance: "0.01",
  requireReceiverSignature: true,
};

export interface ReconcileInput {
  po: PurchaseOrder | null;
  invoice: InvoiceData;
  bol: BolData | null;
  priorInvoices: PriorInvoice[];
  policy?: MatchPolicy;
}

/** Codes that make the invoice unpayable as a whole (recommended payable = 0). */
const VOIDING: DiscrepancyCode[] = ["DUPLICATE_INVOICE", "VENDOR_MISMATCH", "PO_NOT_FOUND", "PO_NOT_OPEN", "CURRENCY_MISMATCH"];

const dec = (v: string | null | undefined) => (v === null || v === undefined ? null : D(v));

export function reconcile(input: ReconcileInput): MatchResult {
  const policy = input.policy ?? DEFAULT_POLICY;
  const { po, invoice, bol } = input;
  const tol = D(policy.amountTolerance);
  const priceTol = D(policy.priceTolerancePct);
  const currency = po?.currency ?? invoice.currency ?? "USD";
  const money = (v: Decimal.Value) => formatMoney(v, currency);
  const out: DiscrepancyItem[] = [];

  const add = (
    code: DiscrepancyCode,
    severity: Severity,
    message: string,
    extra: Partial<Omit<DiscrepancyItem, "code" | "severity" | "message">> = {},
  ) =>
    out.push({
      code,
      severity,
      message,
      lineNo: extra.lineNo ?? null,
      sku: extra.sku ?? null,
      expected: extra.expected ?? null,
      actual: extra.actual ?? null,
      varianceAmount: extra.varianceAmount ?? null,
      evidence: extra.evidence ?? [],
    });

  // ------------------------------------------------------------ 1. extraction quality gates
  if (invoice.quality.missing.length) {
    add("EXTRACTION_INCOMPLETE", "BLOCKING", `Invoice fields could not be read: ${invoice.quality.missing.join(", ")}.`, {
      evidence: invoice.quality.missing.map((field) => ({ doc: "INVOICE" as const, field })),
    });
  }
  if (invoice.quality.lowConfidence.length) {
    add(
      "LOW_CONFIDENCE_EXTRACTION",
      "BLOCKING",
      `Invoice fields read with low confidence: ${invoice.quality.lowConfidence.join(", ")}. A person must confirm them.`,
      { evidence: invoice.quality.lowConfidence.map((field) => ({ doc: "INVOICE" as const, field })) },
    );
  }
  if (bol) {
    if (bol.quality.missing.length) {
      add("EXTRACTION_INCOMPLETE", "BLOCKING", `Bill of Lading fields could not be read: ${bol.quality.missing.join(", ")}.`, {
        evidence: bol.quality.missing.map((field) => ({ doc: "BOL" as const, field })),
      });
    }
    if (bol.quality.lowConfidence.length) {
      add(
        "LOW_CONFIDENCE_EXTRACTION",
        "BLOCKING",
        `Bill of Lading fields read with low confidence: ${bol.quality.lowConfidence.join(", ")}.`,
        { evidence: bol.quality.lowConfidence.map((field) => ({ doc: "BOL" as const, field })) },
      );
    }
    if (!bol.handwritingReviewed) {
      add(
        "HANDWRITING_NOT_REVIEWED",
        "BLOCKING",
        "The Bill of Lading contains scanned/image content that no vision model has reviewed for handwritten receiving notes.",
        { evidence: [{ doc: "BOL", field: "handwriting" }] },
      );
    }
  }

  // ------------------------------------------------------------ 2. header checks
  if (!po) {
    add("PO_NOT_FOUND", "BLOCKING", `Purchase order ${invoice.poNumber ?? "(unreadable)"} does not exist in the ERP.`, {
      evidence: [{ doc: "INVOICE", field: "po_number" }],
    });
  } else {
    if (po.status !== "OPEN") {
      add("PO_NOT_OPEN", "BLOCKING", `Purchase order ${po.poNumber} is ${po.status}.`);
    }
    if (invoice.poNumber && normalisePo(invoice.poNumber) !== normalisePo(po.poNumber)) {
      add("PO_NUMBER_MISMATCH", "BLOCKING", `Invoice references PO ${invoice.poNumber}, expected ${po.poNumber}.`, {
        expected: po.poNumber,
        actual: invoice.poNumber,
        evidence: [{ doc: "INVOICE", field: "po_number" }],
      });
    }
    if (bol?.poNumber && normalisePo(bol.poNumber) !== normalisePo(po.poNumber)) {
      add("PO_NUMBER_MISMATCH", "BLOCKING", `Bill of Lading references PO ${bol.poNumber}, expected ${po.poNumber}.`, {
        expected: po.poNumber,
        actual: bol.poNumber,
        evidence: [{ doc: "BOL", field: "po_number" }],
      });
    }

    // Vendor: a printed vendor account number wins; otherwise compare names (with known aliases).
    const vendorOk = invoice.vendorId
      ? invoice.vendorId.trim().toUpperCase() === po.vendorId.toUpperCase()
      : invoice.vendorName
        ? companyMatches(invoice.vendorName, [po.vendorName, ...po.vendorAliases])
        : false;
    if (!vendorOk) {
      add(
        "VENDOR_MISMATCH",
        "BLOCKING",
        `Invoice is from "${invoice.vendorName ?? invoice.vendorId ?? "unknown"}", but ${po.poNumber} was issued to ${po.vendorName} (${po.vendorId}).`,
        {
          expected: `${po.vendorName} (${po.vendorId})`,
          actual: invoice.vendorName ?? invoice.vendorId,
          evidence: [{ doc: "INVOICE", field: invoice.vendorId ? "vendor_id" : "vendor_name" }],
        },
      );
    }

    if (invoice.currency && invoice.currency.toUpperCase() !== po.currency.toUpperCase()) {
      add("CURRENCY_MISMATCH", "BLOCKING", `Invoice is in ${invoice.currency}, PO is in ${po.currency}.`, {
        expected: po.currency,
        actual: invoice.currency,
        evidence: [{ doc: "INVOICE", field: "currency" }],
      });
    }
  }

  // ------------------------------------------------------------ 3. duplicate detection
  const vendorKey = (po?.vendorId ?? invoice.vendorId ?? "").toUpperCase();
  const invNorm = invoice.invoiceNumber ? normaliseInvoiceNumber(invoice.invoiceNumber) : null;
  const total = dec(invoice.total);
  for (const prior of input.priorInvoices) {
    if (prior.source === "document" && prior.ref === invoice.documentId) continue;
    const sameVendor = prior.vendorId.toUpperCase() === vendorKey;
    const priorNorm = normaliseInvoiceNumber(prior.invoiceNumber);
    const sameTotal = total !== null && D(prior.invoiceTotal).minus(total).abs().lte(tol);
    let reason: string | null = null;
    if (prior.sha256 && prior.sha256 === invoice.sha256) reason = "the identical file was already processed";
    else if (sameVendor && invNorm && priorNorm === invNorm)
      reason = sameTotal
        ? `invoice ${prior.invoiceNumber} for ${money(prior.invoiceTotal)} from this vendor is already ${prior.status.toLowerCase()}`
        : `invoice number ${prior.invoiceNumber} was already used by this vendor (for ${money(prior.invoiceTotal)})`;
    else if (sameVendor && sameTotal && invNorm && priorNorm.length >= 4 && levenshtein(priorNorm, invNorm) <= 1)
      reason = `near-identical invoice ${prior.invoiceNumber} for the same amount is already ${prior.status.toLowerCase()}`;
    if (reason) {
      add("DUPLICATE_INVOICE", "BLOCKING", `Possible duplicate: ${reason}.`, {
        expected: null,
        actual: invoice.invoiceNumber,
        varianceAmount: total ? toMoneyString(total.negated()) : null,
        evidence: [
          { doc: "INVOICE", field: "invoice_number" },
          { doc: "INVOICE", field: "invoice_total" },
        ],
      });
      break;
    }
  }

  // ------------------------------------------------------------ 4. delivery proof
  if (!bol) {
    add("MISSING_BOL", "BLOCKING", "No Bill of Lading / goods receipt has been received for this PO.");
  } else if (policy.requireReceiverSignature && bol.receiverSignature !== true) {
    add(
      "MISSING_RECEIVER_SIGNATURE",
      "BLOCKING",
      bol.receiverSignature === false
        ? "The Bill of Lading is not signed by the receiver."
        : "The receiver signature on the Bill of Lading could not be confirmed.",
      { evidence: [{ doc: "BOL", field: "receiver_signature" }] },
    );
  }

  // ------------------------------------------------------------ 5. line-level 3-way match
  const poBySku = new Map((po?.lines ?? []).map((l) => [normaliseSku(l.sku), l]));
  const bolBySku = new Map<string, { index: number; received: Decimal | null; shipped: Decimal | null; note: string | null }>();
  bol?.lines.forEach((l, index) => {
    if (!l.sku) return;
    const key = normaliseSku(l.sku);
    const existing = bolBySku.get(key);
    const received = dec(l.receivedQty);
    if (existing) {
      existing.received = existing.received && received ? existing.received.plus(received) : null;
      existing.note = [existing.note, l.note].filter(Boolean).join("; ") || null;
    } else {
      bolBySku.set(key, { index, received, shipped: dec(l.shippedQty), note: l.note });
    }
  });

  // Group invoice lines by SKU: quantity checks are cumulative per SKU, price checks per line.
  const groups = new Map<string, number[]>();
  invoice.lines.forEach((line, i) => {
    const key = line.sku ? normaliseSku(line.sku) : `__unreadable_${i}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });

  const lines: ThreeWayLine[] = [];
  const billedAmounts: Decimal[] = [];
  const payableAmounts: Decimal[] = [];

  for (const line of invoice.lines) {
    if (line.alteredByHand) {
      add(
        "INVOICE_ALTERED_BY_HAND",
        "BLOCKING",
        `Line ${line.lineNo}${line.sku ? ` ${line.sku}` : ""}: values were altered by hand` +
          (line.printedQty && line.billedQty ? ` (printed ${formatQty(line.printedQty)}, written ${formatQty(line.billedQty)})` : "") +
          ". Request a corrected invoice from the vendor or confirm the change.",
        { lineNo: line.lineNo, sku: line.sku, evidence: [{ doc: "INVOICE", field: `line_items[${invoice.lines.indexOf(line)}].billed_qty` }] },
      );
    }
  }

  for (const [key, indices] of groups) {
    const first = invoice.lines[indices[0]!]!;
    const label = `Line ${first.lineNo}${first.sku ? ` ${first.sku}` : ""}`;
    const poLine = poBySku.get(key) ?? null;
    const bolLine = bolBySku.get(key) ?? null;

    const billed = indices.map((i) => dec(invoice.lines[i]!.billedQty));
    const prices = indices.map((i) => dec(invoice.lines[i]!.unitPrice));
    if (billed.some((b) => b === null) || prices.some((p) => p === null)) {
      // Unreadable numbers are already a BLOCKING EXTRACTION_INCOMPLETE; nothing is payable here.
      lines.push(emptyLine(first.sku ?? "(unreadable)", first.description, indices[0]!, poLine, bolLine));
      continue;
    }
    const billedQty = sum(billed as Decimal[]);
    const lineAmounts = indices.map((i, k) => (billed[k] as Decimal).times(prices[k] as Decimal));
    billedAmounts.push(...lineAmounts);
    const invoicePrice = prices[0] as Decimal; // display price (lines for one SKU normally share it)

    // Arithmetic on each printed line amount.
    indices.forEach((i, k) => {
      const printed = dec(invoice.lines[i]!.lineAmount);
      if (printed && printed.minus(lineAmounts[k]!).abs().gt(tol)) {
        add(
          "MATH_LINE_MISMATCH",
          "BLOCKING",
          `${label}: ${formatQty(billed[k]!)} × ${money(prices[k]!)} = ${money(lineAmounts[k]!)}, but the line amount printed is ${money(printed)}.`,
          {
            lineNo: invoice.lines[i]!.lineNo,
            sku: first.sku,
            expected: toMoneyString(lineAmounts[k]!),
            actual: toMoneyString(printed),
            varianceAmount: toMoneyString(lineAmounts[k]!.minus(printed)),
            evidence: [{ doc: "INVOICE", field: `line_items[${i}].line_amount` }],
          },
        );
      }
    });

    if (!poLine) {
      add("UNORDERED_ITEM", "BLOCKING", `${label}: not on the purchase order${po ? ` ${po.poNumber}` : ""}. Billed ${money(sum(lineAmounts))}.`, {
        lineNo: first.lineNo,
        sku: first.sku,
        actual: formatQty(billedQty),
        varianceAmount: toMoneyString(sum(lineAmounts).negated()),
        evidence: [{ doc: "INVOICE", field: `line_items[${indices[0]}].sku` }],
      });
      lines.push({
        ...emptyLine(first.sku ?? "", first.description, indices[0]!, null, bolLine),
        billedQty: formatQty(billedQty),
        invoiceUnitPrice: invoicePrice.toString(),
        billedAmount: toMoneyString(sum(lineAmounts)),
        status: "VARIANCE",
      });
      continue;
    }

    const ordered = D(poLine.orderedQty);
    const poPrice = D(poLine.unitPrice);
    let lineStatus: ThreeWayLine["status"] = "OK";
    const bolEvidence = bolLine ? [{ doc: "BOL" as const, field: `line_items[${bolLine.index}].received_qty` }] : [];
    const invEvidence = { doc: "INVOICE" as const, field: `line_items[${indices[0]}].billed_qty` };

    // Received quantity from the BOL (handwritten adjustments are already applied by extraction).
    let received: Decimal | null = null;
    if (bol) {
      if (!bolLine) {
        add("NOT_ON_BOL", "BLOCKING", `${label}: billed ${formatQty(billedQty)} units, but the item does not appear on the Bill of Lading.`, {
          lineNo: first.lineNo,
          sku: first.sku,
          expected: "0",
          actual: formatQty(billedQty),
          varianceAmount: toMoneyString(billedQty.times(invoicePrice).negated()),
          evidence: [invEvidence],
        });
        received = ZERO;
        lineStatus = "VARIANCE";
      } else {
        received = bolLine.received; // null => unreadable, already BLOCKING via quality gate
      }
    }

    if (received !== null && billedQty.gt(received)) {
      const over = billedQty.minus(received);
      const source = bolLine?.note ? `BOL handwritten note confirms ${formatQty(received)} received ("${bolLine.note}")` : `BOL shows ${formatQty(received)} received`;
      add(
        "QTY_EXCEEDS_RECEIVED",
        "BLOCKING",
        `${label}: Billed for ${formatQty(billedQty)} units, ${source}. Variance: ${money(over.times(invoicePrice).negated())}`,
        {
          lineNo: first.lineNo,
          sku: first.sku,
          expected: formatQty(received),
          actual: formatQty(billedQty),
          varianceAmount: toMoneyString(over.times(invoicePrice).negated()),
          evidence: [invEvidence, ...bolEvidence],
        },
      );
      lineStatus = "VARIANCE";
    } else if (received !== null && billedQty.lt(received)) {
      add("QTY_BELOW_RECEIVED", "INFO", `${label}: billed ${formatQty(billedQty)} of ${formatQty(received)} received (partial billing).`, {
        lineNo: first.lineNo,
        sku: first.sku,
        expected: formatQty(received),
        actual: formatQty(billedQty),
        evidence: [invEvidence, ...bolEvidence],
      });
      if (lineStatus === "OK") lineStatus = "INFO";
    }

    if (billedQty.gt(ordered)) {
      const over = billedQty.minus(ordered);
      add(
        "QTY_EXCEEDS_ORDERED",
        "BLOCKING",
        `${label}: Billed for ${formatQty(billedQty)} units, PO ordered ${formatQty(ordered)}. Variance: ${money(over.times(invoicePrice).negated())}`,
        {
          lineNo: first.lineNo,
          sku: first.sku,
          expected: formatQty(ordered),
          actual: formatQty(billedQty),
          varianceAmount: toMoneyString(over.times(invoicePrice).negated()),
          evidence: [invEvidence, { doc: "PO", field: `lines[${poLine.lineNo}].ordered_qty` }],
        },
      );
      lineStatus = "VARIANCE";
    }

    // Price tolerance, per invoice line.
    let payPriceOverride: Decimal | null = null;
    let pctDiff: Decimal | null = null;
    indices.forEach((i, k) => {
      const price = prices[k] as Decimal;
      const pct = poPrice.isZero() ? (price.isZero() ? ZERO : D(1)) : price.minus(poPrice).div(poPrice);
      pctDiff ??= pct;
      const priceEvidence = [
        { doc: "INVOICE" as const, field: `line_items[${i}].unit_price` },
        { doc: "PO" as const, field: `lines[${poLine.lineNo}].agreed_unit_price` },
      ];
      if (pct.gt(priceTol)) {
        const qtyForVariance = received !== null ? Decimal.min(billed[k]!, received, ordered) : Decimal.min(billed[k]!, ordered);
        const variance = price.minus(poPrice).times(qtyForVariance).negated();
        add(
          "PRICE_OVER_TOLERANCE",
          "BLOCKING",
          `${label}: Unit price ${money(price)} is ${pct.times(100).toFixed(1)}% above the PO price ${money(poPrice)} (tolerance ${priceTol.times(100).toString()}%). Variance: ${money(variance)}`,
          {
            lineNo: invoice.lines[i]!.lineNo,
            sku: first.sku,
            expected: poPrice.toString(),
            actual: price.toString(),
            varianceAmount: toMoneyString(variance),
            evidence: priceEvidence,
          },
        );
        payPriceOverride = poPrice;
        lineStatus = "VARIANCE";
      } else if (pct.gt(0)) {
        add("PRICE_WITHIN_TOLERANCE", "INFO", `${label}: unit price ${money(price)} is ${pct.times(100).toFixed(2)}% above PO (${money(poPrice)}), within tolerance.`, {
          lineNo: invoice.lines[i]!.lineNo,
          sku: first.sku,
          expected: poPrice.toString(),
          actual: price.toString(),
          evidence: priceEvidence,
        });
        if (lineStatus === "OK") lineStatus = "INFO";
      } else if (pct.lt(0)) {
        add("PRICE_BELOW_PO", "INFO", `${label}: unit price ${money(price)} is below the PO price ${money(poPrice)}.`, {
          lineNo: invoice.lines[i]!.lineNo,
          sku: first.sku,
          expected: poPrice.toString(),
          actual: price.toString(),
          evidence: priceEvidence,
        });
        if (lineStatus === "OK") lineStatus = "INFO";
      }
    });

    // Payable: never more than billed, received or ordered; never above tolerated price.
    const payableQty = Decimal.max(ZERO, received !== null ? Decimal.min(billedQty, received, ordered) : Decimal.min(billedQty, ordered));
    const payPrice: Decimal = payPriceOverride ?? invoicePrice;
    const payable = cents(payableQty.times(payPrice));
    payableAmounts.push(payable);

    lines.push({
      sku: poLine.sku,
      description: poLine.description,
      poLineNo: poLine.lineNo,
      invoiceLineIndex: indices[0]!,
      bolLineIndex: bolLine?.index ?? null,
      orderedQty: formatQty(ordered),
      receivedQty: received === null ? null : formatQty(received),
      billedQty: formatQty(billedQty),
      poUnitPrice: poPrice.toString(),
      invoiceUnitPrice: invoicePrice.toString(),
      pricePctDiff: pctDiff === null ? null : (pctDiff as Decimal).times(100).toFixed(2),
      billedAmount: toMoneyString(sum(lineAmounts)),
      payableQty: formatQty(payableQty),
      payableAmount: toMoneyString(payable),
      status: lineStatus,
    });
  }

  // PO lines that were received but not billed (informational: partial invoice).
  for (const poLine of po?.lines ?? []) {
    const key = normaliseSku(poLine.sku);
    if (groups.has(key)) continue;
    const bolLine = bolBySku.get(key);
    lines.push({
      ...emptyLine(poLine.sku, poLine.description, null, poLine, bolLine ?? null),
      status: "INFO",
    });
  }

  // ------------------------------------------------------------ 6. invoice arithmetic
  const linesSubtotal = sum(billedAmounts);
  const tax = dec(invoice.tax) ?? ZERO;
  const freight = dec(invoice.freight) ?? ZERO;
  const subtotal = dec(invoice.subtotal);
  if (subtotal && subtotal.minus(linesSubtotal).abs().gt(tol)) {
    add(
      "MATH_SUBTOTAL_MISMATCH",
      "BLOCKING",
      `Line items add up to ${money(linesSubtotal)}, but the invoice subtotal is ${money(subtotal)}.`,
      {
        expected: toMoneyString(linesSubtotal),
        actual: toMoneyString(subtotal),
        varianceAmount: toMoneyString(linesSubtotal.minus(subtotal)),
        evidence: [{ doc: "INVOICE", field: "subtotal" }],
      },
    );
  }
  const computedTotal = cents(linesSubtotal.plus(tax).plus(freight));
  if (total && total.minus(computedTotal).abs().gt(tol)) {
    add(
      "MATH_TOTAL_MISMATCH",
      "BLOCKING",
      `Σ(qty × unit price) ${money(linesSubtotal)} + tax ${money(tax)} + freight ${money(freight)} = ${money(computedTotal)}, but the invoice total is ${money(total)}. Variance: ${money(computedTotal.minus(total))}`,
      {
        expected: toMoneyString(computedTotal),
        actual: toMoneyString(total),
        varianceAmount: toMoneyString(computedTotal.minus(total)),
        evidence: [{ doc: "INVOICE", field: "invoice_total" }],
      },
    );
  }

  // ------------------------------------------------------------ 7. freight
  const allowance = po ? D(po.freightAllowance) : ZERO;
  if (freight.gt(allowance.plus(tol))) {
    add(
      "FREIGHT_OVER_ALLOWANCE",
      "BLOCKING",
      `Freight ${money(freight)} exceeds the PO freight allowance of ${money(allowance)}. Variance: ${money(allowance.minus(freight))}`,
      {
        expected: toMoneyString(allowance),
        actual: toMoneyString(freight),
        varianceAmount: toMoneyString(allowance.minus(freight)),
        evidence: [{ doc: "INVOICE", field: "freight_charges" }],
      },
    );
  }

  // ------------------------------------------------------------ 8. recommended payable
  const payableSubtotal = sum(payableAmounts);
  const payableTax = linesSubtotal.gt(0) ? cents(tax.times(payableSubtotal).div(linesSubtotal)) : ZERO;
  const payableFreight = Decimal.min(freight, allowance);
  let recommended = cents(payableSubtotal.plus(payableTax).plus(payableFreight));
  if (out.some((d) => VOIDING.includes(d.code))) recommended = ZERO;
  const invoiceTotal = total ?? computedTotal;
  const variance = cents(recommended.minus(invoiceTotal));

  let status: MatchResult["status"] = out.some((d) => d.severity === "BLOCKING") ? "EXCEPTION" : "MATCHED";
  // Invariant: an auto-approved invoice is paid exactly as billed. Anything else needs a human.
  if (status === "MATCHED" && variance.abs().gt(tol)) {
    add("MATH_TOTAL_MISMATCH", "BLOCKING", `Recommended payable ${money(recommended)} differs from the invoice total ${money(invoiceTotal)}.`, {
      expected: toMoneyString(recommended),
      actual: toMoneyString(invoiceTotal),
      varianceAmount: toMoneyString(variance),
    });
    status = "EXCEPTION";
  }

  const blocking = out.filter((d) => d.severity === "BLOCKING");
  const summary =
    status === "MATCHED"
      ? `All 3-way checks passed: ${groups.size} line(s) match PO pricing and BOL receipts; invoice total ${money(invoiceTotal)} approved.`
      : `${blocking.length} blocking discrepanc${blocking.length === 1 ? "y" : "ies"} (${[...new Set(blocking.map((d) => d.code))].join(", ")}). ` +
        `Invoice total ${money(invoiceTotal)}, recommended payable ${money(recommended)} (variance ${money(variance)}).`;

  // Most severe first, then by line.
  const rank: Record<Severity, number> = { BLOCKING: 0, WARNING: 1, INFO: 2 };
  out.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.lineNo ?? 0) - (b.lineNo ?? 0));

  return {
    status,
    discrepancies: out,
    lines,
    totals: {
      currency,
      invoiceTotal: total ? toMoneyString(total) : null,
      computedInvoiceTotal: toMoneyString(computedTotal),
      recommendedPayable: toMoneyString(recommended),
      variance: toMoneyString(variance),
    },
    summary,
    policy,
  };
}

function emptyLine(
  sku: string,
  description: string,
  invoiceLineIndex: number | null,
  poLine: PurchaseOrder["lines"][number] | null,
  bolLine: { index: number; received: Decimal | null } | null,
): ThreeWayLine {
  return {
    sku,
    description: poLine?.description ?? description,
    poLineNo: poLine?.lineNo ?? null,
    invoiceLineIndex,
    bolLineIndex: bolLine?.index ?? null,
    orderedQty: poLine ? formatQty(poLine.orderedQty) : null,
    receivedQty: bolLine?.received ? formatQty(bolLine.received) : null,
    billedQty: null,
    poUnitPrice: poLine ? D(poLine.unitPrice).toString() : null,
    invoiceUnitPrice: null,
    pricePctDiff: null,
    billedAmount: null,
    payableQty: "0",
    payableAmount: "0.00",
    status: "VARIANCE",
  };
}
