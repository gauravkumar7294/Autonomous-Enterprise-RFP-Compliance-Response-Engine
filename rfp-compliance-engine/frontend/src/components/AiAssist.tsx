"use client";
import { useEffect, useRef, useState } from "react";
import { postJson, type RewriteAction, type RewriteResult } from "@/lib/api";
import { IconAlert, IconCheck, IconSparkles, IconX } from "./icons";
import { Button, cx } from "./ui";

const ACTIONS: { id: RewriteAction; label: string; hint: string }[] = [
  { id: "shorten", label: "Shorten", hint: "One tight sentence" },
  { id: "expand", label: "Expand", hint: "More detail from the sources" },
  { id: "formal", label: "More formal", hint: "Procurement / legal tone" },
  { id: "plain", label: "Plain English", hint: "For non-technical buyers" },
  { id: "yes_no_first", label: "Lead with Yes/No", hint: "Direct answer first" },
  { id: "translate", label: "Translate…", hint: "Keep numbers and standards" },
];
const LANGUAGES = ["Spanish", "French", "German", "Portuguese", "Japanese", "Hindi"];

/**
 * "AI rewrite" menu for one answer. Suggestions are never saved directly:
 * the reviewer accepts them into the editor and then approves as usual.
 */
export function AiRewrite({ questionId, text, onAccept, disabled }: { questionId: string; text: string; onAccept: (t: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState("Spanish");
  const [busy, setBusy] = useState<RewriteAction | null>(null);
  const [result, setResult] = useState<(RewriteResult & { action: RewriteAction }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setResult(null);
    setError(null);
  }, [questionId]);

  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  async function run(action: RewriteAction) {
    setOpen(false);
    setBusy(action);
    setError(null);
    try {
      const r = await postJson<RewriteResult>(`/questions/${questionId}/assist`, { action, text, language: action === "translate" ? lang : undefined });
      setResult({ ...r, action });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      <div ref={ref} className="relative inline-block">
        <Button size="sm" onClick={() => setOpen((o) => !o)} disabled={disabled || !!busy || !text.trim()} className="border-fuchsia-200 text-fuchsia-700 hover:border-fuchsia-300 hover:bg-fuchsia-50">
          <IconSparkles className={busy ? "animate-pulse" : ""} /> {busy ? "Rewriting…" : "AI rewrite"}
        </Button>
        {open && (
          <div className="absolute left-0 top-full z-30 mt-1.5 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-pop animate-fade-in">
            {ACTIONS.map((a) => (
              <div key={a.id} className="flex items-center">
                <button onClick={() => void run(a.id)} className="flex flex-1 flex-col rounded-lg px-3 py-2 text-left hover:bg-slate-50">
                  <span className="text-sm font-medium text-slate-800">{a.label}</span>
                  <span className="text-[11px] text-slate-500">{a.hint}</span>
                </button>
                {a.id === "translate" && (
                  <select value={lang} onChange={(e) => setLang(e.target.value)} className="mr-1.5 h-7 rounded-md border border-slate-200 bg-white px-1 text-xs" onClick={(e) => e.stopPropagation()}>
                    {LANGUAGES.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

      {result && (
        <div className="rounded-xl border border-fuchsia-200 bg-gradient-to-b from-fuchsia-50/70 to-white p-4 animate-fade-in">
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-fuchsia-800">
              <IconSparkles width={13} height={13} /> Suggested rewrite · {ACTIONS.find((a) => a.id === result.action)?.label.replace("…", "")}
            </p>
            <button onClick={() => setResult(null)} className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-600" aria-label="Dismiss suggestion">
              <IconX width={14} height={14} />
            </button>
          </div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{result.rewritten}</p>
          <p className="mt-2 text-[11px] text-slate-500">{result.note}</p>
          {result.added_unsupported_facts && (
            <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
              <IconAlert width={12} height={12} /> The model flagged that this instruction needed facts not in the sources. Check before accepting.
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                onAccept(result.rewritten);
                setResult(null);
              }}
            >
              <IconCheck /> Use this
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setResult(null)}>
              Discard
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SeverityBadge({ severity }: { severity: "high" | "medium" | "low" }) {
  const cls = severity === "high" ? "bg-rose-50 text-rose-700 ring-rose-200" : severity === "medium" ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-slate-100 text-slate-600 ring-slate-200";
  return <span className={cx("rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset", cls)}>{severity}</span>;
}
