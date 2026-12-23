/**
 * State-mutating tools. These are NEVER in the model's tool list: only the action executor calls
 * them, after the policy guard and (for HIGH risk) a human approval. Every call carries an
 * idempotency key derived from the approval id, so retries and double clicks are harmless.
 */
import type { TenantScope } from "../core/security.js";
import type { Providers } from "../providers/index.js";
import type { ProposedAction } from "../schemas/diagnostics.js";

export type WriteContext = {
  scope: TenantScope;
  providers: Providers;
  externalTicketId: string;
  idempotencyKey: string;
};

export type WriteResult = { summary: string; details: Record<string, unknown> };

export async function executeWrite(action: ProposedAction, ctx: WriteContext): Promise<WriteResult> {
  const { billing, internal, ticketing } = ctx.providers;
  const key = ctx.idempotencyKey;
  switch (action.type) {
    case "issue_prorated_refund": {
      const refund = await billing.createRefund(
        {
          charge: action.charge_id,
          amount: action.amount_cents,
          metadata: { source: "support-copilot", ticket_id: ctx.externalTicketId, reason: action.reason, incident_id: action.incident_id ?? "" },
        },
        `${key}:refund`,
      );
      return { summary: `Refunded ${action.amount_cents} cents on ${action.charge_id}`, details: { refund_id: refund.id, amount: refund.amount, status: refund.status } };
    }
    case "sync_crm_account_tier": {
      const acc = await internal.updateAccountPlan(ctx.scope.crmAccountId, action.plan, `${key}:crm`);
      return { summary: `CRM plan set to ${acc.plan}`, details: { crm_account_id: acc.id, plan: acc.plan } };
    }
    case "send_password_reset": {
      const reset = await internal.sendPasswordReset(ctx.scope.customerId, `${key}:pwreset`);
      return { summary: "Password reset email sent to the address on file", details: { reset_id: reset.id } };
    }
    case "reset_api_key": {
      const r = await internal.rotateApiKey(action.api_key_id, `${key}:apikey`);
      return { summary: `API key ${r.revoked} revoked; replacement ${r.replacement.prefix}… issued`, details: { revoked: r.revoked, replacement_id: r.replacement.id } };
    }
    case "tag_ticket": {
      await ticketing.updateTicket(ctx.externalTicketId, { additional_tags: action.tags }, `${key}:tags`);
      return { summary: `Tagged ticket: ${action.tags.join(", ")}`, details: { tags: action.tags } };
    }
    case "escalate_to_engineering": {
      const tags = ["eng-escalation", ...(action.issue_ref ? [action.issue_ref.toLowerCase()] : [])];
      await ticketing.updateTicket(
        ctx.externalTicketId,
        { comment: { body: `[Copilot] Escalated to engineering${action.issue_ref ? ` (${action.issue_ref})` : ""}: ${action.summary}`, public: false }, additional_tags: tags, status: "pending" },
        `${key}:escalate`,
      );
      return { summary: `Escalated to engineering${action.issue_ref ? ` (${action.issue_ref})` : ""}`, details: { tags } };
    }
    case "escalate_to_human": {
      const tags = [`escalated-${action.team}`];
      await ticketing.updateTicket(
        ctx.externalTicketId,
        { comment: { body: `[Copilot] Escalated to ${action.team}: ${action.reason}`, public: false }, additional_tags: tags, status: "open" },
        `${key}:escalate`,
      );
      return { summary: `Escalated to ${action.team}`, details: { tags } };
    }
    case "no_action":
      return { summary: "No account change needed", details: {} };
  }
}

/** Posts the (possibly operator-edited) customer reply on the ticket. */
export async function postCustomerReply(ctx: WriteContext, body: string, solve: boolean): Promise<void> {
  await ctx.providers.ticketing.updateTicket(
    ctx.externalTicketId,
    { comment: { body, public: true }, ...(solve ? { status: "solved" as const } : {}) },
    `${ctx.idempotencyKey}:reply`,
  );
}
