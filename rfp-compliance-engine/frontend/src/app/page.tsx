"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ConfidenceBadge, ProjectStatus } from "@/components/ConfidenceBadge";
import { Dropzone, inputCls, Modal } from "@/components/Dropzone";
import { IconAlert, IconBolt, IconCheckCircle, IconChevronRight, IconClock, IconDownload, IconGauge, IconInbox, IconPlus, IconSearch, IconSheet, IconUsers } from "@/components/icons";
import { Avatar, Button, Card, CardHeader, Circled, cx, EmptyState, fmtMoney, Hero, Pill, SectionTitle, SegmentBar, Skeleton, StatCard, relativeTime } from "@/components/ui";
import type { LibraryStats, TrustAdmin } from "@/lib/api";
import { api, downloadProject, setDemoChoice, type ProjectSummary } from "@/lib/api";
import type { ActivityItem } from "@/lib/mockData";
import { useAuth } from "@/lib/auth";
import { DashboardExtra } from "@/components/sections/Extra";
import { DashboardMore } from "@/components/sections/DashboardMore";
import { usePoll } from "@/lib/usePoll";

const BUSY = new Set(["PARSING", "DRAFTING", "EXPORTING"]);
type Tab = "all" | "active" | "review" | "completed";

const SEGMENTS = [
  { key: "auto", label: "Auto-approved", className: "bg-emerald-500" },
  { key: "human", label: "Human-approved", className: "bg-brand-500" },
  { key: "review", label: "Needs review", className: "bg-amber-400" },
] as const;

function breakdownOf(p: ProjectSummary) {
  return p.breakdown ?? { auto: Math.max(0, p.done - p.pending_sme), human: 0, review: p.pending_sme, queued: p.total - p.done };
}

