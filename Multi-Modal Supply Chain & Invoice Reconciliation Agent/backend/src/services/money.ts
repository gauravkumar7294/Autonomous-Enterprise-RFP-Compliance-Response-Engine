import { Decimal } from "decimal.js";

// Financial math is done in base-10 decimals, never in binary floats.
Decimal.set({ precision: 34, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };
export const D = (v: Decimal.Value) => new Decimal(v);
export const ZERO = new Decimal(0);

export const sum = (values: Decimal[]) => values.reduce((a, b) => a.plus(b), ZERO);
export const cents = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
export const toMoneyString = (v: Decimal) => cents(v).toFixed(2);

/** Accepts numbers or strings like "$1,234.50", "USD 12", "-3.10" or "(12.00)" (negative). */
export function parseAmount(raw: unknown): Decimal | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? new Decimal(String(raw)) : null;
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || s.startsWith("-");
  s = s.replace(/[()\s$€£,]/g, "").replace(/^-/, "").replace(/^[A-Z]{3}/i, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const d = new Decimal(s);
  return negative ? d.negated() : d;
}

export function formatMoney(v: Decimal.Value, currency = "USD"): string {
  const d = cents(new Decimal(v));
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(d.toNumber());
  } catch {
    return `${d.toFixed(2)} ${currency}`;
  }
}

export const formatQty = (v: Decimal.Value) => new Decimal(v).toDecimalPlaces(3).toString();
