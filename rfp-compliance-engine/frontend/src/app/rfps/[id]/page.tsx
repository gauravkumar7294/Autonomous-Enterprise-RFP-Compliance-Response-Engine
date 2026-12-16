"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AiRewrite } from "@/components/AiAssist";
import { CitationDrawer } from "@/components/CitationDrawer";
import { InsightsPanel } from "@/components/InsightsPanel";
import { GoNoGoPanel, QuestionCollab } from "@/components/Collaboration";
import { QuestionTable } from "@/components/sections/Extra";
import { ReviewMore, type DealFields } from "@/components/sections/ReviewMore";
import { ConfidenceBadge, ProjectStatus, ReviewPill } from "@/components/ConfidenceBadge";
import { IconAlert, IconCheck, IconCheckCircle, IconChevronLeft, IconChevronRight, IconDownload, IconFile, IconInbox, IconPencil, IconQuote, IconRefresh, IconSearch, IconSparkles, IconUpload } from "@/components/icons";
import { inputCls } from "@/components/Dropzone";
import { Avatar, Button, Card, cx, EmptyState, SegmentBar, Skeleton } from "@/components/ui";
import { api, downloadProject, postJson, type Citation, type Question } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { usePoll } from "@/lib/usePoll";

interface Detail {
  project: { id: string; client_name: string; original_filename: string; status: string; output_file_key: string | null; error: string | null } & DealFields;
  questions: Question[];
}

type Filter = "all" | "review" | "auto" | "done";
const FILTERS: [Filter, string][] = [
  ["review", "Needs review"],
  ["auto", "Auto-approved"],
  ["done", "Approved"],
  ["all", "All"],
];

function matches(q: Question, f: Filter) {
  if (f === "review") return q.review_status === "PENDING_SME" || q.review_status === "FAILED";
  if (f === "auto") return q.review_status === "AUTO_APPROVED";
  if (f === "done") return q.review_status === "APPROVED" || q.review_status === "EDITED";
  return true;
}

const FORMAT_LABEL: Record<string, string> = { YES_NO: "Yes / No", YES_NO_EXPLAIN: "Yes / No + explanation", FREE_TEXT: "Free text" };

function ConfidenceRing({ score }: { score: number | null }) {
  const pct = score == null ? 0 : Math.round(score * 100);
  const r = 22;
  const c = 2 * Math.PI * r;
  const tone = score == null ? "stroke-slate-300" : score >= 0.75 ? "stroke-emerald-500" : score >= 0.4 ? "stroke-amber-500" : "stroke-rose-500";
  const label = score == null ? "Not drafted" : score >= 0.75 ? "High confidence" : score >= 0.4 ? "Needs a second look" : "Low confidence";
  return (
    <div className="flex items-center gap-3">
      <svg width="56" height="56" viewBox="0 0 56 56" className="-rotate-90" aria-hidden>
        <circle cx="28" cy="28" r={r} className="fill-none stroke-slate-100" strokeWidth="5" />
        <circle cx="28" cy="28" r={r} className={cx("fill-none transition-all duration-700", tone)} strokeWidth="5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (c * pct) / 100} />
      </svg>
      <div>
        <p className="text-lg font-semibold leading-none tabular-nums">{score == null ? "—" : `${pct}%`}</p>
        <p className="mt-1 text-xs text-slate-500">{label}</p>
      </div>
    </div>
  );
}

