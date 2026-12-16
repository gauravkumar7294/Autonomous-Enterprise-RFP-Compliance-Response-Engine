"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { inputCls, Modal } from "@/components/Dropzone";
import { IconAlert, IconCheckCircle, IconClock, IconCopy, IconLibrary, IconPencil, IconPlus, IconRefresh, IconSearch, IconSparkles, IconTrash } from "@/components/icons";
import { Avatar, Button, Card, CardHeader, cx, EmptyState, Hero, HeroStat, Pill, SectionTitle, Skeleton, relativeTime } from "@/components/ui";
import { api, postJson, sendJson, type LibraryEntry, type LibraryStats } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { LibraryExtra } from "@/components/sections/Extra";
import { LibraryMore } from "@/components/sections/LibraryMore";

type Filter = "ALL" | "STALE" | "NEEDS_REVIEW";
const CATEGORIES = ["Access control", "AI governance", "Compliance", "Encryption", "Incident response", "People", "Privacy", "Resilience", "Retention", "Testing", "General"];

const fmtDate = (d: string | null) => (d ? new Date(d + (d.length === 10 ? "T00:00:00" : "")).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");

export default function LibraryPage() {
  const { can } = useAuth();
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<LibraryEntry | "new" | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (filter !== "ALL") params.set("status", filter);
    if (category) params.set("category", category);
    const [list, st] = await Promise.all([api<LibraryEntry[]>(`/library?${params}`), api<LibraryStats>("/library/stats")]);
    setEntries(list);
    setStats(st);
  }, [q, filter, category]);

  useEffect(() => {
    const t = setTimeout(() => void load().catch(() => setEntries([])), 200);
    return () => clearTimeout(t);
  }, [load]);

  const byCategory = useMemo(() => {
    const m = new Map<string, { n: number; uses: number }>();
    (entries ?? []).forEach((e) => {
      const c = m.get(e.category) ?? { n: 0, uses: 0 };
      c.n++;
      c.uses += e.usage_count;
      m.set(e.category, c);
    });
    return [...m.entries()].sort((a, b) => b[1].uses - a[1].uses);
  }, [entries]);
  const maxUses = Math.max(1, ...byCategory.map(([, c]) => c.uses));
  const topOwners = useMemo(() => {
    const m = new Map<string, number>();
    (entries ?? []).forEach((e) => e.owner && m.set(e.owner, (m.get(e.owner) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [entries]);

  async function verify(e: LibraryEntry) {
    await postJson(`/library/${e.id}/verify`, {});
    await load();
  }
  async function remove(e: LibraryEntry) {
    if (!confirm("Delete this answer from the library?")) return;
    await sendJson("DELETE", `/library/${e.id}`);
    await load();
  }
  async function copy(e: LibraryEntry) {
    await navigator.clipboard?.writeText(e.answer).catch(() => {});
    void postJson(`/library/${e.id}/use`, {}).catch(() => {});
    setCopied(e.id);
    setTimeout(() => setCopied(null), 1500);
  }

  const health = stats ? Math.round(((stats.total - stats.stale - stats.needs_review) / Math.max(1, stats.total)) * 100) : null;

  return (
    <div className="space-y-10 animate-fade-in">
      <Hero
        eyebrow="Answer library"
        title={<>Answer once. <span className="text-glow">Reuse everywhere.</span></>}
        description="Every answer a reviewer approves is saved here with an owner and a review date. Drafting checks the library first, so approved wording is reused instead of rewritten."
        actions={
          can("REVIEWER") && (
            <Button variant="primary" onClick={() => setEditing("new")}>
              <IconPlus /> Add answer
            </Button>
          )
        }
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <HeroStat label="Approved answers" value={stats?.total ?? "—"} hint="Ready to reuse" />
          <HeroStat label="Times reused" value={stats?.reuse.toLocaleString() ?? "—"} hint="Across all questionnaires" />
          <HeroStat label="Past review date" value={stats?.stale ?? "—"} hint="Re-confirm or update" />
          <HeroStat label="Content health" value={health == null ? "—" : `${health}%`} hint="Current and approved" />
        </div>
      </Hero>

      {stats && stats.stale + stats.needs_review > 0 && (
        <div className="flex flex-wrap items-center gap-4 rounded-[20px] border border-orange-200/70 bg-peach/70 px-5 py-4">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-orange-700">
            <IconClock />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-amber-900">
              {stats.stale} answer{stats.stale === 1 ? "" : "s"} past review date · {stats.needs_review} flagged for review
            </p>
            <p className="text-sm text-amber-800/80">Stale answers are still shown to reviewers but never auto-approved. Re-confirm them to keep automation high.</p>
          </div>
          <Button size="sm" onClick={() => setFilter("STALE")}>Show stale answers</Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_320px]">
        <section className="space-y-4">
          <SectionTitle title="Library" description="Search by question, answer or tag. Copying an answer counts as a reuse." />
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3">
              <div className="flex gap-1 rounded-full bg-paper-2 p-1">
                {(
                  [
                    ["ALL", "All"],
                    ["STALE", "Past review date"],
                    ["NEEDS_REVIEW", "Needs review"],
                  ] as const
                ).map(([k, label]) => (
                  <button key={k} onClick={() => setFilter(k)} className={cx("rounded-full px-3 py-1.5 text-xs font-medium transition", filter === k ? "bg-ink text-white shadow-sm" : "text-slate-500 hover:text-ink")}>
                    {label}
                  </button>
                ))}
              </div>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className={cx(inputCls, "h-9 w-44")} aria-label="Category">
                <option value="">All categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <label className="relative ml-auto w-full sm:w-72">
                <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search answers…" className={cx(inputCls, "pl-9")} />
              </label>
            </div>

            {!entries ? (
              <div className="space-y-3 p-5">
                {Array.from({ length: 5 }, (_, i) => (
                  <Skeleton key={i} className="h-16" />
                ))}
              </div>
            ) : entries.length === 0 ? (
              <EmptyState icon={<IconLibrary />} title="No answers match" description="Approved answers are added automatically when reviewers approve or edit a draft." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {entries.map((e) => {
                  const expanded = open === e.id;
                  return (
                    <li key={e.id} className={cx("transition-colors", expanded ? "bg-slate-50/70" : "hover:bg-slate-50/50")}>
                      <button onClick={() => setOpen(expanded ? null : e.id)} className="flex w-full items-start gap-4 px-5 py-4 text-left">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Pill tone="brand">{e.category}</Pill>
                            {e.status === "NEEDS_REVIEW" && <Pill tone="warn">Needs review</Pill>}
                            {e.stale && e.status !== "NEEDS_REVIEW" && <Pill tone="warn">Past review date</Pill>}
                            {e.tags.slice(0, 3).map((t) => (
                              <span key={t} className="text-[11px] text-slate-400">#{t}</span>
                            ))}
                          </div>
                          <p className="mt-1.5 text-sm font-medium text-slate-900">{e.question}</p>
                          <p className={cx("mt-1 text-sm text-slate-600", !expanded && "line-clamp-1")}>{e.answer}</p>
                        </div>
                        <div className="hidden shrink-0 text-right sm:block">
                          <p className="text-sm font-semibold tabular-nums text-slate-900">{e.usage_count}×</p>
                          <p className="text-[11px] text-slate-500">reused</p>
                        </div>
                      </button>
                      {expanded && (
                        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 px-5 py-3 text-xs text-slate-500 animate-fade-in">
                          <span className="flex items-center gap-1.5">
                            {e.owner && <Avatar name={e.owner} size={18} />} Owner: <b className="font-medium text-slate-700">{e.owner ?? "Unassigned"}</b>
                          </span>
                          <span>Review by <b className={cx("font-medium", e.stale ? "text-amber-700" : "text-slate-700")}>{fmtDate(e.review_due)}</b></span>
                          {e.source_project && <span>From <b className="font-medium text-slate-700">{e.source_project}</b></span>}
                          <span>Updated {relativeTime(e.updated_at)}</span>
                          <div className="ml-auto flex gap-1.5">
                            <Button size="sm" onClick={() => void copy(e)}>
                              {copied === e.id ? <IconCheckCircle className="text-emerald-600" /> : <IconCopy />} {copied === e.id ? "Copied" : "Copy"}
                            </Button>
                            {can("REVIEWER") && (
                              <>
                                {(e.stale || e.status === "NEEDS_REVIEW") && (
                                  <Button size="sm" variant="success" onClick={() => void verify(e)}>
                                    <IconRefresh /> Still correct
                                  </Button>
                                )}
                                <Button size="sm" onClick={() => setEditing(e)}>
                                  <IconPencil /> Edit
                                </Button>
                              </>
                            )}
                            {can("ADMIN") && (
                              <Button size="sm" variant="danger" onClick={() => void remove(e)} aria-label="Delete">
                                <IconTrash />
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </section>

        <aside className="space-y-6">
          <Card>
            <CardHeader title="Most reused topics" subtitle="Reuse count by category" />
            <ul className="space-y-3 px-6 py-5">
              {byCategory.length === 0 && <Skeleton className="h-24" />}
              {byCategory.map(([cat, c]) => (
                <li key={cat}>
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-medium text-slate-700">{cat}</span>
                    <span className="tabular-nums text-slate-500">{c.uses} uses · {c.n}</span>
                  </div>
                  <div className="mt-1.5 h-2 rounded-full bg-paper-2">
                    <div className="h-full rounded-full bg-brand-600" style={{ width: `${(c.uses / maxUses) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Content owners" subtitle="Who keeps answers current" />
            <ul className="divide-y divide-slate-100">
              {topOwners.map(([owner, n]) => (
                <li key={owner} className="flex items-center gap-3 px-6 py-3">
                  <Avatar name={owner} size={28} />
                  <span className="min-w-0 flex-1 truncate text-sm text-slate-700">{owner}</span>
                  <span className="text-xs tabular-nums text-slate-500">{n} answers</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="overflow-hidden">
            <div className="bg-wash p-6">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-white text-brand-600 shadow-sm ring-1 ring-brand-100">
                <IconSparkles />
              </span>
              <p className="mt-3 text-sm font-semibold text-slate-900">How the library feeds drafting</p>
              <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-600">
                <li>1. A reviewer approves or edits a draft answer.</li>
                <li>2. The final wording is saved here with an owner and a review date.</li>
                <li>3. When a similar question appears, the drafter is shown the approved answer.</li>
                <li>4. When the review date passes, the answer is flagged so it can't go stale unnoticed.</li>
              </ol>
            </div>
          </Card>
        </aside>
      </div>

      <LibraryExtra />

      <LibraryMore canEdit={can("REVIEWER")} onChanged={() => void load()} />

      <EntryModal entry={editing} onClose={() => setEditing(null)} onSaved={() => void load()} />
    </div>
  );
}

function EntryModal({ entry, onClose, onSaved }: { entry: LibraryEntry | "new" | null; onClose: () => void; onSaved: () => void }) {
  const existing = entry && entry !== "new" ? entry : null;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const body = {
      question: String(f.get("question") ?? "").trim(),
      answer: String(f.get("answer") ?? "").trim(),
      category: String(f.get("category") ?? "General"),
      tags: String(f.get("tags") ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
      review_due: String(f.get("review_due") ?? "") || null,
    };
    setBusy(true);
    setError(null);
    try {
      if (existing) await sendJson("PATCH", `/library/${existing.id}`, body);
      else await postJson("/library", body);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={!!entry} onClose={onClose} title={existing ? "Edit answer" : "Add answer"} description="Approved wording that drafting can reuse.">
      <form key={existing?.id ?? "new"} onSubmit={submit} className="space-y-4">
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-slate-700">Question</span>
          <textarea name="question" required minLength={3} defaultValue={existing?.question} rows={2} className={cx(inputCls, "h-auto py-2")} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-slate-700">Approved answer</span>
          <textarea name="answer" required defaultValue={existing?.answer} rows={5} className={cx(inputCls, "h-auto py-2")} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Category</span>
            <select name="category" defaultValue={existing?.category ?? "General"} className={inputCls}>
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Review by</span>
            <input type="date" name="review_due" defaultValue={existing?.review_due ?? ""} className={inputCls} />
          </label>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-slate-700">Tags</span>
          <input name="tags" defaultValue={existing?.tags.join(", ")} placeholder="soc2, encryption" className={inputCls} />
        </label>
        {error && (
          <p className="flex items-center gap-2 text-sm text-rose-600">
            <IconAlert /> {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Save answer"}</Button>
        </div>
      </form>
    </Modal>
  );
}
