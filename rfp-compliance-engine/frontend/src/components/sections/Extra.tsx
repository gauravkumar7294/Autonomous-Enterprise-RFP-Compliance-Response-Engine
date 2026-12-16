"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  api, postJson,
  type AiStatus, type AiUsage, type CopilotAnswer, type KnowledgeDoc, type LibraryEntry, type ProjectSummary,
  type Question, type TrustAdmin, type TrustProfile,
} from "@/lib/api";
import type { ActivityItem } from "@/lib/mockData";
import { inputCls } from "../Dropzone";
import {
  IconArrowRight, IconBook, IconCheckCircle, IconChart, IconFile, IconGlobe, IconLibrary, IconMessage,
  IconPlus, IconSearch, IconSheet, IconSparkles, IconTarget, IconUsers,
} from "../icons";
import { Avatar, Button, Card, CardHeader, cx, Pill, SectionTitle, Skeleton, relativeTime } from "../ui";

const DAY = 864e5;
const TILES = ["bg-mint", "bg-lilac", "bg-peach", "bg-sky"];
const DONE = ["AUTO_APPROVED", "APPROVED", "EDITED"];
const fmtInt = (n: number) => n.toLocaleString();

/* =============================================================== DASHBOARD */

const AGENTS: { feature: string[]; name: string; does: string; icon: React.ReactNode }[] = [
  { feature: ["triage", "parse"], name: "Parser & triage", does: "Finds questions in any workbook layout and sorts them by topic", icon: <IconSheet /> },
  { feature: ["draft"], name: "Drafting agent", does: "Writes each answer from approved sources with exact quotes", icon: <IconSparkles /> },
  { feature: ["verify"], name: "Verifier", does: "Rejects claims the sources don't support and scores confidence", icon: <IconCheckCircle /> },
  { feature: ["insights"], name: "Insights agent", does: "Briefs the account team on risks, strengths and gaps", icon: <IconChart /> },
  { feature: ["gonogo"], name: "Go/No-Go agent", does: "Scores whether a bid is worth pursuing", icon: <IconTarget /> },
  { feature: ["copilot", "rewrite", "autotag"], name: "Copilot & assist", does: "Answers ad-hoc questions, rewrites drafts and tags documents", icon: <IconMessage /> },
];