function ReviewWorkspace() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const { can } = useAuth();
  const canReview = can("REVIEWER");
  const fetcher = useCallback(() => api<Detail>(`/rfps/${id}`), [id]);
  const busy = useCallback((d: Detail | null) => !d || ["PARSING", "DRAFTING", "EXPORTING"].includes(d.project.status) || d.questions.some((q) => q.review_status === "DRAFTING"), []);
  const { data, error, refresh } = usePoll(fetcher, busy, 1200);

  const [filter, setFilter] = useState<Filter>("review");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(search.get("q"));
  const [editText, setEditText] = useState("");
  const [citation, setCitation] = useState<Citation | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const rows = useMemo(() => {
    const q = query.toLowerCase();
    return (data?.questions ?? []).filter((x) => matches(x, filter) && (!q || `${x.question_text} ${x.row_context} ${x.answer_cell}`.toLowerCase().includes(q)));
  }, [data, filter, query]);
  const selected = data?.questions.find((q) => q.id === selectedId) ?? null;

  // Default selection: first row in the current view.
  useEffect(() => {
    if (!selectedId && rows[0]) setSelectedId(rows[0].id);
  }, [rows, selectedId]);

  useEffect(() => {
    if (selected) setEditText(selected.final_answer ?? selected.draft_answer ?? "");
    // Reset only when switching rows (or when a draft first lands), not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.draft_answer]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const move = useCallback(
    (dir: 1 | -1) => {
      if (!rows.length) return;
      const idx = rows.findIndex((r) => r.id === selectedId);
      const next = rows[Math.min(rows.length - 1, Math.max(0, idx + dir))];
      if (next) setSelectedId(next.id);
    },
    [rows, selectedId],
  );

  // j / k keyboard navigation (ignored while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "TEXTAREA" || t.tagName === "INPUT") return;
      if (e.key === "j" || e.key === "ArrowDown") move(1);
      if (e.key === "k" || e.key === "ArrowUp") move(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move]);

  async function review(action: "approve" | "edit") {
    if (!selected) return;
    setSaving(true);
    try {
      await postJson(`/questions/${selected.id}/review`, { action, answer: action === "edit" ? editText : undefined });
      // Jump to the next row still needing review.
      const next = data?.questions.find((q) => q.id !== selected.id && (q.review_status === "PENDING_SME" || q.review_status === "FAILED"));
      await refresh();
      setSelectedId(next?.id ?? selected.id);
      setToast(action === "edit" ? "Edit saved and approved" : "Answer approved");
    } finally {
      setSaving(false);
    }
  }

  async function redraft() {
    if (!selected) return;
    await postJson(`/questions/${selected.id}/redraft`, {});
    setToast("Re-drafting with fresh retrieval…");
    await refresh();
  }

  async function redraftFlagged() {
    const r = await postJson<{ requeued: number }>(`/rfps/${id}/redraft-flagged`, {});
    setToast(r.requeued ? `Re-drafting ${r.requeued} flagged answer${r.requeued === 1 ? "" : "s"} with the latest knowledge base` : "Nothing to re-draft");
    await refresh();
  }

  /** Jump from an insight's question ref (e.g. "OP-03") to that row. */
  function jumpTo(ref: string) {
    const q = data?.questions.find((x) => x.row_context.split("|")[0]?.trim() === ref || x.answer_cell === ref);
    if (!q) return;
    setFilter("all");
    setQuery("");
    setSelectedId(q.id);
  }

  async function exportNow() {
    await postJson(`/rfps/${id}/export`, {});
    setToast("Approved answers written to the workbook");
    setTimeout(() => void refresh(), 800);
  }

  if (error)
    return (
      <Card>
        <EmptyState icon={<IconAlert />} title="Couldn't load this questionnaire" description={error} action={<Link href="/"><Button>Back to projects</Button></Link>} />
      </Card>
    );
  if (!data)
    return (
      <div className="space-y-6">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-16 w-full" />
        <div className="grid grid-cols-5 gap-6">
          <Skeleton className="col-span-2 h-[60vh]" />
          <Skeleton className="col-span-3 h-[60vh]" />
        </div>
      </div>
    );

  const qs = data.questions;
  const counts = {
    all: qs.length,
    review: qs.filter((q) => matches(q, "review")).length,
    auto: qs.filter((q) => matches(q, "auto")).length,
    done: qs.filter((q) => matches(q, "done")).length,
  };
  const queued = qs.filter((q) => q.review_status === "PENDING" || q.review_status === "DRAFTING").length;
  const resolved = counts.auto + counts.done;
  const edited = !!selected && editText.trim() !== (selected.final_answer ?? selected.draft_answer ?? "").trim();
  const drafting = data.project.status === "DRAFTING" || data.project.status === "PARSING";
  const selectedIdx = rows.findIndex((r) => r.id === selectedId);
  const isFinal = selected && ["AUTO_APPROVED", "APPROVED", "EDITED"].includes(selected.review_status);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="space-y-4">
        <Link href="/" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800">
          <IconChevronLeft width={14} height={14} /> All questionnaires
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight">{data.project.client_name}</h1>
              <ProjectStatus status={data.project.status} />
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-500">
              <IconFile width={14} height={14} /> {data.project.original_filename}
            </p>
            {data.project.error && (
              <p className="mt-2 flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
                <IconAlert /> {data.project.error}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canReview && counts.review > 0 && !drafting && (
              <Button onClick={() => void redraftFlagged()} title="Re-run the drafting agent on every row still needing review">
                <IconRefresh /> Re-draft flagged ({counts.review})
              </Button>
            )}
            <Button onClick={() => void exportNow()} disabled={!resolved || !canReview}>
              <IconUpload /> Export approved
            </Button>
            <Button variant="primary" onClick={() => void downloadProject(id, data.project.client_name)} disabled={!data.project.output_file_key}>
              <IconDownload /> Download workbook
            </Button>
          </div>
        </div>

        {/* Progress strip */}
        <Card className="px-5 py-4">
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <div className="min-w-[220px] flex-1">
              <div className="mb-2 flex items-baseline justify-between text-xs">
                <span className="font-medium text-slate-700">
                  {drafting ? (
                    <span className="inline-flex items-center gap-1.5 text-sky-700">
                      <IconSparkles width={14} height={14} className="animate-pulse" /> Drafting answers… {qs.length - queued}/{qs.length}
                    </span>
                  ) : (
                    `${resolved} of ${qs.length} answers ready`
                  )}
                </span>
                <span className="tabular-nums text-slate-500">{qs.length ? Math.round((resolved / qs.length) * 100) : 0}%</span>
              </div>
              <SegmentBar
                className="h-2.5"
                total={qs.length}
                segments={[
                  { label: "Auto-approved", value: counts.auto, className: "bg-emerald-500" },
                  { label: "Human-approved", value: counts.done, className: "bg-brand-500" },
                  { label: "Needs review", value: counts.review, className: "bg-amber-400" },
                  { label: "Queued", value: queued, className: "bg-sky-200" },
                ]}
              />
            </div>
            {[
              ["Questions", counts.all, "bg-slate-300"],
              ["Auto-approved", counts.auto, "bg-emerald-500"],
              ["Human-approved", counts.done, "bg-brand-500"],
              ["Needs review", counts.review, "bg-amber-400"],
            ].map(([label, n, dot]) => (
              <div key={label as string}>
                <p className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                  <span className={cx("h-2 w-2 rounded-sm", dot as string)} /> {label}
                </p>
                <p className="mt-0.5 text-xl font-semibold tabular-nums">{n}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <InsightsPanel projectId={id} canGenerate={canReview} ready={!drafting && qs.length > 0} onJump={jumpTo} />

      <GoNoGoPanel projectId={id} canGenerate={canReview} ready={!drafting && qs.length > 0} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* Question list */}
        <Card className="flex max-h-[calc(100vh-140px)] min-h-[420px] flex-col overflow-hidden lg:sticky lg:top-20">
          <div className="space-y-3 border-b border-slate-100 p-3">
            <div className="flex gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
              {FILTERS.map(([f, label]) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={cx(
                    "flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors",
                    filter === f ? "bg-ink text-white shadow-sm" : "text-slate-500 hover:text-slate-800",
                  )}
                >
                  {label}
                  <span className={cx("rounded px-1 text-[10px] tabular-nums", f === "review" && counts.review ? "bg-amber-100 text-amber-800" : "text-slate-400")}>{counts[f]}</span>
                </button>
              ))}
            </div>
            <div className="relative">
              <IconSearch width={14} height={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search questions, IDs, cells…" className={cx(inputCls, "h-8 pl-8 text-xs")} />
            </div>
          </div>
          <ul className="scroll-thin flex-1 divide-y divide-slate-100 overflow-y-auto">
            {rows.length === 0 && (
              <li>
                <EmptyState
                  icon={filter === "review" ? <IconCheckCircle /> : <IconInbox />}
                  title={filter === "review" && !query ? "Review queue is clear" : "Nothing here"}
                  description={filter === "review" && !query ? (drafting ? "Rows that need a human will show up here as drafts finish." : "Every answer is grounded and approved.") : undefined}
                />
              </li>
            )}
            {rows.map((q) => {
              const active = q.id === selectedId;
              return (
                <li key={q.id}>
                  <button
                    onClick={() => setSelectedId(q.id)}
                    className={cx("relative w-full px-4 py-3 text-left transition-colors", active ? "bg-brand-50/70" : "hover:bg-slate-50")}
                  >
                    {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-brand-600" />}
                    <div className="mb-1.5 flex items-center gap-2 text-[11px] text-slate-500">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">{q.row_context.split("|")[0]?.trim() || q.answer_cell}</span>
                      {q.category && <span className="truncate">{q.category}</span>}
                      <span className="ml-auto flex shrink-0 items-center gap-2">
                        <ConfidenceBadge score={q.confidence_score} />
                        <ReviewPill status={q.review_status} />
                      </span>
                    </div>
                    <p className={cx("line-clamp-2 text-[13px] leading-snug", active ? "font-medium text-slate-900" : "text-slate-700")}>{q.question_text}</p>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/50 px-4 py-2 text-[11px] text-slate-500">
            <span>
              {rows.length} {rows.length === 1 ? "question" : "questions"}
            </span>
            <span className="flex items-center gap-1">
              <kbd className="rounded border border-slate-200 bg-white px-1 font-sans">j</kbd>
              <kbd className="rounded border border-slate-200 bg-white px-1 font-sans">k</kbd> to navigate
            </span>
          </div>
        </Card>

        {/* Review panel */}
        <section>
          {!selected ? (
            <Card>
              <EmptyState icon={<IconPencil />} title="Select a question" description="Review the drafted answer, check its sources and approve or edit it." />
            </Card>
          ) : (
            <Card key={selected.id} className="animate-fade-in overflow-hidden">
              {/* Question */}
              <div className="border-b border-slate-100 p-6">
                <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  <span className="rounded-full bg-paper-2 px-2 py-0.5 font-mono text-slate-600">
                    {selected.sheet_name}!{selected.question_cell} → {selected.answer_cell}
                  </span>
                  {selected.row_context && <span className="rounded-full bg-paper-2 px-2 py-0.5">{selected.row_context}</span>}
                  <span className="rounded-full bg-paper-2 px-2 py-0.5">{FORMAT_LABEL[selected.answer_format] ?? selected.answer_format.replaceAll("_", " ").toLowerCase()}</span>
                  <span className="ml-auto flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => move(-1)} disabled={selectedIdx <= 0} aria-label="Previous question">
                      <IconChevronLeft />
                    </Button>
                    <span className="tabular-nums">
                      {selectedIdx + 1} / {rows.length}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => move(1)} disabled={selectedIdx < 0 || selectedIdx >= rows.length - 1} aria-label="Next question">
                      <IconChevronRight />
                    </Button>
                  </span>
                </div>
                <h2 className="text-lg font-semibold leading-snug tracking-tight text-slate-900">{selected.question_text}</h2>
              </div>

              {/* Meta row */}
              <div className="grid grid-cols-1 divide-y divide-slate-100 border-b border-slate-100 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <div className="px-6 py-4">
                  <ConfidenceRing score={selected.confidence_score} />
                </div>
                <div className="px-6 py-4">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Status</p>
                  <div className="mt-2">
                    <ReviewPill status={selected.review_status} />
                  </div>
                  {selected.reviewed_by && (
                    <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
                      <Avatar name={selected.reviewed_by} size={18} /> {selected.reviewed_by}
                    </p>
                  )}
                </div>
                <div className="px-6 py-4">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Grounding</p>
                  <p className={cx("mt-2 flex items-center gap-1.5 text-sm font-medium", selected.citations.length ? "text-emerald-700" : "text-rose-600")}>
                    {selected.citations.length ? <IconCheckCircle width={15} height={15} /> : <IconAlert width={15} height={15} />}
                    {selected.citations.length ? `${selected.citations.length} cited source${selected.citations.length > 1 ? "s" : ""}` : "No sources"}
                  </p>
                </div>
              </div>

              {/* Answer */}
              <div className="space-y-4 p-6">
                {selected.review_status === "DRAFTING" || selected.review_status === "PENDING" ? (
                  <div className="space-y-2 rounded-xl border border-sky-100 bg-sky-50/50 p-5">
                    <p className="flex items-center gap-2 text-sm font-medium text-sky-800">
                      <IconSparkles className="animate-pulse" /> {selected.review_status === "DRAFTING" ? "Drafting from your knowledge base…" : "Queued for drafting"}
                    </p>
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-3 w-5/6" />
                    <Skeleton className="h-3 w-2/3" />
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="mb-2 flex items-center justify-between">
                        <label htmlFor="answer" className="text-xs font-semibold text-slate-700">
                          Answer
                        </label>
                        {edited && <span className="text-[11px] font-medium text-brand-600">Unsaved edits</span>}
                      </div>
                      <textarea
                        id="answer"
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        readOnly={!canReview}
                        rows={6}
                        className="w-full resize-y rounded-xl border border-slate-200 bg-white p-4 text-sm leading-relaxed text-slate-800 shadow-sm transition-shadow focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-100"
                      />
                      <div className="mt-1.5 flex items-start justify-between gap-3">
                        {canReview ? <AiRewrite questionId={selected.id} text={editText} onAccept={setEditText} /> : <span />}
                        <p className="shrink-0 text-[11px] tabular-nums text-slate-400">{editText.length} chars</p>
                      </div>
                    </div>

                    {selected.guardrail_notes && (
                      <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                        <IconAlert className="mt-0.5 shrink-0 text-amber-600" />
                        <div>
                          <p className="text-xs font-semibold text-amber-900">Reviewer note from the verifier</p>
                          <p className="mt-0.5 text-xs leading-relaxed text-amber-900/80">{selected.guardrail_notes}</p>
                        </div>
                      </div>
                    )}

                    {!canReview ? (
                      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">You have view-only access. Ask an admin for the Reviewer role to approve answers.</p>
                    ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {edited ? (
                        <Button variant="primary" disabled={saving || !editText.trim()} onClick={() => void review("edit")}>
                          <IconCheck /> Save edit & approve
                        </Button>
                      ) : (
                        <Button variant="success" disabled={saving || !selected.draft_answer || !!isFinal} onClick={() => void review("approve")}>
                          <IconCheck /> {isFinal ? "Approved" : "Approve answer"}
                        </Button>
                      )}
                      {edited && (
                        <Button variant="ghost" onClick={() => setEditText(selected.final_answer ?? selected.draft_answer ?? "")}>
                          Discard
                        </Button>
                      )}
                      <Button onClick={() => void redraft()} className="ml-auto">
                        <IconRefresh /> Re-draft
                      </Button>
                    </div>
                    )}
                  </>
                )}
              </div>

              {/* Sources */}
              <div className="border-t border-slate-100 bg-slate-50/60 p-6">
                <p className="mb-3 text-xs font-semibold text-slate-700">Sources · {selected.citations.length}</p>
                {selected.citations.length === 0 && (
                  <p className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-5 text-center text-xs text-slate-500">
                    No supporting passages were found in approved, unexpired documents.
                  </p>
                )}
                <ul className="space-y-2">
                  {selected.citations.map((c, i) => (
                    <li key={`${c.chunk_id}-${i}`}>
                      <button
                        onClick={() => setCitation(c)}
                        className="group w-full rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition-all hover:border-brand-300 hover:shadow-card"
                      >
                        <div className="flex items-start gap-3">
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand-50 text-xs font-semibold text-brand-700">{i + 1}</span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-slate-900">{c.document}</p>
                            <p className="text-[11px] text-slate-500">
                              {[c.section && `§ ${c.section}`, c.page && `p. ${c.page}`].filter(Boolean).join(" · ")}
                            </p>
                            <p className="mt-2 flex gap-1.5 text-xs leading-relaxed text-slate-600">
                              <IconQuote width={13} height={13} className="mt-0.5 shrink-0 text-slate-300" />
                              <span className="line-clamp-2">{c.quote}</span>
                            </p>
                          </div>
                          <IconChevronRight className="mt-1 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-500" />
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <QuestionCollab question={selected} canReview={canReview} onUseAnswer={setEditText} />
            </Card>
          )}
        </section>
      </div>

      <QuestionTable
        questions={qs}
        onSelect={(qid) => {
          setFilter("all");
          setSelectedId(qid);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />

      <ReviewMore
        projectId={id}
        deal={data.project}
        questions={qs}
        canEdit={canReview}
        onChanged={() => void refresh()}
        onSelect={(qid) => {
          setFilter("all");
          setSelectedId(qid);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />

      <CitationDrawer citation={citation} onClose={() => setCitation(null)} />

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-medium text-white shadow-pop animate-fade-in">
          <IconCheckCircle className="text-emerald-400" /> {toast}
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <ReviewWorkspace />
    </Suspense>
  );
}
