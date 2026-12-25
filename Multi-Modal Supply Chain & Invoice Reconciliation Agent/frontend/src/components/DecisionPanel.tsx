"use client";

import { useEffect, useState } from "react";
import { api, type Decision, type Run } from "@/lib/api";
import { money } from "@/lib/format";
import { ArrowRight, Eyebrow } from "./ui";

const ACTOR_KEY = "recon.analystEmail";

/**
 * The analyst's decision. It is sent to the API, which signals the Temporal workflow that has been
 * waiting on this exception; the workflow then posts the payment (or not) and closes the run.
 */
export function DecisionPanel({ run, onSubmitted }: { run: Run; onSubmitted: () => void }) {
  const cur = run.currency ?? run.match_result.totals.currency;
  const [actor, setActor] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Decision | null>(null);

  useEffect(() => setActor(localStorage.getItem(ACTOR_KEY) ?? ""), []);

  const payable = Number(run.recommended_payable ?? 0);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(actor);

  async function submit(decision: Decision) {
    setError(null);
    if (!emailOk) return setError("Enter your work e-mail: it is recorded in the audit trail.");
    if (decision === "APPROVE_FULL" && notes.trim().length < 10) {
      return setError("Approving the full amount over a discrepancy needs a justification (at least 10 characters).");
    }
    if (decision === "REJECT" && !confirm("Reject this invoice? No payment will be posted.")) return;
    setBusy(decision);
    try {
      localStorage.setItem(ACTOR_KEY, actor);
      await api.decide(run.id, { decision, actor, notes: notes.trim() });
      setSent(decision);
      onSubmitted();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (sent) {
    return (
      <div className="card animate-fade-in p-5 text-sm">
        <div className="flex items-center gap-2 font-medium text-ink">
          <span className="live-dot text-info" />
          Decision sent to the workflow
        </div>
        <p className="mt-1 text-muted">It posts the payment to the ERP (if any) and closes the run; this page refreshes when it does.</p>
      </div>
    );
  }

  return (
    <div className="card overflow-hidden">
      <div className="bg-gradient-to-br from-brand-soft via-white to-info-soft/60 px-5 pb-4 pt-5">
        <Eyebrow index="!" tone="brand">
          Your decision
        </Eyebrow>
        <h2 className="mt-2 text-[17px] font-semibold text-ink">The workflow is paused on this exception</h2>
        <p className="mt-0.5 text-[13px] text-muted">Nothing is paid until you decide.</p>
      </div>
      <div className="space-y-3.5 p-5">
        <label className="block">
          <span className="text-[12px] font-medium text-ink-2">Your e-mail</span>
          <input type="email" value={actor} onChange={(e) => setActor(e.target.value)} placeholder="analyst@company.com" className="input mt-1.5" />
        </label>
        <label className="block">
          <span className="text-[12px] font-medium text-ink-2">
            Notes <span className="font-normal text-muted">(required to approve in full)</span>
          </span>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            placeholder="e.g. Spoke to vendor, credit memo to follow for 8 damaged units"
            className="input mt-1.5 resize-y"
          />
        </label>

        <div className={`grid transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${error ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
          <p className="overflow-hidden rounded-lg bg-crit-soft text-[12.5px] text-crit">
            <span className="block px-3 py-2">{error}</span>
          </p>
        </div>

        <div className="grid gap-2 pt-1">
          <button onClick={() => submit("APPROVE_SHORT_PAY")} disabled={busy !== null || payable <= 0} className="btn btn-primary w-full justify-between py-2.5">
            <span className="inline-flex items-center gap-2">
              {busy === "APPROVE_SHORT_PAY" ? "Sending…" : "Approve short-pay"}
              <ArrowRight />
            </span>
            <span className="num font-semibold">{money(run.recommended_payable, cur)}</span>
          </button>
          <button onClick={() => submit("APPROVE_FULL")} disabled={busy !== null} className="btn btn-outline w-full justify-between py-2.5">
            <span>{busy === "APPROVE_FULL" ? "Sending…" : "Approve full invoice"}</span>
            <span className="num text-ink-2">{money(run.invoice_total, cur)}</span>
          </button>
          <button onClick={() => submit("REJECT")} disabled={busy !== null} className="btn btn-danger w-full py-2.5">
            {busy === "REJECT" ? "Sending…" : "Reject invoice"}
          </button>
        </div>
        {payable <= 0 && <p className="text-[12px] text-muted">Nothing is payable on this invoice as matched (duplicate, wrong vendor or currency): approve in full with a justification, or reject.</p>}
      </div>
    </div>
  );
}
