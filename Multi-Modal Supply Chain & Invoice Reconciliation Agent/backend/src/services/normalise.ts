/** Identifier normalisation shared by the reconciler, the duplicate check and the extractors. */

/** "sku 902", "SKU-902", "sku_902" -> "SKU902". */
export const normaliseSku = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** "PO 2026-0012", "po#2026/0012", "2026-0012" -> "20260012" (the "PO" prefix is optional on paper). */
export const normalisePo = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^PO(?=\d)/, "");

/** SQL twin of normalisePo, for WHERE clauses: pass the column expression. */
export const sqlNormalisePo = (column: string) =>
  `regexp_replace(regexp_replace(upper(${column}), '[^A-Z0-9]', '', 'g'), '^PO([0-9])', '\\1')`;

/**
 * "INV-00123", "Invoice No. 123", "inv123" -> "123"; "NW-004512" -> "NW4512". Vendors reprint
 * invoices with different prefixes and zero padding; a duplicate must still be caught.
 */
export function normaliseInvoiceNumber(s: string): string {
  let v = s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  v = v.replace(/^(INVOICE|INV)(NO|NUM|NUMBER)?/, "");
  v = v.replace(/^0+(?=\d)/, "").replace(/(?<=[A-Z])0+(?=\d)/g, "");
  return v;
}

const LEGAL_SUFFIXES = /\b(inc|llc|ltd|limited|co|corp|corporation|company|gmbh|plc|lp|llp|sa|ag|pvt)\b/g;

/** "Acme Industrial Supply, Inc." -> "acme industrial supply". */
export const normaliseCompany = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(LEGAL_SUFFIXES, " ")
    .replace(/\s+/g, " ")
    .trim();

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

/** Company names match if equal after normalisation, or one contains the other (≥ 6 chars). */
export function companyMatches(candidate: string, names: string[]): boolean {
  const c = normaliseCompany(candidate);
  if (!c) return false;
  return names.some((n) => {
    const m = normaliseCompany(n);
    if (!m) return false;
    if (c === m) return true;
    const [short, long] = c.length < m.length ? [c, m] : [m, c];
    return short.length >= 6 && long.includes(short);
  });
}
