"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, type AiUsage, type Analytics, type ProjectSummary } from "@/lib/api";
import { IconAlert, IconBook, IconDownload } from "../icons";
import { Avatar, Button, Card, CardHeader, cx, fmtMoney, Pill, SectionTitle, Skeleton } from "../ui";

/** Rough list prices per 1M tokens for the cost estimate (input, output). */
const PRICE: Record<string, [number, number]> = { default: [2, 10] };
/** Same formula as the API: a person-reviewed answer still saves 60% of the manual time. */
const hoursSaved = (auto: number, human: number) => Math.round((auto * 12 + human * 12 * 0.6) / 60);
const OUTCOME_TONE = { WON: "good", LOST: "crit", NO_DECISION: "slate" } as const;

export function AnalyticsMore({ a }: { a: Analytics | null }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [usage, setUsage] = useState<AiUsage | null>(null);
  useEffect(() => {
    api<ProjectSummary[]>("/rfps").then(setProjects, () => setProjects([]));
    api<AiUsage>("/ai/usage").then(setUsage, () => {});
  }, []);

  const scorecard = useMemo(
    () =>
      (projects ?? [])
        .filter((p) => p.total > 0)
        .map((p) => ({ ...p, rate: p.breakdown ? p.breakdown.auto / p.total : null }))
        .sort((x, y) => (y.rate ?? -1) - (x.rate ?? -1)),
    [projects],
  );
  const outcomes = (projects ?? []).filter((p) => p.outcome);
  const gaps = (a?.categories ?? []).filter((c) => c.total > 0 && c.auto / c.total < 0.5).sort((x, y) => x.auto / x.total - y.auto / y.total);
  const maxLoad = Math.max(1, ...(a?.workload ?? []).map((w) => w.open));

  const spend = useMemo(() => {
    if (!usage) return null;
    const [pin, pout] = PRICE.default!;
    const rows = usage.by_feature.map((f) => ({ ...f, cost: (f.input_tokens * pin + f.output_tokens * pout) / 1e6 }));
    const total = rows.reduce((s, r) => s + r.cost, 0);
    const calls = rows.reduce((s, r) => s + r.calls, 0);
    return { rows: rows.sort((x, y) => y.cost - x.cost), total, calls };
  }, [usage]);

  function exportCsv() {
    if (!a) return;
    const lines = ["month,questions,ai_answered,human_answered,questionnaires,hours_saved"];
    a.monthly.forEach((m) => lines.push([m.month, m.questions, m.auto, m.questions - m.auto, m.projects, hoursSaved(m.auto, m.questions - m.auto)].join(",")));
    const el = document.createElement("a");
    el.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    el.download = "rfp_analytics_monthly.csv";
    el.click();
  }

  return (
    <>
      {/* Scorecard */}
      <section className="space-y-4">
        <SectionTitle title="Questionnaire scorecard" description="Automation, confidence and review load for every questionnaire." />
        <Card className="overflow-hidden">
          {!projects ? (
            <div className="p-6"><Skeleton className="h-48" /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-paper text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Client</th>
                    <th className="px-4 py-3 text-right">Questions</th>
                    <th className="px-4 py-3">Automated</th>
                    <th className="px-4 py-3 text-right">Confidence</th>
                    <th className="px-4 py-3 text-right">With SMEs</th>
                    <th className="px-4 py-3 text-right">Deal</th>
                    <th className="px-6 py-3">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {scorecard.map((p) => (
                    <tr key={p.id} className="hover:bg-paper/60">
                      <td className="px-6 py-3"><Link href={`/rfps/${p.id}`} className="font-medium text-ink hover:underline">{p.client_name}</Link></td>
                      <td className="px-4 py-3 text-right tabular-nums">{p.total}</td>
                      <td className="px-4 py-3">
                        {p.rate == null ? "—" : (
                          <div className="flex items-center gap-2">
                            <div className="h-2 w-28 rounded-full bg-paper-2"><div className="h-full rounded-full bg-brand-600" style={{ width: `${p.rate * 100}%` }} /></div>
                            <span className="tabular-nums text-ink">{Math.round(p.rate * 100)}%</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{p.avg_confidence == null ? "—" : `${Math.round(p.avg_confidence * 100)}%`}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{p.pending_sme}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{fmtMoney(p.deal_value)}</td>
                      <td className="px-6 py-3">{p.outcome ? <Pill tone={OUTCOME_TONE[p.outcome]}>{p.outcome.replace("_", " ").toLowerCase()}</Pill> : <span className="text-xs text-slate-400">Open</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </section>

      {/* Workload + gaps */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader title="Expert workload" subtitle="Open questions assigned to each subject-matter expert" />
          <ul className="space-y-3 px-6 py-5">
            {!a && <Skeleton className="h-32" />}
            {a?.workload.length === 0 && <li className="py-6 text-center text-sm text-slate-500">No open assignments.</li>}
            {a?.workload.map((w) => (
              <li key={w.assignee} className="flex items-center gap-3">
                <Avatar name={w.assignee} size={28} />
                <span className="w-44 truncate text-sm text-ink">{w.assignee}</span>
                <div className="h-2.5 flex-1 rounded-full bg-paper-2"><div className={cx("h-full rounded-full", w.open >= 4 ? "bg-orange-400" : "bg-teal-500")} style={{ width: `${(w.open / maxLoad) * 100}%` }} /></div>
                <span className="w-8 text-right text-sm font-semibold tabular-nums">{w.open}</span>
              </li>
            ))}
          </ul>
          <p className="border-t border-hairline px-6 py-3 text-xs text-slate-500">Orange marks four or more open questions. Reassign from the review page.</p>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="Knowledge gaps" subtitle="Topics where fewer than half the answers were automated" action={<Link href="/knowledge" className="text-xs font-medium text-brand-700 hover:underline">Add sources</Link>} />
          <ul className="divide-y divide-hairline">
            {a && gaps.length === 0 && <li className="px-6 py-8 text-center text-sm text-slate-500">No gaps. Every topic is mostly automated.</li>}
            {gaps.map((g) => (
              <li key={g.category} className="flex items-center gap-3 px-6 py-3">
                <span className="grid h-9 w-9 place-items-center rounded-full bg-peach text-orange-700"><IconAlert /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">{g.category}</p>
                  <p className="text-xs text-slate-500">{g.auto} of {g.total} automated · avg confidence {g.avg_confidence == null ? "—" : `${Math.round(g.avg_confidence * 100)}%`}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs text-slate-500"><IconBook width={13} height={13} /> needs a source</span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      {/* Outcomes + spend */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1.1fr]">
        <Card className="overflow-hidden">
          <CardHeader title="Deal outcomes" subtitle="Questionnaires with a recorded result" />
          <ul className="divide-y divide-hairline">
            {projects && outcomes.length === 0 && <li className="px-6 py-8 text-center text-sm text-slate-500">Mark deals won or lost on the review page to track win rate.</li>}
            {outcomes.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-6 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{p.client_name}</p>
                  <p className="text-xs text-slate-500">{p.total} questions · {p.breakdown ? Math.round((p.breakdown.auto / Math.max(1, p.total)) * 100) : "—"}% automated</p>
                </div>
                <span className="text-sm font-semibold tabular-nums">{fmtMoney(p.deal_value)}</span>
                <Pill tone={OUTCOME_TONE[p.outcome!]}>{p.outcome!.replace("_", " ").toLowerCase()}</Pill>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="AI spend, last 30 days" subtitle="Estimated from token usage at list prices" />
          {!spend ? (
            <p className="px-6 py-8 text-center text-sm text-slate-500">Usage appears here once the AI provider is configured.</p>
          ) : (
            <>
              <div className="grid grid-cols-3 divide-x divide-hairline border-b border-hairline">
                {[
                  { l: "Estimated cost", v: `$${spend.total.toFixed(2)}` },
                  { l: "AI calls", v: spend.calls.toLocaleString() },
                  { l: "Cost per answer", v: a && a.totals.auto + a.totals.human ? `$${(spend.total / (a.totals.auto + a.totals.human)).toFixed(3)}` : "—" },
                ].map((s) => (
                  <div key={s.l} className="px-6 py-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">{s.l}</p>
                    <p className="font-display mt-1 text-2xl font-semibold">{s.v}</p>
                  </div>
                ))}
              </div>
              <ul className="divide-y divide-hairline">
                {spend.rows.map((r) => (
                  <li key={r.feature + r.model} className="flex items-center gap-3 px-6 py-2.5 text-sm">
                    <span className="w-28 font-medium capitalize text-ink">{r.feature}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-slate-500">{r.model} · {r.calls} calls{r.failures ? ` · ${r.failures} failed` : ""}</span>
                    <span className="tabular-nums text-ink">${r.cost.toFixed(2)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </section>

      {/* Monthly table */}
      <section className="space-y-4">
        <SectionTitle
          title="Monthly breakdown"
          description="The numbers behind the charts, ready for your QBR deck."
          action={<Button onClick={exportCsv} disabled={!a}><IconDownload /> Export CSV</Button>}
        />
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-paper text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-6 py-3">Month</th>
                <th className="px-4 py-3 text-right">Questionnaires</th>
                <th className="px-4 py-3 text-right">Questions</th>
                <th className="px-4 py-3 text-right">By AI</th>
                <th className="px-4 py-3 text-right">By people</th>
                <th className="px-6 py-3 text-right">Hours saved</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline tabular-nums">
              {a?.monthly.map((m) => (
                <tr key={m.month}>
                  <td className="px-6 py-3 font-medium text-ink">{new Date(`${m.month}-01T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</td>
                  <td className="px-4 py-3 text-right">{m.projects}</td>
                  <td className="px-4 py-3 text-right">{m.questions}</td>
                  <td className="px-4 py-3 text-right">{m.auto}</td>
                  <td className="px-4 py-3 text-right">{m.questions - m.auto}</td>
                  <td className="px-6 py-3 text-right font-semibold text-ink">{hoursSaved(m.auto, m.questions - m.auto)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>
    </>
  );
}
