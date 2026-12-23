/**
 * SOP-REFUND-001 as code. The policy guard re-computes entitlement deterministically, so a refund
 * the model over-states (or is talked into by a ticket) is capped by arithmetic, not by the prompt.
 */

/** 10% of the charge per started hour of downtime beyond the first hour, capped at 100%. */
export function outageCreditPercent(downtimeMinutes: number, minDowntimeMinutes = 120): number {
  if (downtimeMinutes < minDowntimeMinutes) return 0;
  const startedHoursBeyondFirst = Math.ceil(Math.max(0, downtimeMinutes - 60) / 60);
  return Math.min(100, startedHoursBeyondFirst * 10);
}

export function computeOutageCredit(chargeCents: number, downtimeMinutes: number, minDowntimeMinutes = 120): number {
  return Math.round((chargeCents * outageCreditPercent(downtimeMinutes, minDowntimeMinutes)) / 100);
}

export const formatCents = (cents: number, currency = "usd") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
