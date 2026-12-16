import { query } from "../core/database.js";

export async function audit(
  entity: string,
  entityId: string,
  action: string,
  payload: Record<string, unknown> = {},
  actor = "system",
) {
  await query(
    "INSERT INTO audit_log (entity, entity_id, action, actor, payload) VALUES ($1,$2,$3,$4,$5)",
    [entity, entityId, action, actor, JSON.stringify(payload)],
  );
}
