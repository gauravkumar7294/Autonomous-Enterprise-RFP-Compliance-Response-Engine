"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api, ApiError, type Approval, type GuardVerdict, type ReplyQaOutput } from "@/lib/api";
import { ACTION_LABEL, cents, humanize, json, time } from "@/lib/format";
import { ApprovalBadge, Badge, Button, Card, DecisionBadge, RiskBadge } from "./ui";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 py-1 text-sm">
      <dt className="w-36 shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 flex-1">{children}</dd>
    </div>
  );
}

/** Before → after view of what the action changes in Stripe / the CRM / identity. */
function ChangeDiff({ approval }: { approval: Approval }) {
  const a = approval.action_payload;
  const c = approval.guard_verdict?.computed ?? {};
  switch (a.type) {
    case "sync_crm_account_tier":
      return (
        <dl>
          <Row label="CRM plan">
            <span className="rounded bg-crit-soft px-1.5 py-0.5 font-mono text-crit line-through">{String(c.crm_plan_before ?? "?")}</span>
            <span className="mx-2 text-muted">→</span>
            <span className="rounded bg-good-soft px-1.5 py-0.5 font-mono text-good">{String(a.plan)}</span>
          </Row>
          <Row label="Stripe (source of truth)">
            <span className="font-mono">{String(c.stripe_plan ?? "?")}</span>
          </Row>
        </dl>
      );
    case "issue_prorated_refund":
      return (
        <dl>
          <Row label="Charge">
            <code className="text-xs">{String(a.charge_id)}</code> · {cents(c.charge_amount_cents)} (refundable {cents(c.refundable_cents)})
          </Row>
          <Row label="Refund">
            <span className="font-semibold">{cents(a.amount_cents)}</span> · {humanize(String(a.reason))}
          </Row>
          {c.incident_id != null && (
            <Row label="Incident">
              <code className="text-xs">{String(c.incident_id)}</code> · {String(c.downtime_minutes ?? "?")} min downtime
            </Row>
          )}
          {c.entitlement_cents != null && (
            <Row label="SOP entitlement">
              {cents(c.entitlement_cents)} <span className="text-muted">(SOP-REFUND-001: 10%/started hour after the first, max $100)</span>
            </Row>
          )}
        </dl>
      );
    case "reset_api_key":
      return (
        <dl>
          <Row label="API key">
            <code className="text-xs">{String(a.api_key_id)}</code> → revoked, new key issued to the account owner
          </Row>
        </dl>
      );
    case "send_password_reset":
      return <p className="text-sm">Emails a password-reset link to the account&apos;s verified address (rate-limited).</p>;
    case "tag_ticket":
      return (
        <div className="flex flex-wrap gap-1">
          {((a.tags as string[]) ?? []).map((t) => (
            <Badge key={t}>{t}</Badge>
          ))}
        </div>
      );
    case "escalate_to_engineering":
      return (
        <dl>
          <Row label="Issue">{a.issue_ref ? <code className="text-xs">{String(a.issue_ref)}</code> : "new"}</Row>
          <Row label="Summary">{String(a.summary)}</Row>
        </dl>
      );
    case "escalate_to_human":
      return (
        <dl>
          <Row label="Team">{humanize(String(a.team))}</Row>
          <Row label="Reason">{String(a.reason)}</Row>
        </dl>
      );
    case "no_action":
      return (
        <p className="text-sm text-ink-2">
          {a.follows ? "The LOW-risk action already ran automatically. Review and send the customer reply." : "No system change. Review and send the customer reply."}
        </p>
      );
    default:
      return <pre className="overflow-auto rounded bg-sunken p-2 text-xs">{json(a)}</pre>;
  }
}

function GuardPanel({ verdict }: { verdict: GuardVerdict }) {
  if (!verdict.violations.length && !verdict.warnings.length) {
    return <p className="text-xs text-good">✓ Policy guard: all checks passed against live billing / CRM data.</p>;
  }
  return (
    <div className="space-y-1.5">
      {verdict.violations.map((v) => (
        <div key={v.rule + v.message} className="rounded-md bg-crit-soft px-2.5 py-1.5 text-xs text-crit">
          <code className="font-semibold">{v.rule}</code> — {v.message}
        </div>
      ))}
      {verdict.warnings.map((w) => (
        <div key={w} className="rounded-md bg-warn-soft px-2.5 py-1.5 text-xs text-warn">
          {w}
        </div>
      ))}
    </div>
  );
}

