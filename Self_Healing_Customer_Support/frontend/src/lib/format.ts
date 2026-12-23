export function cents(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return (n / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "—";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function time(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString() : "—";
}

export const humanize = (s: string | null | undefined) => (s ? s.replace(/[_.]/g, " ") : "—");

export function json(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

export const ACTION_LABEL: Record<string, string> = {
  issue_prorated_refund: "Issue prorated refund",
  sync_crm_account_tier: "Sync CRM account tier",
  send_password_reset: "Send password reset",
  reset_api_key: "Rotate API key",
  tag_ticket: "Tag ticket",
  escalate_to_engineering: "Escalate to engineering",
  escalate_to_human: "Escalate to a human team",
  no_action: "Reply only",
};
