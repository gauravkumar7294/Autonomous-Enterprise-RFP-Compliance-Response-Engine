"use client";
import { useEffect, useMemo, useState } from "react";
import { api, sendJson, type Outcome, type Question } from "@/lib/api";
import type { ActivityItem } from "@/lib/mockData";
import { inputCls } from "../Dropzone";
import { IconCheck, IconCheckCircle, IconFile, IconSparkles } from "../icons";
import { Avatar, Button, Card, CardHeader, cx, Pill, SectionTitle, relativeTime } from "../ui";

export interface DealFields {
  due_at?: string | null;
  deal_value?: number | string | null;
  outcome?: Outcome | null;
}

const DONE = ["AUTO_APPROVED", "APPROVED", "EDITED"];
const SEG = [
  { key: "auto", label: "Auto-approved", cls: "bg-emerald-500", match: ["AUTO_APPROVED"] },
  { key: "human", label: "Human-approved", cls: "bg-brand-600", match: ["APPROVED", "EDITED"] },
  { key: "review", label: "Needs review", cls: "bg-amber-400", match: ["PENDING_SME", "FAILED"] },
  { key: "queued", label: "Not drafted", cls: "bg-paper-2", match: ["PENDING", "DRAFTING"] },
];

function breakdown(qs: Question[]) {
  return SEG.map((s) => ({ ...s, n: qs.filter((q) => s.match.includes(q.review_status)).length }));
}

