"use client";

import type { ReactNode } from "react";
import { insightOf, type TicketDetail } from "@/lib/api";
import { AgentLabel, Badge, PriorityBadge, SentimentBadge } from "./ui";

function Panel({ number, name, model, children }: { number: string; name: string; model: string; children: ReactNode }) {
  return (
    <section className="rounded-[20px] border border-line bg-white p-4 shadow-card">
      <div className="mb-2.5 flex items-center">
        <AgentLabel number={number} name={name} size="sm" />
        <span className="ml-auto text-[10px] text-muted">{model}</span>
      </div>
      {children}
    </section>
  );
}

function Meter({ value, tone }: { value: number; tone: "good" | "warn" | "crit" }) {
  const color = { good: "bg-good", warn: "bg-warn", crit: "bg-crit" }[tone];
  return (
    <div className="h-1.5 w-full rounded-full bg-sunken" role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-1.5 rounded-full ${color}`} style={{ width: `${Math.max(3, value)}%` }} />
    </div>
  );
}

/** Handoff brief: shown above the thread. */
export function HandoffBrief({ detail }: { detail: TicketDetail }) {
  const s = insightOf(detail, "handoff_summary");
  if (!s) return null;
  return (
    <div className="bg-peach-card mb-6 rounded-[20px] border border-line p-5 shadow-card">
      <div className="mb-2 flex items-center">
        <AgentLabel number="06" name="Handoff brief" size="sm" />
        <span className="ml-auto text-[10px] text-muted">{s.model}</span>
      </div>
      <p className="font-display text-[17px] font-medium leading-snug">{s.output.tldr}</p>
      <div className="mt-3 grid gap-4 text-sm md:grid-cols-2">
        <ul className="list-disc space-y-1 pl-5 text-ink-2">
          {s.output.key_facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        <ol className="list-decimal space-y-1 pl-5 text-ink-2">
          {s.output.next_steps.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function AgentInsights({ detail }: { detail: TicketDetail }) {
  const triage = insightOf(detail, "triage");
  const qa = insightOf(detail, "reply_qa");
  const churn = insightOf(detail, "churn_risk");
  const gap = insightOf(detail, "knowledge_gap");

  if (!triage && !qa && !churn && !gap) {
    return <p className="rounded-[20px] border border-dashed border-line-strong p-4 text-sm text-muted">Specialist agents haven&apos;t reported on this ticket yet.</p>;
  }

  return (
    <div className="space-y-3">
      {triage && (
        <Panel number="01" name="Triage" model={triage.model}>
          <div className="flex flex-wrap gap-1.5">
            <PriorityBadge p={triage.output.priority} />
            <SentimentBadge s={triage.output.sentiment} />
            <Badge>urgency: {triage.output.urgency}</Badge>
            <Badge>lang: {triage.output.language}</Badge>
          </div>
          <p className="mt-2 text-sm text-ink-2">{triage.output.reasoning}</p>
          {triage.output.intents.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {triage.output.intents.map((i) => (
                <code key={i} className="rounded bg-sunken px-1.5 py-0.5 text-[11px] text-ink-2">
                  {i}
                </code>
              ))}
            </div>
          )}
        </Panel>
      )}
      {qa && (
        <Panel number="04" name="Reply QA" model={qa.model}>
          <div className="flex items-center gap-3">
            <span className="font-display text-2xl font-semibold tabular-nums">{qa.output.score}</span>
            <div className="flex-1">
              <Meter value={qa.output.score} tone={qa.output.score >= 80 ? "good" : qa.output.score >= 50 ? "warn" : "crit"} />
            </div>
            <Badge tone={qa.output.verdict === "send" ? "good" : qa.output.verdict === "revise" ? "warn" : "crit"}>{qa.output.verdict}</Badge>
          </div>
          {qa.output.issues.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {qa.output.issues.map((i) => (
                <li key={i.message} className={`rounded-md px-2.5 py-1.5 text-xs ${i.severity === "critical" ? "bg-crit-soft text-crit" : i.severity === "warn" ? "bg-warn-soft text-warn" : "bg-sunken text-ink-2"}`}>
                  {i.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-good">✓ Reply matches the action and reads well.</p>
          )}
          {qa.output.suggested_reply && <p className="mt-2 text-xs text-muted">A suggested rewrite is available on the approval card.</p>}
        </Panel>
      )}
      {churn && (
        <Panel number="05" name="Churn risk" model={churn.model}>
          <div className="flex items-center gap-3">
            <span className="font-display text-2xl font-semibold tabular-nums">{churn.output.score}</span>
            <div className="flex-1">
              <Meter value={churn.output.score} tone={churn.output.risk === "high" ? "crit" : churn.output.risk === "medium" ? "warn" : "good"} />
            </div>
            <Badge tone={churn.output.risk === "high" ? "crit" : churn.output.risk === "medium" ? "warn" : "good"}>{churn.output.risk}</Badge>
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {churn.output.drivers.map((d) => (
              <Badge key={d}>{d}</Badge>
            ))}
          </div>
          <p className="mt-2 text-sm text-ink-2">
            <b className="font-semibold text-ink">Play:</b> {churn.output.retention_play}
          </p>
        </Panel>
      )}
      {gap && (
        <Panel number="07" name="Knowledge gap" model={gap.model}>
          {gap.output.gap_found ? (
            <>
              <p className="font-display text-[15px] font-semibold">{gap.output.title}</p>
              <ol className="mt-1 list-decimal pl-5 text-xs text-ink-2">
                {gap.output.outline.map((o) => (
                  <li key={o}>{o}</li>
                ))}
              </ol>
              <p className="mt-2 text-xs text-muted">{gap.output.rationale}</p>
            </>
          ) : (
            <p className="text-sm text-ink-2">{gap.output.rationale}</p>
          )}
        </Panel>
      )}
    </div>
  );
}