export function ActionApprovalCard({ approval, onDone, qa }: { approval: Approval; onDone: () => void; qa?: ReplyQaOutput | null }) {
  const pending = approval.status === "PENDING";
  const isRefund = approval.action_payload.type === "issue_prorated_refund";
  const proposedAmount = isRefund ? Number(approval.action_payload.amount_cents) : 0;
  const blocked = approval.guard_verdict?.decision === "BLOCKED";

  const [reply, setReply] = useState(approval.final_reply ?? approval.reply_draft);
  const [amount, setAmount] = useState((proposedAmount / 100).toFixed(2));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<{ message: string; verdict?: GuardVerdict } | null>(null);

  useEffect(() => {
    setReply(approval.final_reply ?? approval.reply_draft);
    setAmount((proposedAmount / 100).toFixed(2));
    setError(null);
  }, [approval.id, approval.final_reply, approval.reply_draft, proposedAmount]);

  const amountCents = Math.round(Number(amount) * 100);
  const amountInvalid = isRefund && (!Number.isFinite(amountCents) || amountCents <= 0 || amountCents > proposedAmount);

  async function onApprove() {
    setBusy("approve");
    setError(null);
    try {
      await api.approve(approval.id, {
        reply: reply !== approval.reply_draft ? reply : undefined,
        amount_cents: isRefund && amountCents !== proposedAmount ? amountCents : undefined,
      });
      onDone();
    } catch (e) {
      if (e instanceof ApiError) setError({ message: e.message, verdict: e.body.error === "guard_blocked" ? (e.body.details as GuardVerdict) : undefined });
      else setError({ message: String(e) });
    } finally {
      setBusy(null);
    }
  }

  async function onReject() {
    setBusy("reject");
    setError(null);
    try {
      await api.reject(approval.id, note || undefined);
      onDone();
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  const primaryLabel = approval.action_payload.type === "no_action" ? "Send reply" : "Approve & Execute";

  return (
    <Card
      className={pending ? "ring-2 ring-warn/30" : ""}
      title={ACTION_LABEL[approval.action_type] ?? approval.action_type}
      actions={
        <>
          <RiskBadge risk={approval.risk_level} />
          {approval.guard_verdict && <DecisionBadge decision={approval.guard_verdict.decision} />}
          <ApprovalBadge status={approval.status} />
        </>
      }
    >
      <ChangeDiff approval={approval} />
      <div className="mt-3">{approval.guard_verdict && <GuardPanel verdict={approval.guard_verdict} />}</div>

      {pending ? (
        <div className="mt-4 space-y-3">
          {isRefund && (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Refund amount (USD, may only be lowered)</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={(proposedAmount / 100).toFixed(2)}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={`w-40 rounded-lg border px-2.5 py-1.5 font-mono text-sm ${amountInvalid ? "border-crit" : "border-line-strong"}`}
              />
            </label>
          )}
          {qa && (
            <div className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs ${qa.verdict === "send" ? "bg-good-soft text-good" : qa.verdict === "revise" ? "bg-warn-soft text-warn" : "bg-crit-soft text-crit"}`}>
              <span className="font-semibold">Reply QA {qa.score}/100</span>
              <span>· {qa.verdict === "send" ? "ready to send" : `${qa.issues.length} issue(s) — see the Agents tab`}</span>
              {qa.suggested_reply && reply !== qa.suggested_reply && (
                <button type="button" onClick={() => setReply(qa.suggested_reply!)} className="ml-auto rounded-md bg-white px-2 py-1 font-medium text-ink ring-1 ring-inset ring-line hover:bg-sunken">
                  Apply suggested rewrite
                </button>
              )}
            </div>
          )}
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Customer reply (posted to the ticket on approval)</span>
            <textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={7}
              className="w-full resize-y rounded-lg border border-line-strong p-2.5 text-sm leading-relaxed"
            />
          </label>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Rejection note (optional)"
            className="w-full rounded-lg border border-line px-2.5 py-1.5 text-sm"
          />
          {error && (
            <div role="alert" className="rounded-lg bg-crit-soft p-2.5 text-sm text-crit">
              {error.message}
              {error.verdict && <div className="mt-2"><GuardPanel verdict={error.verdict} /></div>}
            </div>
          )}
          <div className="flex items-center gap-2">
            <Button variant="primary" onClick={onApprove} disabled={!!busy || blocked || amountInvalid || !reply.trim()} title={blocked ? "The policy guard blocked this action" : undefined}>
              {busy === "approve" ? "Executing…" : primaryLabel}
            </Button>
            <Button variant="danger" onClick={onReject} disabled={!!busy}>
              {busy === "reject" ? "Rejecting…" : "Reject"}
            </Button>
            <span className="ml-auto text-xs text-muted">The guard re-checks live data before anything runs.</span>
          </div>
          {blocked && <p className="text-xs text-crit">Blocked actions cannot be approved. Reject it and handle the ticket manually.</p>}
        </div>
      ) : (
        <div className="mt-4 space-y-2 text-sm">
          {approval.final_reply && (
            <div className="rounded-lg bg-sunken p-3 text-ink-2">
              <div className="mb-1 text-xs font-semibold text-muted">Reply sent</div>
              <p className="whitespace-pre-wrap">{approval.final_reply}</p>
            </div>
          )}
          <p className="text-xs text-muted">
            {approval.reviewed_by ? `Reviewed by ${approval.reviewed_by} · ${time(approval.reviewed_at)}` : `Created ${time(approval.created_at)}`}
            {approval.executed_at && ` · executed ${time(approval.executed_at)}`}
            {approval.review_note && ` · note: ${approval.review_note}`}
          </p>
          {approval.execution_result != null && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted">Execution result · idempotency key <code>{approval.idempotency_key}</code></summary>
              <pre className="mt-1 max-h-48 overflow-auto rounded bg-sunken p-2">{json(approval.execution_result)}</pre>
            </details>
          )}
        </div>
      )}
    </Card>
  );
}
