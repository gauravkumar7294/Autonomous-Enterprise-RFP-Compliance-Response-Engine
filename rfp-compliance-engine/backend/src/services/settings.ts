import { z } from "zod";
import { query } from "../core/database.js";

/** Workspace automation settings, editable by admins in the dashboard. */
export const AutomationSettings = z.object({
  /** Re-draft rows awaiting review whenever a knowledge document finishes indexing. */
  auto_redraft_on_kb_update: z.boolean().default(true),
  /** Let the AI fill title / type / dates / summary for uploads that leave them blank. */
  auto_tag_documents: z.boolean().default(true),
  /** Write the completed workbook automatically once nothing awaits review. */
  auto_export_on_complete: z.boolean().default(true),
  /** Generate AI insights automatically when drafting finishes. */
  auto_insights: z.boolean().default(true),
  /** Save every human-approved answer to the answer library for reuse. */
  auto_capture_library: z.boolean().default(true),
  /** Library answers older than this many days are flagged for re-review. */
  library_review_days: z.number().int().min(30).max(730).default(180),
  /** Daily watchdog flags documents expiring within this many days (0 = off). */
  expiry_alert_days: z.number().int().min(0).max(365).default(30),
});
export type AutomationSettings = z.infer<typeof AutomationSettings>;

const KEY = "automation";

export async function getSettings(): Promise<AutomationSettings> {
  const [row] = await query<{ value: unknown }>("SELECT value FROM app_settings WHERE key=$1", [KEY]);
  return AutomationSettings.parse(row?.value ?? {});
}

export async function updateSettings(patch: Partial<AutomationSettings>, actor: string): Promise<AutomationSettings> {
  const next = AutomationSettings.parse({ ...(await getSettings()), ...patch });
  await query(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1,$2,$3,now())
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`,
    [KEY, JSON.stringify(next), actor],
  );
  return next;
}
