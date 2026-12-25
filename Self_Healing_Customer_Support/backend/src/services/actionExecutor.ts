/**
 * Executes an action that has cleared the policy guard (and, for HIGH risk, a human approval):
 * the write tool first, then the customer reply. Both carry idempotency keys derived from the
 * approval id, so a retried execution cannot double-refund or double-post.
 */
import type { TenantScope } from "../core/security.js";
import type { Providers } from "../providers/index.js";
import { ProviderError } from "../providers/http.js";
import type { ProposedAction } from "../schemas/diagnostics.js";
import { executeWrite, postCustomerReply, type WriteResult } from "../tools/writeTools.js";
import { actionsExecuted } from "../core/metrics.js";

export type ExecutionInput = {
  action: ProposedAction;
  scope: TenantScope;
  providers: Providers;
  externalTicketId: string;
  idempotencyKey: string;
  reply: string | null;
};

export type ExecutionOutcome =
  | { ok: true; result: WriteResult; replyPosted: boolean; replyError?: string }
  | { ok: false; error: string; code: string };

export async function executeAction(input: ExecutionInput): Promise<ExecutionOutcome> {
  const ctx = { scope: input.scope, providers: input.providers, externalTicketId: input.externalTicketId, idempotencyKey: input.idempotencyKey };
  let result: WriteResult;
  try {
    result = await executeWrite(input.action, ctx);
    actionsExecuted.inc({ action: input.action.type, result: "ok" });
  } catch (err) {
    actionsExecuted.inc({ action: input.action.type, result: "failed" });
    const code = err instanceof ProviderError ? `${err.provider}:${err.code}` : "execution_error";
    return { ok: false, error: err instanceof Error ? err.message : String(err), code };
  }
  if (!input.reply) return { ok: true, result, replyPosted: false };
  try {
    // Escalations stay open for the next team; everything else resolves the ticket.
    const solve = !["escalate_to_engineering", "escalate_to_human"].includes(input.action.type);
    await postCustomerReply(ctx, input.reply, solve);
    return { ok: true, result, replyPosted: true };
  } catch (err) {
    // The mutation succeeded; a failed reply is reported, not rolled back.
    return { ok: true, result, replyPosted: false, replyError: err instanceof Error ? err.message : String(err) };
  }
}
