"use client";
import { useEffect, useState } from "react";
import { api, postJson, type GoNoGoResponse, type LibraryEntry, type Person, type Question, type QuestionComment } from "@/lib/api";
import { IconLibrary, IconMessage, IconRefresh, IconSparkles, IconTarget, IconUserPlus } from "./icons";
import { Avatar, Button, Card, cx, Pill, relativeTime } from "./ui";

let peopleCache: Promise<Person[]> | null = null;
const loadPeople = () => (peopleCache ??= api<Person[]>("/people").catch(() => []));

/** Assignee picker, approved-answer suggestions, and a comment thread for one question. */
export function QuestionCollab({ question, canReview, onUseAnswer }: { question: Question; canReview: boolean; onUseAnswer: (text: string) => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [assignee, setAssignee] = useState(question.assignee ?? "");
  const [comments, setComments] = useState<QuestionComment[] | null>(null);
  const [matches, setMatches] = useState<LibraryEntry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadPeople().then(setPeople);
  }, []);
  useEffect(() => {
    setAssignee(question.assignee ?? "");
    setComments(null);
    api<QuestionComment[]>(`/questions/${question.id}/comments`).then(setComments, () => setComments([]));
    api<LibraryEntry[]>(`/library/match?q=${encodeURIComponent(question.question_text)}`).then(setMatches, () => setMatches([]));
  }, [question.id, question.assignee, question.question_text]);

  async function assign(email: string) {
    setAssignee(email);
    await postJson(`/questions/${question.id}/assign`, { assignee: email || null });
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim()) return;
    setBusy(true);
    try {
      const c = await postJson<QuestionComment>(`/questions/${question.id}/comments`, { body: draft.trim() });
      setComments((cs) => [...(cs ?? []), c]);
      setDraft("");
    } finally {
      setBusy(false);
    }
  }
  const nameOf = (email: string) => people.find((p) => p.email === email)?.name ?? email;

  return (
    <div className="divide-y divide-hairline border-t border-hairline">
      {/* Library suggestions */}
      {matches.length > 0 && (
        <div className="px-6 py-5">
          <p className="mb-3 flex items-center gap-2 text-xs font-semibold text-ink">
            <IconLibrary className="text-brand-600" /> Approved answers from your library
          </p>
          <ul className="space-y-2">
            {matches.map((m) => (
              <li key={m.id} className="rounded-2xl border border-hairline bg-paper/60 p-3.5">
                <p className="text-xs font-medium text-slate-500">{m.question}</p>
                <p className="mt-1 line-clamp-3 text-sm text-ink">{m.answer}</p>
                <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500">
                  <span>Reused {m.usage_count}×</span>
                  {m.stale && <Pill tone="warn">Past review date</Pill>}
                  {canReview && (
                    <Button
                      size="sm"
                      className="ml-auto"
                      onClick={() => {
                        onUseAnswer(m.answer);
                        void postJson(`/library/${m.id}/use`, {}).catch(() => {});
                      }}
                    >
                      Use this answer
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Assignment */}
      <div className="flex flex-wrap items-center gap-3 px-6 py-4">
        <span className="flex items-center gap-2 text-xs font-semibold text-ink">
          <IconUserPlus className="text-slate-500" /> Expert
        </span>
        {assignee && <Avatar name={nameOf(assignee)} size={22} />}
        <select
          value={assignee}
          disabled={!canReview}
          onChange={(e) => void assign(e.target.value)}
          className="h-8 rounded-full border border-hairline bg-white px-3 text-xs text-ink shadow-sm focus:outline-none focus:ring-4 focus:ring-brand-100"
          aria-label="Assign to an expert"
        >
          <option value="">Unassigned</option>
          {people.map((p) => (
            <option key={p.email} value={p.email}>
              {p.name} · {p.role.toLowerCase()}
            </option>
          ))}
        </select>
        <span className="text-[11px] text-slate-400">They&apos;ll see it in their queue{assignee ? " and get a Slack message if Slack is connected" : ""}.</span>
      </div>

      {/* Comments */}
      <div className="px-6 py-5">
        <p className="mb-3 flex items-center gap-2 text-xs font-semibold text-ink">
          <IconMessage className="text-slate-500" /> Discussion {comments?.length ? `· ${comments.length}` : ""}
        </p>
        <ul className="space-y-3">
          {comments?.length === 0 && <li className="text-xs text-slate-400">No comments yet. Ask an expert or leave context for the next reviewer.</li>}
          {comments?.map((c) => (
            <li key={c.id} className="flex gap-2.5">
              <Avatar name={nameOf(c.author)} size={26} />
              <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm bg-paper px-3.5 py-2.5">
                <p className="text-[11px] text-slate-500">
                  <b className="font-semibold text-ink">{nameOf(c.author)}</b> · {relativeTime(c.created_at)}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-ink-2">{c.body}</p>
              </div>
            </li>
          ))}
        </ul>
        <form onSubmit={send} className="mt-3 flex gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Write a comment…"
            className="h-10 flex-1 rounded-full border border-hairline bg-white px-4 text-sm shadow-sm placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-brand-100"
          />
          <Button type="submit" variant="primary" disabled={busy || !draft.trim()}>
            Send
          </Button>
        </form>
      </div>
    </div>
  );
}

const REC = {
  GO: { label: "Go", tone: "bg-mint text-emerald-900", bar: "bg-emerald-600" },
  GO_WITH_CONDITIONS: { label: "Go, with conditions", tone: "bg-peach text-orange-900", bar: "bg-amber-500" },
  NO_GO: { label: "No-go", tone: "bg-rose-100 text-rose-900", bar: "bg-rose-500" },
} as const;

/** Bid / no-bid recommendation for a questionnaire. */
export function GoNoGoPanel({ projectId, canGenerate, ready }: { projectId: string; canGenerate: boolean; ready: boolean }) {
  const [data, setData] = useState<GoNoGoResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<GoNoGoResponse>(`/rfps/${projectId}/go-no-go`).then(setData, () => setData({ result: null, generated_at: null }));
  }, [projectId]);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setData(await postJson<GoNoGoResponse>(`/rfps/${projectId}/go-no-go`, {}));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const r = data?.result;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-hairline px-6 py-4">
        <span className="grid h-9 w-9 place-items-center rounded-full bg-lilac text-violet-700">
          <IconTarget />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-[15px] font-semibold text-ink">Go / No-Go</h2>
          <p className="text-xs text-slate-500">{data?.generated_at ? `Assessed ${relativeTime(data.generated_at)}` : "Should we bid? Scored from evidence coverage, open questions and commitments."}</p>
        </div>
        {canGenerate && (
          <Button size="sm" onClick={() => void run()} disabled={busy || !ready}>
            {r ? <IconRefresh /> : <IconSparkles />} {busy ? "Assessing…" : r ? "Re-assess" : "Assess bid"}
          </Button>
        )}
      </div>
      {error && <p className="px-6 py-3 text-sm text-rose-600">{error}</p>}
      {r ? (
        <div className="grid gap-6 px-6 py-5 md:grid-cols-[220px_1fr]">
          <div className={cx("rounded-[20px] p-5", REC[r.recommendation].tone)}>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] opacity-70">Recommendation</p>
            <p className="font-display mt-2 text-2xl font-semibold">{REC[r.recommendation].label}</p>
            <div className="mt-4 flex items-end gap-1">
              <span className="font-display text-[40px] font-semibold leading-none tabular-nums">{r.score}</span>
              <span className="pb-1 text-sm opacity-60">/ 100</span>
            </div>
            <div className="mt-3 h-1.5 rounded-full bg-white/70">
              <div className={cx("h-full rounded-full", REC[r.recommendation].bar)} style={{ width: `${r.score}%` }} />
            </div>
          </div>
          <div>
            <p className="text-sm leading-relaxed text-ink-2">{r.summary}</p>
            <ul className="mt-4 grid gap-2 sm:grid-cols-2">
              {r.factors.map((f) => (
                <li key={f.factor} className="rounded-2xl border border-hairline p-3">
                  <p className="flex items-center gap-2 text-xs font-semibold text-ink">
                    <span className={cx("h-2 w-2 rounded-full", f.impact === "positive" ? "bg-emerald-600" : f.impact === "negative" ? "bg-rose-500" : "bg-slate-300")} />
                    {f.factor}
                    <span className="ml-auto font-normal text-slate-400">{f.impact}</span>
                  </p>
                  <p className="mt-1 text-xs text-slate-600">{f.assessment}</p>
                </li>
              ))}
            </ul>
            {r.conditions.length > 0 && (
              <div className="mt-4 rounded-2xl bg-peach/60 p-4">
                <p className="text-xs font-semibold text-orange-900">Before you submit</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-orange-900/80">
                  {r.conditions.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      ) : (
        !error && <p className="px-6 py-5 text-sm text-slate-500">{ready ? "Run an assessment to get a bid recommendation." : "Available once drafting finishes."}</p>
      )}
    </Card>
  );
}
