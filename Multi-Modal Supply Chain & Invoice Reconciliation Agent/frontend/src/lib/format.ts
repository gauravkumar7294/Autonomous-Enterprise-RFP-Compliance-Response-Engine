export function money(value: string | number | null | undefined, currency = "USD"): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

/** Signed money: "+$12.00" / "−$480.00" / "$0.00". */
export function signedMoney(value: string | number | null | undefined, currency = "USD"): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return money(0, currency);
  return `${n > 0 ? "+" : "−"}${money(Math.abs(n), currency)}`;
}

export function qty(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 3 }) : String(value);
}

export function when(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

export const humanCode = (code: string) =>
  code
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase())
    .replace(/\bbol\b/i, "BOL")
    .replace(/\bpo\b/i, "PO");

/** Reads a field node ({value, confidence, ...}) at a path like "line_items[2].billed_qty". */
export function fieldAt(data: unknown, path: string): { value: unknown; confidence?: number } | null {
  let node: unknown = data;
  for (const part of path.split(".")) {
    const m = /^([^[]+)(?:\[(\d+)\])?$/.exec(part);
    if (!m || node === null || typeof node !== "object") return null;
    node = (node as Record<string, unknown>)[m[1]!];
    if (m[2] !== undefined) node = Array.isArray(node) ? node[Number(m[2])] : undefined;
  }
  if (node && typeof node === "object" && "value" in node) return node as { value: unknown; confidence?: number };
  if (node && typeof node === "object" && "present" in node) {
    const s = node as { present: boolean; confidence?: number };
    return { value: s.present ? "signed" : "not signed", confidence: s.confidence };
  }
  return null;
}

/** A highlight target matches a box key exactly or as a prefix ("line_items[1]" covers its cells). */
export const keyMatches = (key: string, field: string) => key === field || key.startsWith(`${field}.`) || key.startsWith(`${field}[`);