/** Overview sections under the review workspace: deal, progress, confidence, sources, checklist, activity. */
export function ReviewMore({
  projectId,
  deal,
  questions,
  canEdit,
  onChanged,
  onSelect,
}: {
  projectId: string;
  deal: DealFields;
  questions: Question[];
  canEdit: boolean;
  onChanged: () => void;
  onSelect: (questionId: string) => void;
}) {
  const [activity, setActivity] = useState<ActivityItem[] | null>(null);
  const [form, setForm] = useState({ due: "", value: "", outcome: "" });
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [goNoGoDone, setGoNoGoDone] = useState(false);

  useEffect(() => {
    api<ActivityItem[]>(`/activity?project=${projectId}&limit=40`).then(setActivity, () => setActivity([]));
    api<{ result: unknown }>(`/rfps/${projectId}/go-no-go`).then((r) => setGoNoGoDone(!!r.result), () => {});
  }, [projectId]);
  useEffect(() => {
    setForm({
      due: deal.due_at ? String(deal.due_at).slice(0, 10) : "",
      value: deal.deal_value == null ? "" : String(Number(deal.deal_value)),
      outcome: deal.outcome ?? "",
    });
  }, [deal.due_at, deal.deal_value, deal.outcome]);

  async function saveDeal() {
    setErr(null);
    try {
      await sendJson("PATCH", `/rfps/${projectId}`, {
        due_at: form.due || null,
        deal_value: form.value === "" ? null : Number(form.value),
        outcome: form.outcome || null,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  const sections = useMemo(() => {
    const m = new Map<string, Question[]>();
    questions.forEach((q) => m.set(q.sheet_name, [...(m.get(q.sheet_name) ?? []), q]));
    return [...m.entries()];
  }, [questions]);
  const categories = useMemo(() => {
    const m = new Map<string, Question[]>();
    questions.forEach((q) => m.set(q.category ?? "General", [...(m.get(q.category ?? "General") ?? []), q]));
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [questions]);

  const hist = useMemo(() => {
    const b = Array.from({ length: 10 }, (_, i) => ({ lo: i * 10, n: 0 }));
    questions.forEach((q) => q.confidence_score != null && b[Math.min(9, Math.floor(q.confidence_score * 10))]!.n++);
    return b;
  }, [questions]);
  const hMax = Math.max(1, ...hist.map((h) => h.n));

  const sources = useMemo(() => {
    const m = new Map<string, number>();
    questions.forEach((q) => new Set(q.citations.map((c) => c.document)).forEach((d) => m.set(d, (m.get(d) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [questions]);
  const uncited = questions.filter((q) => DONE.includes(q.review_status) && q.citations.length === 0);
  const lowest = [...questions].filter((q) => q.confidence_score != null && !DONE.includes(q.review_status)).sort((a, b) => a.confidence_score! - b.confidence_score!).slice(0, 5);

  const done = questions.filter((q) => DONE.includes(q.review_status)).length;
  const checklist = [
    { ok: questions.length > 0 && done === questions.length, label: `Every question answered (${done}/${questions.length})` },
    { ok: !questions.some((q) => q.review_status === "FAILED"), label: "No failed drafts" },
    { ok: uncited.length === 0, label: uncited.length ? `${uncited.length} approved answer${uncited.length === 1 ? "" : "s"} without a citation` : "Every approved answer is cited" },
    { ok: !questions.some((q) => q.review_status === "PENDING_SME" && !q.assignee), label: "Every open question has an expert" },
    { ok: !!form.due, label: "Due date set" },
    { ok: form.value !== "", label: "Deal value recorded" },
    { ok: !!goNoGoDone, label: "Go/No-Go assessment run" },
  ];

  return (
    <div className="space-y-10 pt-4">
      {/* Deal + checklist */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader title="Deal details" subtitle="Used for the pipeline, deadlines and win-rate reporting" />
          <fieldset disabled={!canEdit} className="grid grid-cols-1 gap-4 px-6 py-5 sm:grid-cols-3">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">Due date</span>
              <input type="date" className={inputCls} value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">Deal value (USD)</span>
              <input type="number" min={0} step={1000} className={inputCls} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder="120000" />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">Outcome</span>
              <select className={inputCls} value={form.outcome} onChange={(e) => setForm({ ...form, outcome: e.target.value })}>
                <option value="">Open</option>
                <option value="WON">Won</option>
                <option value="LOST">Lost</option>
                <option value="NO_DECISION">No decision</option>
              </select>
            </label>
          </fieldset>
          {canEdit && (
            <div className="flex items-center justify-end gap-3 border-t border-hairline px-6 py-3">
              {err && <span className="text-xs text-rose-600">{err}</span>}
              <Button variant="primary" size="sm" onClick={() => void saveDeal()}>{saved ? <><IconCheck /> Saved</> : "Save deal"}</Button>
            </div>
          )}
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="Submission checklist" subtitle="Check before you send the workbook back" action={<Pill tone={checklist.every((c) => c.ok) ? "good" : "warn"}>{checklist.filter((c) => c.ok).length}/{checklist.length}</Pill>} />
          <ul className="px-6 py-4">
            {checklist.map((c) => (
              <li key={c.label} className={cx("flex items-center gap-2.5 py-1.5 text-sm", c.ok ? "text-ink" : "text-slate-500")}>
                {c.ok ? <IconCheckCircle className="shrink-0 text-emerald-600" /> : <span className="h-4 w-4 shrink-0 rounded-full border-2 border-amber-400" />}
                {c.label}
              </li>
            ))}
          </ul>
        </Card>
      </section>

      {/* Progress by section + category */}
      <section className="space-y-4">
        <SectionTitle title="Progress by section" description="Each worksheet and topic in the questionnaire." action={
          <span className="flex flex-wrap gap-3 text-xs text-slate-500">{SEG.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><span className={cx("h-2 w-2 rounded-full", s.cls)} />{s.label}</span>)}</span>
        } />
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          {[{ title: "Worksheets", rows: sections }, { title: "Topics", rows: categories }].map((g) => (
            <Card key={g.title} className="overflow-hidden">
              <CardHeader title={g.title} subtitle={`${g.rows.length} ${g.title.toLowerCase()}`} />
              <ul className="space-y-3.5 px-6 py-5">
                {g.rows.map(([name, qs]) => {
                  const b = breakdown(qs);
                  return (
                    <li key={name}>
                      <div className="mb-1.5 flex justify-between text-sm">
                        <span className="truncate font-medium text-ink">{name}</span>
                        <span className="tabular-nums text-slate-500">{qs.filter((q) => DONE.includes(q.review_status)).length}/{qs.length}</span>
                      </div>
                      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full">
                        {b.filter((s) => s.n).map((s) => <div key={s.key} className={s.cls} style={{ width: `${(s.n / qs.length) * 100}%` }} title={`${s.label}: ${s.n}`} />)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
        </div>
      </section>

      {/* Confidence + sources */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader title="Confidence distribution" subtitle="How sure the drafting agent was, across every answer" />
          <div className="px-6 pb-3 pt-6">
            <div className="flex h-40 items-end gap-1.5">
              {hist.map((h) => (
                <div key={h.lo} className="group flex flex-1 flex-col items-center justify-end gap-1" title={`${h.lo}–${h.lo + 10}%: ${h.n}`}>
                  <span className="text-[11px] tabular-nums text-slate-500 opacity-0 group-hover:opacity-100">{h.n}</span>
                  <div className={cx("w-full rounded-t-md", h.lo >= 75 ? "bg-emerald-500" : h.lo >= 50 ? "bg-amber-400" : "bg-rose-400")} style={{ height: `${(h.n / hMax) * 120 + (h.n ? 4 : 0)}px` }} />
                </div>
              ))}
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-slate-400"><span>0%</span><span>50%</span><span className="text-emerald-700">75% auto-approve</span><span>100%</span></div>
          </div>
          {lowest.length > 0 && (
            <div className="border-t border-hairline px-6 py-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Lowest confidence, still open</p>
              <ul className="space-y-1">
                {lowest.map((q) => (
                  <li key={q.id}>
                    <button onClick={() => onSelect(q.id)} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-paper">
                      <span className="w-10 font-semibold tabular-nums text-rose-600">{Math.round(q.confidence_score! * 100)}%</span>
                      <span className="min-w-0 flex-1 truncate text-ink">{q.question_text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="Sources used" subtitle="Documents cited, by number of answers" />
          <ul className="divide-y divide-hairline">
            {sources.length === 0 && <li className="px-6 py-8 text-center text-sm text-slate-500">No citations yet.</li>}
            {sources.map(([doc, n]) => (
              <li key={doc} className="flex items-center gap-3 px-6 py-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-sky text-brand-700"><IconFile width={15} height={15} /></span>
                <span className="min-w-0 flex-1 truncate text-sm text-ink">{doc}</span>
                <span className="text-sm font-semibold tabular-nums">{n}</span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      {/* Activity */}
      <section className="space-y-4">
        <SectionTitle title="Questionnaire history" description="Every agent and reviewer action on this questionnaire." />
        <Card className="overflow-hidden">
          <ol className="divide-y divide-hairline">
            {activity?.length === 0 && <li className="px-6 py-8 text-center text-sm text-slate-500">No activity recorded yet.</li>}
            {activity?.map((a) => {
              const agent = /agent|parser|automation/i.test(a.actor);
              return (
                <li key={a.id} className="flex items-center gap-3 px-6 py-3">
                  {agent ? <span className="grid h-7 w-7 place-items-center rounded-full bg-ink text-white"><IconSparkles width={13} height={13} /></span> : <Avatar name={a.actor} size={28} />}
                  <p className="min-w-0 flex-1 text-sm text-slate-600"><b className="font-semibold text-ink">{a.actor}</b> {a.action} <b className="font-semibold text-ink">{a.target}</b></p>
                  <time className="shrink-0 text-xs text-slate-400">{relativeTime(a.at)}</time>
                </li>
              );
            })}
          </ol>
        </Card>
      </section>
    </div>
  );
}