export function DashboardExtra({ projects }: { projects: ProjectSummary[] | null }) {
  const [usage, setUsage] = useState<AiUsage | null>(null);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  useEffect(() => {
    api<AiUsage>("/ai/usage").then(setUsage, () => {});
    api<ActivityItem[]>("/activity?limit=100").then(setActivity, () => {});
  }, []);

  const calls = (fs: string[]) => (usage?.by_feature ?? []).filter((f) => fs.includes(f.feature)).reduce((s, f) => s + f.calls, 0);

  const week = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getTime() + i * DAY);
      const next = d.getTime() + DAY;
      return {
        d,
        due: (projects ?? []).filter((p) => p.due_at && new Date(p.due_at).getTime() >= d.getTime() && new Date(p.due_at).getTime() < next && p.status !== "COMPLETED"),
      };
    });
  }, [projects]);
  const days14 = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Array.from({ length: 14 }, (_, i) => {
      const d = new Date(today.getTime() - (13 - i) * DAY);
      return { d, n: activity.filter((a) => { const t = new Date(a.at).getTime(); return t >= d.getTime() && t < d.getTime() + DAY; }).length };
    });
  }, [activity]);
  const aMax = Math.max(1, ...days14.map((x) => x.n));

  const actions = [
    { title: "Upload a questionnaire", body: "Excel in, answered Excel out", href: "/", icon: <IconSheet /> },
    { title: "Add a source document", body: "SOC 2, policies, past RFPs", href: "/knowledge", icon: <IconBook /> },
    { title: "Review the library", body: "Re-confirm stale answers", href: "/library", icon: <IconLibrary /> },
    { title: "Approve access requests", body: "Buyers waiting on NDA documents", href: "/trust", icon: <IconGlobe /> },
    { title: "See the numbers", body: "Hours saved and win rate", href: "/analytics", icon: <IconChart /> },
    { title: "Invite your team", body: "Experts, reviewers and admins", href: "/settings?tab=team", icon: <IconUsers /> },
  ];

  return (
    <>
      <section className="space-y-4">
        <SectionTitle title="Your AI team" description="Six agents do the research and writing. People only step in where confidence is low." />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {AGENTS.map((a, i) => (
            <div key={a.name} className={cx("relative overflow-hidden rounded-[22px] border border-white/80 p-6", TILES[i % 4])}>
              <div className="flex items-start justify-between">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-white/80 text-ink">{a.icon}</span>
                <span className="rounded-full bg-white/70 px-2.5 py-1 text-[11px] font-semibold text-ink-2">{usage ? `${fmtInt(calls(a.feature))} runs · 30d` : "—"}</span>
              </div>
              <p className="font-display mt-6 text-xl font-semibold">{a.name}</p>
              <p className="mt-1.5 text-sm text-ink-2/75">{a.does}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1.3fr_1fr]">
        <Card className="overflow-hidden">
          <CardHeader title="This week" subtitle="Questionnaire deadlines over the next seven days" />
          <div className="grid grid-cols-7 gap-2 p-5">
            {week.map(({ d, due }, i) => (
              <div key={i} className={cx("flex min-h-44 flex-col rounded-2xl border p-2.5", i === 0 ? "border-ink bg-white" : "border-hairline bg-paper/60")}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{d.toLocaleDateString(undefined, { weekday: "short" })}</p>
                <p className="font-display text-2xl font-semibold">{d.getDate()}</p>
                <div className="mt-2 space-y-1">
                  {due.map((p) => (
                    <Link key={p.id} href={`/rfps/${p.id}`} className="block truncate rounded-lg bg-peach px-1.5 py-1 text-[11px] font-medium text-orange-900 hover:bg-orange-200" title={p.client_name}>{p.client_name}</Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Team activity" subtitle="Actions per day, last 14 days" />
          <div className="px-6 pb-5 pt-6">
            <div className="flex h-40 items-end gap-1.5">
              {days14.map(({ d, n }) => (
                <div key={d.toISOString()} className="group flex flex-1 flex-col items-center justify-end gap-1" title={`${d.toLocaleDateString()}: ${n}`}>
                  <span className="text-[10px] tabular-nums text-slate-500 opacity-0 group-hover:opacity-100">{n}</span>
                  <div className="w-full rounded-t-md bg-brand-600" style={{ height: `${(n / aMax) * 120 + (n ? 4 : 2)}px`, opacity: n ? 1 : 0.15 }} />
                </div>
              ))}
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-slate-400"><span>2 weeks ago</span><span>Today</span></div>
          </div>
        </Card>
      </section>

      <section className="space-y-4">
        <SectionTitle title="Quick actions" description="The things teams do most, one click away." />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {actions.map((a) => (
            <Link key={a.title} href={a.href} className="group flex items-center gap-4 rounded-[20px] border border-hairline bg-white p-5 transition hover:-translate-y-0.5 hover:shadow-card">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-paper-2 text-ink">{a.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-ink">{a.title}</span>
                <span className="block text-sm text-slate-500">{a.body}</span>
              </span>
              <IconArrowRight className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-ink" />
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}

/* =============================================================== REVIEW */

const STATUS_PILL: Record<string, { label: string; tone: "good" | "brand" | "warn" | "crit" | "slate" }> = {
  AUTO_APPROVED: { label: "Auto-approved", tone: "good" },
  APPROVED: { label: "Approved", tone: "brand" },
  EDITED: { label: "Edited", tone: "brand" },
  PENDING_SME: { label: "Needs review", tone: "warn" },
  FAILED: { label: "Failed", tone: "crit" },
  PENDING: { label: "Queued", tone: "slate" },
  DRAFTING: { label: "Drafting", tone: "slate" },
};

export function QuestionTable({ questions, onSelect }: { questions: Question[]; onSelect: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("ALL");
  const [sort, setSort] = useState<"sheet" | "conf">("sheet");
  const rows = useMemo(() => {
    const list = questions.filter((x) => (status === "ALL" || STATUS_PILL[x.review_status]?.label === status) && (!q || `${x.question_text} ${x.final_answer ?? x.draft_answer ?? ""}`.toLowerCase().includes(q.toLowerCase())));
    return sort === "conf" ? [...list].sort((a, b) => (a.confidence_score ?? 2) - (b.confidence_score ?? 2)) : list;
  }, [questions, q, status, sort]);

  return (
    <section className="space-y-4">
      <SectionTitle title="Every question" description="The whole questionnaire in one table. Click a row to open it in the editor above." />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-hairline px-6 py-3">
          <div className="relative min-w-60 flex-1">
            <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" width={14} height={14} />
            <input className={cx(inputCls, "pl-9")} placeholder="Search questions and answers…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className={cx(inputCls, "w-44")} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="ALL">All statuses</option>
            {[...new Set(Object.values(STATUS_PILL).map((s) => s.label))].map((l) => <option key={l}>{l}</option>)}
          </select>
          <select className={cx(inputCls, "w-48")} value={sort} onChange={(e) => setSort(e.target.value as "sheet" | "conf")}>
            <option value="sheet">Workbook order</option>
            <option value="conf">Lowest confidence first</option>
          </select>
          <span className="text-xs text-slate-500">{rows.length} of {questions.length}</span>
        </div>
        <div className="max-h-[900px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-paper text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-6 py-3">Cell</th>
                <th className="px-4 py-3">Question</th>
                <th className="px-4 py-3">Answer</th>
                <th className="px-4 py-3 text-right">Conf.</th>
                <th className="px-4 py-3 text-right">Cites</th>
                <th className="px-4 py-3">Expert</th>
                <th className="px-6 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {rows.map((x) => {
                const pill = STATUS_PILL[x.review_status] ?? { label: x.review_status, tone: "slate" as const };
                const conf = x.confidence_score;
                return (
                  <tr key={x.id} onClick={() => onSelect(x.id)} className="cursor-pointer align-top hover:bg-paper/70">
                    <td className="whitespace-nowrap px-6 py-3 font-mono text-[11px] text-slate-500">{x.sheet_name}!{x.answer_cell}</td>
                    <td className="max-w-72 px-4 py-3 text-ink">{x.question_text}</td>
                    <td className="max-w-96 px-4 py-3 text-slate-600"><span className="line-clamp-2">{x.final_answer ?? x.draft_answer ?? "—"}</span></td>
                    <td className={cx("px-4 py-3 text-right font-semibold tabular-nums", conf == null ? "text-slate-400" : conf >= 0.75 ? "text-emerald-700" : conf >= 0.5 ? "text-amber-700" : "text-rose-600")}>{conf == null ? "—" : `${Math.round(conf * 100)}%`}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{x.citations.length}</td>
                    <td className="px-4 py-3">{x.assignee ? <span className="flex items-center gap-1.5"><Avatar name={x.assignee} size={20} /><span className="max-w-28 truncate text-xs">{x.assignee}</span></span> : <span className="text-xs text-slate-400">—</span>}</td>
                    <td className="px-6 py-3"><Pill tone={pill.tone}>{pill.label}</Pill></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </section>
  );
}

/* =============================================================== LIBRARY */

export function LibraryExtra() {
  const [all, setAll] = useState<LibraryEntry[] | null>(null);
  useEffect(() => void api<LibraryEntry[]>("/library").then(setAll, () => setAll([])), []);
  const list = all ?? [];
  const top = [...list].sort((a, b) => b.usage_count - a.usage_count).slice(0, 10);
  const tMax = Math.max(1, ...top.map((e) => e.usage_count));
  const cats = useMemo(() => {
    const m = new Map<string, LibraryEntry[]>();
    list.forEach((e) => m.set(e.category, [...(m.get(e.category) ?? []), e]));
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [list]);
  const growth = useMemo(() => {
    const now = new Date();
    let running = list.filter((e) => new Date(e.created_at) < new Date(now.getFullYear(), now.getMonth() - 11, 1)).length;
    return Array.from({ length: 12 }, (_, i) => {
      const s = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
      const e = new Date(now.getFullYear(), now.getMonth() - 10 + i, 1);
      const added = list.filter((x) => new Date(x.created_at) >= s && new Date(x.created_at) < e).length;
      running += added;
      return { label: s.toLocaleDateString(undefined, { month: "short" }), added, total: running };
    });
  }, [list]);
  const gMax = Math.max(1, ...growth.map((g) => g.total));

  if (!all) return <Skeleton className="h-96 rounded-[20px]" />;
  return (
    <>
      <section className="space-y-4">
        <SectionTitle title="Most reused answers" description="Your highest-leverage content. Keep these current first." />
        <Card className="overflow-hidden">
          <ol className="divide-y divide-hairline">
            {top.map((e, i) => (
              <li key={e.id} className="grid grid-cols-[32px_1fr_220px_52px] items-center gap-4 px-6 py-3.5">
                <span className={cx("grid h-8 w-8 place-items-center rounded-full text-xs font-semibold", i < 3 ? "bg-ink text-white" : "bg-paper-2 text-ink-2")}>{i + 1}</span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink">{e.question}</p>
                  <p className="truncate text-xs text-slate-500">{e.category} · {e.owner ?? "no owner"}</p>
                </div>
                <div className="h-2.5 rounded-full bg-paper-2"><div className="h-full rounded-full bg-brand-600" style={{ width: `${(e.usage_count / tMax) * 100}%` }} /></div>
                <span className="text-right text-sm font-semibold tabular-nums">{e.usage_count}×</span>
              </li>
            ))}
          </ol>
        </Card>
      </section>

      <section className="space-y-4">
        <SectionTitle title="By category" description="How much approved content you have for each topic." />
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
          {cats.map(([c, es], i) => {
            const stale = es.filter((e) => e.review_due && new Date(e.review_due) < new Date()).length;
            return (
              <div key={c} className={cx("rounded-[20px] border border-white/80 p-5", TILES[i % 4])}>
                <p className="text-sm font-semibold text-ink">{c}</p>
                <p className="font-display mt-3 text-[34px] font-semibold leading-none">{es.length}</p>
                <p className="mt-2 text-xs text-ink-2/70">{es.reduce((s, e) => s + e.usage_count, 0)} reuses{stale ? ` · ${stale} past review` : ""}</p>
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle title="Library growth" description="Approved answers in the library over the last 12 months." />
        <Card>
          <div className="px-6 pb-5 pt-8">
            <div className="flex h-52 items-end gap-2">
              {growth.map((g) => (
                <div key={g.label} className="group flex flex-1 flex-col items-center justify-end gap-1.5" title={`${g.total} total · ${g.added} added`}>
                  <span className="text-[11px] font-semibold tabular-nums text-ink opacity-0 group-hover:opacity-100">{g.total}</span>
                  <div className="flex w-full max-w-12 flex-col justify-end overflow-hidden rounded-t-lg bg-sky" style={{ height: `${(g.total / gMax) * 170 + 6}px` }}>
                    <div className="w-full bg-brand-600" style={{ height: `${g.total ? (g.added / g.total) * 100 : 0}%` }} />
                  </div>
                  <span className="text-[11px] text-slate-500">{g.label}</span>
                </div>
              ))}
            </div>
            <p className="mt-4 flex gap-4 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-sky ring-1 ring-brand-200" /> Total</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-brand-600" /> Added that month</span>
            </p>
          </div>
        </Card>
      </section>
    </>
  );
}

/* =============================================================== ANALYTICS */

export function AutomationHeatmap() {
  const [rows, setRows] = useState<{ client: string; id: string; qs: Question[] }[] | null>(null);
  useEffect(() => {
    api<ProjectSummary[]>("/rfps")
      .then((ps) => Promise.all(ps.filter((p) => p.total > 0).slice(0, 12).map((p) => api<{ questions: Question[] }>(`/rfps/${p.id}`).then((d) => ({ client: p.client_name, id: p.id, qs: d.questions })))))
      .then(setRows, () => setRows([]));
  }, []);
  const topics = useMemo(() => {
    const m = new Map<string, number>();
    (rows ?? []).forEach((r) => r.qs.forEach((q) => m.set(q.category ?? "General", (m.get(q.category ?? "General") ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t]) => t);
  }, [rows]);
  const cell = (qs: Question[], t: string) => {
    const xs = qs.filter((q) => (q.category ?? "General") === t);
    if (!xs.length) return null;
    return { rate: xs.filter((q) => q.review_status === "AUTO_APPROVED").length / xs.length, n: xs.length };
  };
  // Single-hue sequential ramp (light → dark) for magnitude.
  const shade = (r: number) => ["#eef1fd", "#d9defb", "#b9c2f6", "#8e9cef", "#6177e8", "#3b55e6"][Math.min(5, Math.floor(r * 6))];

  return (
    <section className="space-y-4">
      <SectionTitle title="Automation heatmap" description="Share of answers auto-approved, by questionnaire and topic. Darker means more automated; blank means the topic wasn't asked." />
      <Card className="overflow-hidden">
        {!rows ? <div className="p-6"><Skeleton className="h-64" /></div> : (
          <div className="overflow-x-auto p-6">
            <table className="border-separate border-spacing-1 text-xs">
              <thead>
                <tr>
                  <th />
                  {topics.map((t) => <th key={t} className="h-28 w-16 align-bottom"><span className="inline-block origin-bottom-left -rotate-45 translate-x-6 whitespace-nowrap font-medium text-slate-600">{t}</span></th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <th className="whitespace-nowrap pr-3 text-right font-medium text-ink"><Link href={`/rfps/${r.id}`} className="hover:underline">{r.client}</Link></th>
                    {topics.map((t) => {
                      const c = cell(r.qs, t);
                      return (
                        <td key={t} title={c ? `${r.client} · ${t}: ${Math.round(c.rate * 100)}% of ${c.n}` : `${t}: not asked`} className="h-11 w-16 rounded-md text-center tabular-nums" style={{ background: c ? shade(c.rate) : "transparent", color: c && c.rate >= 0.6 ? "#fff" : "#2b2f3d", border: c ? undefined : "1px dashed #e8e1d6" }}>
                          {c ? `${Math.round(c.rate * 100)}` : ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-5 flex items-center gap-2 text-[11px] text-slate-500">
              <span>0%</span>
              {[0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => <span key={r} className="h-3 w-8 rounded-sm" style={{ background: shade(r) }} />)}
              <span>100% auto-approved</span>
            </div>
          </div>
        )}
      </Card>
    </section>
  );
}

/* =============================================================== KNOWLEDGE */

export function KnowledgeExtra({ docs }: { docs: KnowledgeDoc[] | null }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [ans, setAns] = useState<CopilotAnswer | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ai, setAi] = useState<AiStatus | null>(null);
  useEffect(() => void api<AiStatus>("/ai/status").then(setAi, () => {}), []);

  async function ask(question: string) {
    if (!question.trim()) return;
    setQ(question);
    setBusy(true);
    setErr(null);
    try {
      setAns(await postJson<CopilotAnswer>("/ai/copilot", { question, history: [] }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const types = useMemo(() => {
    const m = new Map<string, number>();
    (docs ?? []).forEach((d) => m.set(d.doc_type, (m.get(d.doc_type) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [docs]);

  return (
    <>
      <section className="overflow-hidden rounded-[28px] border border-hairline bg-wash">
        <div className="grid gap-8 p-8 lg:grid-cols-[1fr_1.4fr] lg:p-12">
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-2"><span className="h-2 w-2 bg-brand-600" /> Test retrieval</p>
            <h2 className="font-display mt-4 text-4xl font-semibold leading-tight">Ask your <span className="text-glow">knowledge base</span></h2>
            <p className="mt-4 text-ink-2/75">Try a question a buyer would ask. The answer is drafted only from current sources, with citations, exactly as the drafting agent would.</p>
            <div className="mt-6 flex flex-wrap gap-2">
              {["What is your RTO and RPO?", "Do you encrypt data at rest?", "Where is customer data hosted?", "How often do you run penetration tests?"].map((s) => (
                <button key={s} onClick={() => void ask(s)} className="rounded-full border border-hairline bg-white px-3 py-1.5 text-xs text-ink-2 hover:border-ink">{s}</button>
              ))}
            </div>
            {ai && <p className="mt-6 text-xs text-slate-500">Model: {ai.chat_model} · Reranker: {ai.reranker ?? "off"}</p>}
          </div>
          <div className="rounded-[22px] border border-hairline bg-white p-5">
            <form onSubmit={(e) => { e.preventDefault(); void ask(q); }} className="flex gap-2">
              <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask anything about your security posture…" />
              <Button variant="primary" type="submit" disabled={busy || !q.trim()}>{busy ? "Thinking…" : "Ask"}</Button>
            </form>
            <div className="mt-4 min-h-48">
              {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
              {!ans && !err && !busy && <p className="py-14 text-center text-sm text-slate-400">Answers appear here with their sources.</p>}
              {busy && <div className="space-y-2 py-4"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-2/3" /></div>}
              {ans && !busy && (
                <div className="space-y-4 animate-fade-in">
                  <div className="flex items-center gap-2"><Pill tone={ans.confidence_score >= 0.75 ? "good" : "warn"}>{Math.round(ans.confidence_score * 100)}% confident</Pill><span className="text-xs text-slate-500">{ans.citations.length} source{ans.citations.length === 1 ? "" : "s"}</span></div>
                  <p className="text-[15px] leading-relaxed text-ink">{ans.answer}</p>
                  <ul className="space-y-2">
                    {ans.citations.map((c, i) => (
                      <li key={c.chunk_id + i} className="rounded-xl bg-paper px-3 py-2 text-xs">
                        <p className="font-semibold text-ink">{c.document}{c.section ? ` · ${c.section}` : ""}{c.page ? ` · p. ${c.page}` : ""}</p>
                        <p className="mt-0.5 text-slate-600">“{c.quote}”</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle title="Source library" description="Every document the agents can cite, with its AI summary." action={<span className="flex flex-wrap gap-2">{types.map(([t, n]) => <Pill key={t}>{t} · {n}</Pill>)}</span>} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(docs ?? []).map((d, i) => (
            <article key={d.id} className={cx("flex flex-col rounded-[22px] border border-hairline bg-white p-6", d.expired && "opacity-60")}>
              <div className="flex items-start justify-between gap-3">
                <span className={cx("grid h-10 w-10 place-items-center rounded-xl", TILES[i % 4])}><IconFile /></span>
                {d.expired ? <Pill tone="crit">Expired</Pill> : <Pill tone="good">Citable</Pill>}
              </div>
              <h3 className="font-display mt-4 text-lg font-semibold leading-snug">{d.title}</h3>
              <p className="mt-0.5 text-xs text-slate-500">{d.domain} · v{d.version} · {d.chunk_count} passages</p>
              <p className="mt-3 line-clamp-4 text-sm leading-relaxed text-ink-2/80">{d.summary ?? "No summary yet. Run auto-tag to generate one."}</p>
              <p className="mt-auto pt-4 text-xs text-slate-400">{d.expires_at ? `Valid until ${new Date(d.expires_at).toLocaleDateString()}` : "No expiry date"}</p>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

/* =============================================================== TRUST ADMIN */

export function TrustAdminExtra({ data }: { data: TrustAdmin }) {
  return (
    <>
      <section className="space-y-4">
        <SectionTitle title="Live preview" description="Exactly what buyers see right now. Save changes below to update it." action={<Link href="/trust-center" target="_blank" className="text-sm font-medium text-brand-700 hover:underline">Open in a new tab</Link>} />
        <div className="overflow-hidden rounded-[24px] border border-hairline bg-white shadow-card">
          <div className="flex items-center gap-2 border-b border-hairline bg-paper px-4 py-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-300" /><span className="h-2.5 w-2.5 rounded-full bg-amber-300" /><span className="h-2.5 w-2.5 rounded-full bg-emerald-300" />
            <span className="ml-3 flex-1 truncate rounded-full bg-white px-3 py-1 text-xs text-slate-500">/trust-center</span>
          </div>
          {data.profile.published ? (
            <div className="h-[900px] overflow-hidden">
              <iframe title="Trust Center preview" src="/trust-center" className="h-[1500px] w-[166.66%] origin-top-left scale-[0.6] border-0" />
            </div>
          ) : (
            <p className="px-6 py-24 text-center text-sm text-slate-500">The page is unpublished. Publish it to preview.</p>
          )}
        </div>
      </section>

      <section className="space-y-4">
        <SectionTitle title="Access log" description="Every request, who decided it and when. Approved links expire after 30 days." />
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-paper text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
              <tr><th className="px-6 py-3">Requester</th><th className="px-4 py-3">Company</th><th className="px-4 py-3">Reason</th><th className="px-4 py-3">Requested</th><th className="px-4 py-3">Decision</th><th className="px-6 py-3">Link expires</th></tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {data.requests.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="px-6 py-3"><p className="font-medium text-ink">{r.name}</p><p className="text-xs text-slate-500">{r.email}</p></td>
                  <td className="px-4 py-3">{r.company}</td>
                  <td className="max-w-64 px-4 py-3 text-slate-600"><span className="line-clamp-2">{r.reason || "—"}</span></td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{relativeTime(r.created_at)}</td>
                  <td className="px-4 py-3"><Pill tone={r.status === "APPROVED" ? "good" : r.status === "DENIED" ? "crit" : "warn"}>{r.status.toLowerCase()}</Pill>{r.decided_by && <p className="mt-1 text-[11px] text-slate-500">by {r.decided_by}</p>}</td>
                  <td className="whitespace-nowrap px-6 py-3 text-xs text-slate-500">{r.expires_at ? new Date(r.expires_at).toLocaleDateString() : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>
    </>
  );
}

/* =============================================================== PUBLIC TRUST CENTER */

export function TrustAtAGlance({ profile, docs, onRequest }: { profile: TrustProfile; docs: { title: string; access: string }[]; onRequest: () => void }) {
  const docFor = (name: string) => docs.find((d) => d.title.toLowerCase().includes(name.toLowerCase().split(" ")[0]!.replace(/[^a-z0-9]/gi, "").slice(0, 4)));
  return (
    <section className="border-t border-hairline bg-white py-24">
      <div className="mx-auto max-w-6xl px-6">
        <div className="max-w-2xl">
          <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-2"><span className="h-2 w-2 bg-brand-600" /> At a glance</p>
          <h2 className="font-display mt-4 text-4xl font-semibold leading-tight sm:text-[46px]">Everything your review needs, in one table</h2>
          <p className="mt-4 text-lg text-ink-2/70">Paste this into your vendor assessment, or request the evidence behind any row.</p>
        </div>
        <div className="mt-12 overflow-hidden rounded-[24px] border border-hairline">
          <table className="w-full text-[15px]">
            <thead className="bg-paper text-left text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-2/60">
              <tr><th className="px-7 py-4">Framework</th><th className="px-4 py-4">Status</th><th className="px-4 py-4">Scope</th><th className="px-7 py-4 text-right">Evidence</th></tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {profile.certifications.map((c) => {
                const d = docFor(c.name);
                return (
                  <tr key={c.name}>
                    <td className="px-7 py-5 font-display font-semibold">{c.name}</td>
                    <td className="px-4 py-5"><span className={cx("rounded-full px-2.5 py-1 text-xs font-medium", c.status === "IN_PROGRESS" ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-700")}>{c.status === "IN_PROGRESS" ? "In progress" : c.status === "CERTIFIED" ? "Certified" : "Compliant"}</span></td>
                    <td className="px-4 py-5 text-sm text-ink-2/70">{c.detail}</td>
                    <td className="px-7 py-5 text-right">
                      {d ? (
                        <button onClick={onRequest} className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink hover:underline">{d.access === "NDA" ? "Request report" : "Download"} <IconArrowRight /></button>
                      ) : <span className="text-sm text-ink-2/40">On request</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-10 grid gap-4 sm:grid-cols-3">
          {[
            { t: "Questionnaire already answered?", b: "Most of the SIG Lite and CAIQ are covered by the documents above.", icon: <IconCheckCircle /> },
            { t: "Need a custom answer?", b: `Email ${profile.contact_email || "our security team"} and we'll reply within two business days.`, icon: <IconMessage /> },
            { t: "Want everything at once?", b: "Request access and you'll get one link to every NDA document.", icon: <IconPlus /> },
          ].map((x, i) => (
            <div key={x.t} className={cx("rounded-[22px] border border-white/80 p-6", TILES[i % 4])}>
              <span className="grid h-10 w-10 place-items-center rounded-full bg-white/80">{x.icon}</span>
              <p className="font-display mt-4 text-lg font-semibold">{x.t}</p>
              <p className="mt-1 text-sm text-ink-2/75">{x.b}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* =============================================================== SETTINGS */

export function AutomationPipeline() {
  const [ai, setAi] = useState<AiStatus | null>(null);
  useEffect(() => void api<AiStatus>("/ai/status").then(setAi, () => {}), []);
  const th = Math.round((ai?.confidence_threshold ?? 0.75) * 100);
  const steps = [
    { n: "01", t: "Parse", b: "Questions and answer cells are detected in every sheet." },
    { n: "02", t: "Retrieve", b: `Hybrid vector + keyword search${ai?.reranker ? `, reranked by ${ai.reranker}` : ""}.` },
    { n: "03", t: "Draft", b: `${ai?.chat_model ?? "The chat model"} writes from quoted sources only.` },
    { n: "04", t: "Verify", b: "Unsupported claims are rejected and redrafted once." },
    { n: "05", t: "Route", b: `≥ ${th}% confidence is auto-approved; below goes to an expert.` },
    { n: "06", t: "Export", b: "Answers are written back into the original workbook." },
  ];
  return (
    <Card className="overflow-hidden">
      <CardHeader title="How automation runs" subtitle="The pipeline every questionnaire goes through, with your current settings" />
      <ol className="grid grid-cols-1 gap-px bg-hairline sm:grid-cols-2 xl:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.n} className={cx("p-6", i === 4 ? "bg-peach" : "bg-white")}>
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-ink text-[11px] font-semibold text-white">{s.n}</span>
            <p className="font-display mt-4 text-lg font-semibold">{s.t}</p>
            <p className="mt-1 text-sm text-slate-600">{s.b}</p>
          </li>
        ))}
      </ol>
    </Card>
  );
}
