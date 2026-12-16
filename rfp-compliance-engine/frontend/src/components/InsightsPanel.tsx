"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, postJson, type InsightsResponse } from "@/lib/api";
import { SeverityBadge } from "./AiAssist";
import { IconAlert, IconBook, IconChevronRight, IconRefresh, IconSparkles, IconCheckCircle } from "./icons";
import { Button, Card, cx, Skeleton, relativeTime } from "./ui";

/** AI-written executive summary, deal risks, knowledge gaps and win themes for one questionnaire. */
export function InsightsPanel({ projectId, canGenerate, ready, onJump }: { projectId: string; canGenerate: boolean; ready: boolean; onJump: (ref: string) => void }) {
  const [data, setData] = useState<InsightsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    api<InsightsResponse>(`/rfps/${projectId}/insights`).then(setData, () => setData({ insights: null, generated_at: null }));
  }, [projectId]);

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      setData(await postJson<InsightsResponse>(`/rfps/${projectId}/insights`, {}));
      setOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const ins = data?.insights;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-gradient-to-r from-brand-50/80 via-fuchsia-50/40 to-white px-5 py-3.5">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-brand-500 to-fuchsia-500 text-white">
          <IconSparkles />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">AI insights</p>
          <p className="text-[11px] text-slate-500">
            {busy ? "Analysing every answer…" : data?.generated_at ? `Generated ${relativeTime(data.generated_at)}` : "Executive summary, deal risks and knowledge gaps"}
          </p>
        </div>
        {canGenerate && (
          <Button size="sm" variant={ins ? "secondary" : "primary"} onClick={() => void generate()} disabled={busy || !ready}>
            {ins ? <IconRefresh className={busy ? "animate-spin" : ""} /> : <IconSparkles className={busy ? "animate-pulse" : ""} />}
            {busy ? "Generating…" : ins ? "Refresh" : "Generate insights"}
          </Button>
        )}
        {ins && (
          <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            <IconChevronRight className={cx("transition-transform", open && "rotate-90")} />
          </Button>
        )}
      </div>

      {error && <p className="mx-5 mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      {data === null && (
        <div className="space-y-2 p-5">
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      )}

      {busy && !ins && (
        <div className="space-y-2 p-5">
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-11/12" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      )}

      {data && !ins && !busy && (
        <p className="px-5 py-4 text-sm text-slate-500">
          {ready ? "Generate a briefing for your account team: what's strong, what could block the deal, and which documents to add." : "Insights become available once drafting finishes."}
        </p>
      )}

      {ins && open && (
        <div className="grid gap-0 divide-y divide-slate-100 xl:grid-cols-[1.3fr_1fr] xl:divide-x xl:divide-y-0">
          <div className="space-y-5 p-5">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-700">Executive summary</p>
              <p className="text-sm leading-relaxed text-slate-700">{ins.executive_summary}</p>
            </div>
            {ins.win_themes.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold text-slate-700">Win themes</p>
                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {ins.win_themes.map((w) => (
                    <li key={w} className="flex gap-2 rounded-lg bg-emerald-50/60 px-3 py-2 text-xs text-emerald-900">
                      <IconCheckCircle width={14} height={14} className="mt-px shrink-0 text-emerald-600" /> {w}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div className="space-y-5 p-5">
            <div>
              <p className="mb-2 text-xs font-semibold text-slate-700">Deal risks · {ins.risk_flags.length}</p>
              {ins.risk_flags.length === 0 && <p className="text-xs text-slate-500">No risks flagged.</p>}
              <ul className="space-y-2">
                {ins.risk_flags.map((r, i) => (
                  <li key={i} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                        <IconAlert width={13} height={13} className="shrink-0 text-amber-500" /> {r.title}
                      </p>
                      <SeverityBadge severity={r.severity} />
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">{r.detail}</p>
                    {r.question_refs.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {r.question_refs.map((ref) => (
                          <button key={ref} onClick={() => onJump(ref)} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 hover:bg-brand-50 hover:text-brand-700">
                            {ref}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            {ins.knowledge_gaps.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold text-slate-700">Knowledge gaps</p>
                <ul className="space-y-1.5">
                  {ins.knowledge_gaps.map((g) => (
                    <li key={g.topic} className="flex items-center gap-2.5 rounded-lg bg-slate-50 px-3 py-2">
                      <IconBook width={14} height={14} className="shrink-0 text-slate-400" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-slate-800">{g.suggested_document}</p>
                        <p className="text-[11px] text-slate-500">
                          {g.topic} · {g.questions_affected} question{g.questions_affected === 1 ? "" : "s"}
                        </p>
                      </div>
                      <Link href="/knowledge" className="shrink-0 text-[11px] font-medium text-brand-600 hover:underline">
                        Add
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