export default function ProjectsPage() {
  const router = useRouter();
  const { can } = useAuth();
  const fetcher = useCallback(() => api<ProjectSummary[]>("/rfps"), []);
  const isBusy = useCallback((d: ProjectSummary[] | null) => !d || d.some((p) => BUSY.has(p.status)), []);
  const { data, error, refresh } = usePoll(fetcher, isBusy, 1500);
  const [activity, setActivity] = useState<ActivityItem[] | null>(null);
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    api<ActivityItem[]>("/activity").then(setActivity, () => setActivity([]));
  }, [data]);

  const [queue, setQueue] = useState<{ id: string; question_text: string; project_id: string; client_name?: string }[] | null>(null);
  const [trust, setTrust] = useState<TrustAdmin | null>(null);
  const [lib, setLib] = useState<LibraryStats | null>(null);
  useEffect(() => {
    api<typeof queue>("/me/queue").then(setQueue, () => setQueue([]));
    api<TrustAdmin>("/trust/admin").then(setTrust, () => {});
    api<LibraryStats>("/library/stats").then(setLib, () => {});
  }, []);
  const pipeline = useMemo(() => (data ?? []).filter((p) => p.status !== "COMPLETED" && p.status !== "FAILED").reduce((a, p) => a + (p.deal_value ?? 0), 0), [data]);

  async function onUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setUploading(true);
    setUploadError(null);
    try {
      const res = await api<{ id?: string }>("/rfps", { method: "POST", body: new FormData(form) });
      setOpen(false);
      await refresh();
      if (res?.id) router.push(`/rfps/${res.id}`);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  }

  const stats = useMemo(() => {
    if (!data) return null;
    const total = data.reduce((a, p) => a + p.total, 0);
    const auto = data.reduce((a, p) => a + breakdownOf(p).auto, 0);
    const drafted = data.reduce((a, p) => a + p.done, 0);
    const pending = data.reduce((a, p) => a + p.pending_sme, 0);
    const conf = data.filter((p) => p.avg_confidence != null);
    return {
      active: data.filter((p) => p.status !== "COMPLETED" && p.status !== "FAILED").length,
      total,
      autoRate: drafted ? auto / drafted : 0,
      pending,
      avgConf: conf.length ? conf.reduce((a, p) => a + (p.avg_confidence ?? 0), 0) / conf.length : null,
      hoursSaved: Math.round(auto * 0.25),
    };
  }, [data]);

  const rows = useMemo(() => {
    const q = query.toLowerCase();
    return (data ?? []).filter((p) => {
      if (q && !`${p.client_name} ${p.original_filename}`.toLowerCase().includes(q)) return false;
      if (tab === "active") return BUSY.has(p.status) || p.status === "IN_REVIEW";
      if (tab === "review") return p.pending_sme > 0;
      if (tab === "completed") return p.status === "COMPLETED";
      return true;
    });
  }, [data, tab, query]);

  const counts: Record<Tab, number> = {
    all: data?.length ?? 0,
    active: data?.filter((p) => BUSY.has(p.status) || p.status === "IN_REVIEW").length ?? 0,
    review: data?.filter((p) => p.pending_sme > 0).length ?? 0,
    completed: data?.filter((p) => p.status === "COMPLETED").length ?? 0,
  };

  return (
    <div className="space-y-10 animate-fade-in">
      <Hero
        eyebrow="Questionnaires"
        title={<>Security reviews and RFPs, <Circled>answered</Circled> <span className="text-glow">in minutes</span></>}
        description="Upload a questionnaire. Every answer is drafted from approved, unexpired sources with citations, and anything uncertain goes to the right expert."
        actions={
          can("REVIEWER") && (
            <Button variant="primary" onClick={() => setOpen(true)} className="h-12 px-6">
              <IconPlus /> New questionnaire
            </Button>
          )
        }
      />

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <IconAlert /> Cannot reach API: {error}
        </div>
      )}

      {/* KPI row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats ? (
          <>
            <StatCard label="Active questionnaires" value={stats.active} hint={`${stats.total.toLocaleString()} questions across all projects`} icon={<IconSheet />} tone="brand" />
            <StatCard label="Auto-approval rate" value={`${Math.round(stats.autoRate * 100)}%`} hint="Grounded and at or above the 75% threshold" icon={<IconBolt />} tone="good" />
            <StatCard label="Awaiting SME review" value={stats.pending} hint="Low confidence or ungrounded drafts" icon={<IconUsers />} tone="warn" />
            <StatCard label="Avg. answer confidence" value={stats.avgConf == null ? "—" : `${Math.round(stats.avgConf * 100)}%`} hint={`≈ ${stats.hoursSaved} analyst hours saved`} icon={<IconGauge />} tone="lilac" />
          </>
        ) : (
          Array.from({ length: 4 }, (_, i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="mt-4 h-7 w-16" />
              <Skeleton className="mt-3 h-3 w-40" />
            </Card>
          ))
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[1fr_340px]">
        {/* Projects table */}
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
            <div className="flex gap-1 rounded-full bg-paper-2 p-1">
              {(
                [
                  ["all", "All"],
                  ["active", "Active"],
                  ["review", "Needs review"],
                  ["completed", "Completed"],
                ] as [Tab, string][]
              ).map(([t, label]) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={cx(
                    "flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    tab === t ? "bg-ink text-white shadow-sm" : "text-slate-500 hover:text-slate-800",
                  )}
                >
                  {label}
                  <span className={cx("rounded px-1 text-[10px] tabular-nums", tab === t ? "bg-slate-100 text-slate-600" : "text-slate-400")}>{counts[t]}</span>
                </button>
              ))}
            </div>
            <div className="relative">
              <IconSearch width={14} height={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter clients…" className={cx(inputCls, "h-8 w-52 pl-8 text-xs")} />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-2.5 font-medium">Client</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium">Progress</th>
                  <th className="px-3 py-2.5 text-right font-medium">Review</th>
                  <th className="px-3 py-2.5 text-right font-medium">Confidence</th>
                  <th className="px-3 py-2.5 font-medium">Owner</th>
                  <th className="px-5 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!data &&
                  Array.from({ length: 5 }, (_, i) => (
                    <tr key={i}>
                      <td className="px-5 py-4" colSpan={7}>
                        <Skeleton className="h-5 w-full" />
                      </td>
                    </tr>
                  ))}
                {data && rows.length === 0 && (
                  <tr>
                    <td colSpan={7}>
                      <EmptyState
                        icon={<IconInbox />}
                        title={data.length ? "No questionnaires match" : "No questionnaires yet"}
                        description={data.length ? "Try a different filter." : "Upload a client's .xlsx questionnaire to start drafting grounded answers."}
                        action={
                          !data.length && (
                            <div className="flex flex-wrap justify-center gap-2">
                              <Button variant="primary" onClick={() => setOpen(true)}><IconPlus /> New questionnaire</Button>
                              <Button onClick={() => setDemoChoice(true)}>Explore with demo data</Button>
                            </div>
                          )
                        }
                      />
                    </td>
                  </tr>
                )}
                {rows.map((p) => {
                  const b = breakdownOf(p);
                  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
                  return (
                    <tr key={p.id} onClick={() => router.push(`/rfps/${p.id}`)} className="group cursor-pointer transition-colors hover:bg-slate-50/80">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-100">
                            <IconSheet />
                          </span>
                          <div className="min-w-0">
                            <Link href={`/rfps/${p.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-slate-900 group-hover:text-brand-700">
                              {p.client_name}
                            </Link>
                            <p className="max-w-[240px] truncate text-xs text-slate-500">{p.original_filename}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
                        <ProjectStatus status={p.status} />
                        {p.error && <p title={p.error} className="mt-1 line-clamp-2 max-w-[200px] text-[11px] leading-snug text-rose-600">{p.error}</p>}
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="w-40">
                          <SegmentBar total={p.total} segments={SEGMENTS.map((s) => ({ label: s.label, value: b[s.key], className: s.className }))} />
                          <p className="mt-1.5 text-[11px] tabular-nums text-slate-500">
                            {p.total ? `${p.done}/${p.total} drafted · ${pct}%` : "—"}
                          </p>
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right">
                        {p.pending_sme > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-amber-800">
                            {p.pending_sme}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">0</span>
                        )}
                      </td>
                      <td className="px-3 py-3.5 text-right">
                        <ConfidenceBadge score={p.avg_confidence} showBar />
                      </td>
                      <td className="px-3 py-3.5">
                        {p.owner ? (
                          <div className="flex items-center gap-2">
                            <Avatar name={p.owner} />
                            <div className="leading-tight">
                              <p className="whitespace-nowrap text-xs font-medium text-slate-700">{p.owner}</p>
                              {p.due_at && (
                                <p className={cx("flex items-center gap-1 whitespace-nowrap text-[11px]", new Date(p.due_at) < new Date() ? "text-slate-400" : "text-slate-500")}>
                                  <IconClock width={11} height={11} /> due {relativeTime(p.due_at)}
                                </p>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">{relativeTime(p.created_at)}</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {p.has_output && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                void downloadProject(p.id, p.client_name);
                              }}
                              title="Download completed workbook"
                            >
                              <IconDownload />
                            </Button>
                          )}
                          <IconChevronRight className="text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-500" />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 bg-slate-50/50 px-5 py-2.5 text-[11px] text-slate-500">
            {SEGMENTS.map((s) => (
              <span key={s.key} className="flex items-center gap-1.5">
                <span className={cx("h-2 w-2 rounded-sm", s.className)} /> {s.label}
              </span>
            ))}
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-sm bg-slate-200" /> Not yet drafted
            </span>
          </div>
        </Card>

        {/* Right rail */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 2xl:grid-cols-1 2xl:content-start">
          <Card>
            <CardHeader title="Recent activity" subtitle="Agents and reviewers" />
            <ul className="space-y-0.5 p-2">
              {activity === null &&
                Array.from({ length: 4 }, (_, i) => (
                  <li key={i} className="p-3">
                    <Skeleton className="h-4 w-full" />
                  </li>
                ))}
              {activity?.length === 0 && <li className="px-3 py-6 text-center text-xs text-slate-500">No activity feed available.</li>}
              {activity?.map((a) => {
                const agent = /agent|parser|export|knowledge/i.test(a.actor);
                return (
                  <li key={a.id}>
                    <Link href={a.project_id ? `/rfps/${a.project_id}` : "/knowledge"} className="flex gap-3 rounded-lg p-2.5 hover:bg-slate-50">
                      {agent ? (
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-900 text-white">
                          <IconBolt width={12} height={12} />
                        </span>
                      ) : (
                        <Avatar name={a.actor} />
                      )}
                      <div className="min-w-0 text-xs leading-relaxed">
                        <p className="text-slate-600">
                          <span className="font-medium text-slate-900">{a.actor}</span> {a.action} <span className="font-medium text-slate-900">{a.target}</span>
                        </p>
                        <p className="text-[11px] text-slate-400">{relativeTime(a.at)}</p>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card className="self-start overflow-hidden">
            <div className="bg-ink p-5 text-white">
              <div className="flex items-center gap-2 text-xs font-medium text-white/70">
                <IconCheckCircle width={14} height={14} /> How drafting works
              </div>
              <ol className="mt-3 space-y-2.5 text-xs text-slate-300">
                {[
                  ["Retrieve", "Hybrid vector + keyword search over unexpired sources"],
                  ["Draft", "Structured answer with exact quotes and a confidence score"],
                  ["Verify", "Auditor rejects ungrounded claims and retries once"],
                  ["Route", "Below 75% confidence → SME in Slack or here"],
                ].map(([t, d], i) => (
                  <li key={t} className="flex gap-2.5">
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-white/10 text-[10px] font-semibold text-white">{i + 1}</span>
                    <span>
                      <span className="font-medium text-white">{t}.</span> {d}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </Card>
        </div>
      </div>

      {/* Workspace overview */}
      <section className="space-y-4">
        <SectionTitle title="Across your workspace" description="What needs you, what buyers are asking for, and how healthy your answers are." />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="overflow-hidden">
            <CardHeader title="Assigned to experts" subtitle="Open questions waiting on an SME" action={<Pill tone="warn">{queue?.length ?? 0}</Pill>} />
            <ul className="divide-y divide-hairline">
              {queue === null && <li className="p-5"><Skeleton className="h-16" /></li>}
              {queue?.length === 0 && <li className="px-6 py-8 text-center text-sm text-slate-500">Nothing assigned to you right now.</li>}
              {queue?.slice(0, 5).map((q) => (
                <li key={q.id}>
                  <Link href={`/rfps/${q.project_id}`} className="block px-6 py-3 hover:bg-paper">
                    <p className="line-clamp-1 text-sm font-medium text-ink">{q.question_text}</p>
                    <p className="text-xs text-slate-500">{q.client_name}</p>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="overflow-hidden">
            <CardHeader title="Trust Center" subtitle="Buyers requesting NDA documents" action={<Link href="/trust" className="text-xs font-medium text-brand-700 hover:underline">Open</Link>} />
            <div className="grid grid-cols-3 divide-x divide-hairline border-b border-hairline text-center">
              {[["Pending", trust?.stats.pending], ["Approved", trust?.stats.approved], ["Downloads", trust?.stats.downloads]].map(([l, v]) => (
                <div key={String(l)} className="py-4">
                  <p className="font-display text-2xl font-semibold tabular-nums">{v ?? "—"}</p>
                  <p className="text-[11px] uppercase tracking-wider text-slate-500">{l}</p>
                </div>
              ))}
            </div>
            <ul className="divide-y divide-hairline">
              {trust?.requests.filter((r) => r.status === "PENDING").slice(0, 3).map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-6 py-3">
                  <Avatar name={r.name} size={28} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{r.company}</p>
                    <p className="truncate text-xs text-slate-500">{r.name} · {relativeTime(r.created_at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="overflow-hidden">
            <CardHeader title="Answer library" subtitle="Approved answers ready for reuse" action={<Link href="/library" className="text-xs font-medium text-brand-700 hover:underline">Open</Link>} />
            <div className="space-y-4 px-6 py-5">
              <div className="flex items-end justify-between">
                <div>
                  <p className="font-display text-[34px] font-semibold leading-none tabular-nums">{lib?.total ?? "—"}</p>
                  <p className="mt-1 text-xs text-slate-500">approved answers · reused {lib?.reuse.toLocaleString() ?? "—"} times</p>
                </div>
                <Pill tone={lib && lib.stale > 0 ? "warn" : "good"}>{lib ? `${lib.stale} past review date` : "…"}</Pill>
              </div>
              <SegmentBar
                total={lib?.total ?? 0}
                segments={[
                  { label: "Current", value: (lib?.total ?? 0) - (lib?.stale ?? 0) - (lib?.needs_review ?? 0), className: "bg-emerald-600" },
                  { label: "Past review date", value: lib?.stale ?? 0, className: "bg-amber-400" },
                  { label: "Needs review", value: lib?.needs_review ?? 0, className: "bg-rose-400" },
                ]}
              />
              <div className="rounded-2xl bg-paper p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">Open pipeline</p>
                <p className="font-display mt-1 text-2xl font-semibold tabular-nums">{fmtMoney(pipeline)}</p>
                <p className="text-xs text-slate-500">in active questionnaires</p>
              </div>
            </div>
          </Card>
        </div>
      </section>

      <DashboardMore projects={data} />

      <DashboardExtra projects={data} />

      <Modal open={open} onClose={() => setOpen(false)} title="New questionnaire" description="We'll parse the workbook, detect question rows and start drafting.">
        <form onSubmit={onUpload} className="space-y-4 px-6 py-5">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Client name</span>
            <input name="client_name" required placeholder="e.g. Globex Corporation" className={inputCls} autoFocus />
          </label>
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Questionnaire</span>
            <Dropzone name="file" accept=".xlsx" required hint="Excel .xlsx · formulas, dropdowns and formatting are preserved on export" />
          </div>
          {uploadError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{uploadError}</p>}
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <Button type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={uploading}>
              {uploading ? "Uploading…" : "Start drafting"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
