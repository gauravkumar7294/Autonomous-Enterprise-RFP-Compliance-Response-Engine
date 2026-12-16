"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, postJson, type LibraryEntry } from "@/lib/api";
import { IconAlert, IconCheckCircle, IconDownload, IconUpload } from "../icons";
import { Avatar, Button, Card, CardHeader, cx, Pill, SectionTitle, Skeleton, relativeTime } from "../ui";

const DAY = 864e5;
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
function similarity(a: string, b: string) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  A.forEach((w) => B.has(w) && hit++);
  return hit / Math.sqrt(A.size * B.size);
}

/** Minimal RFC-4180 CSV parser (quoted fields, escaped quotes, newlines in quotes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

/** Extra library sections: content health, review calendar, recent changes, tags, import/export. */
export function LibraryMore({ canEdit, onChanged }: { canEdit: boolean; onChanged: () => void }) {
  const [all, setAll] = useState<LibraryEntry[] | null>(null);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const load = () => api<LibraryEntry[]>("/library").then(setAll, () => setAll([]));
  useEffect(() => void load(), []);

  // Near-duplicate questions whose answers differ: likely conflicting content.
  const conflicts = useMemo(() => {
    const list = all ?? [];
    const out: { a: LibraryEntry; b: LibraryEntry; score: number }[] = [];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const qs = similarity(list[i]!.question, list[j]!.question);
        if (qs >= 0.45 && similarity(list[i]!.answer, list[j]!.answer) < 0.6) out.push({ a: list[i]!, b: list[j]!, score: qs });
      }
    return out.sort((x, y) => y.score - x.score).slice(0, 4);
  }, [all]);

  const buckets = useMemo(() => {
    const now = Date.now();
    const b = [
      { label: "Overdue", tone: "bg-rose-100 text-rose-900", items: [] as LibraryEntry[] },
      { label: "Next 30 days", tone: "bg-peach text-orange-900", items: [] as LibraryEntry[] },
      { label: "31–60 days", tone: "bg-lilac text-violet-900", items: [] as LibraryEntry[] },
      { label: "61–90 days", tone: "bg-sky text-brand-900", items: [] as LibraryEntry[] },
    ];
    (all ?? []).forEach((e) => {
      if (!e.review_due) return;
      const d = (new Date(e.review_due + "T00:00:00").getTime() - now) / DAY;
      if (d < 0) b[0]!.items.push(e);
      else if (d <= 30) b[1]!.items.push(e);
      else if (d <= 60) b[2]!.items.push(e);
      else if (d <= 90) b[3]!.items.push(e);
    });
    return b;
  }, [all]);

  const tags = useMemo(() => {
    const m = new Map<string, number>();
    (all ?? []).forEach((e) => e.tags.forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [all]);
  const recent = useMemo(() => [...(all ?? [])].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 6), [all]);
  const unowned = (all ?? []).filter((e) => !e.owner).length;
  const neverUsed = (all ?? []).filter((e) => e.usage_count === 0).length;

  function exportCsv() {
    const esc = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    const lines = [["question", "answer", "category", "tags", "owner", "review_due", "usage_count"].join(",")];
    (all ?? []).forEach((e) => lines.push([e.question, e.answer, e.category, e.tags.join("; "), e.owner, e.review_due, e.usage_count].map(esc).join(",")));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `answer_library_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }

  async function importCsv(f: File) {
    setBusy(true);
    setImportMsg(null);
    try {
      const rows = parseCsv(await f.text());
      const header = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
      const qi = header.indexOf("question"), ai = header.indexOf("answer");
      if (qi < 0 || ai < 0) throw new Error("The CSV needs “question” and “answer” columns.");
      const ci = header.indexOf("category"), ti = header.indexOf("tags");
      let ok = 0, failed = 0;
      for (const r of rows.slice(0, 500)) {
        const question = r[qi]?.trim(), answer = r[ai]?.trim();
        if (!question || !answer) { failed++; continue; }
        try {
          await postJson("/library", {
            question, answer,
            category: (ci >= 0 && r[ci]?.trim()) || "General",
            tags: ti >= 0 ? (r[ti] ?? "").split(/[;,]/).map((t) => t.trim().toLowerCase()).filter(Boolean) : [],
          });
          ok++;
        } catch {
          failed++;
        }
      }
      setImportMsg({ ok: true, text: `Imported ${ok} answer${ok === 1 ? "" : "s"}${failed ? `, skipped ${failed}` : ""}.` });
      await load();
      onChanged();
    } catch (e) {
      setImportMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }

  return (
    <>
      {/* Content health */}
      <section className="space-y-4">
        <SectionTitle title="Content health" description="Conflicting, ownerless and unused answers lower draft accuracy. Fix them here." />
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.5fr_1fr]">
          <Card className="overflow-hidden">
            <CardHeader title="Possible conflicts" subtitle="Similar questions with different approved answers" action={<Pill tone={conflicts.length ? "warn" : "good"}>{conflicts.length || "None"}</Pill>} />
            {all === null ? (
              <div className="p-6"><Skeleton className="h-32" /></div>
            ) : conflicts.length === 0 ? (
              <p className="flex items-center gap-2 px-6 py-8 text-sm text-slate-600"><IconCheckCircle className="text-emerald-600" /> No conflicting answers found.</p>
            ) : (
              <ul className="divide-y divide-hairline">
                {conflicts.map(({ a, b, score }) => (
                  <li key={a.id + b.id} className="grid gap-3 px-6 py-4 md:grid-cols-2">
                    {[a, b].map((e) => (
                      <div key={e.id} className="rounded-2xl bg-paper p-3.5">
                        <p className="text-xs font-medium text-slate-500">{e.question}</p>
                        <p className="mt-1 line-clamp-3 text-sm text-ink">{e.answer}</p>
                        <p className="mt-1.5 text-[11px] text-slate-400">{e.owner ?? "No owner"} · updated {relativeTime(e.updated_at)}</p>
                      </div>
                    ))}
                    <p className="text-[11px] text-slate-500 md:col-span-2">{Math.round(score * 100)}% similar questions. Keep one wording, or make the difference explicit.</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <div className="grid grid-cols-2 gap-4 self-start">
            {[
              { label: "Without an owner", value: unowned, tone: unowned ? "bg-peach" : "bg-mint", hint: "Nobody is accountable for keeping these current" },
              { label: "Never reused", value: neverUsed, tone: "bg-lilac", hint: "Consider archiving if still unused next quarter" },
              { label: "Overdue reviews", value: buckets[0]!.items.length, tone: buckets[0]!.items.length ? "bg-rose-100" : "bg-mint", hint: "Never auto-approved until re-confirmed" },
              { label: "Distinct tags", value: tags.length, tone: "bg-sky", hint: "Used for search and filtering" },
            ].map((t) => (
              <div key={t.label} className={cx("rounded-[20px] border border-white/80 p-5", t.tone)}>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-2/70">{t.label}</p>
                <p className="font-display mt-2 text-[30px] font-semibold leading-none">{all ? t.value : "—"}</p>
                <p className="mt-2 text-xs text-ink-2/70">{t.hint}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Review calendar */}
      <section className="space-y-4">
        <SectionTitle title="Review calendar" description="Answers coming due for re-confirmation over the next 90 days." />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {buckets.map((b) => (
            <Card key={b.label} className="overflow-hidden">
              <div className={cx("flex items-center justify-between px-5 py-3", b.tone)}>
                <p className="text-sm font-semibold">{b.label}</p>
                <span className="font-display text-xl font-semibold">{b.items.length}</span>
              </div>
              <ul className="divide-y divide-hairline">
                {b.items.length === 0 && <li className="px-5 py-6 text-center text-xs text-slate-400">Nothing due</li>}
                {b.items.slice(0, 5).map((e) => (
                  <li key={e.id} className="px-5 py-2.5">
                    <p className="line-clamp-1 text-sm text-ink">{e.question}</p>
                    <p className="text-[11px] text-slate-500">{e.review_due} · {e.owner ?? "no owner"}</p>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </section>

      {/* Recent + tags + import/export */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="overflow-hidden xl:col-span-2">
          <CardHeader title="Recently changed" subtitle="Latest edits and new answers" />
          <ul className="divide-y divide-hairline">
            {recent.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-6 py-3">
                {e.owner ? <Avatar name={e.owner} size={28} /> : <span className="h-7 w-7 rounded-full bg-paper-2" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{e.question}</p>
                  <p className="text-xs text-slate-500">{e.category} · {e.source_project ? `from ${e.source_project}` : "added manually"}</p>
                </div>
                <span className="shrink-0 text-xs text-slate-400">{relativeTime(e.updated_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Tags" subtitle="Most used first" />
            <div className="flex flex-wrap gap-2 px-6 py-5">
              {tags.length === 0 && <p className="text-sm text-slate-500">No tags yet.</p>}
              {tags.map(([t, n]) => (
                <span key={t} className="rounded-full border border-hairline bg-paper px-3 py-1 text-xs text-ink-2">
                  #{t} <b className="ml-1 font-semibold text-ink">{n}</b>
                </span>
              ))}
            </div>
          </Card>
          <Card className="overflow-hidden">
            <CardHeader title="Import & export" subtitle="Move answers in and out as CSV" />
            <div className="space-y-3 px-6 py-5">
              <Button className="w-full" onClick={exportCsv} disabled={!all?.length}>
                <IconDownload /> Export library (.csv)
              </Button>
              {canEdit && (
                <>
                  <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && void importCsv(e.target.files[0])} />
                  <Button variant="primary" className="w-full" onClick={() => file.current?.click()} disabled={busy}>
                    <IconUpload /> {busy ? "Importing…" : "Import from CSV"}
                  </Button>
                  <p className="text-[11px] leading-relaxed text-slate-500">Columns: <code>question</code>, <code>answer</code>, and optionally <code>category</code> and <code>tags</code> (separated by ;). Up to 500 rows; existing questions are updated.</p>
                </>
              )}
              {importMsg && (
                <p className={cx("flex items-center gap-2 text-sm", importMsg.ok ? "text-emerald-700" : "text-rose-600")}>
                  {importMsg.ok ? <IconCheckCircle /> : <IconAlert />} {importMsg.text}
                </p>
              )}
            </div>
          </Card>
        </div>
      </section>
    </>
  );
}
