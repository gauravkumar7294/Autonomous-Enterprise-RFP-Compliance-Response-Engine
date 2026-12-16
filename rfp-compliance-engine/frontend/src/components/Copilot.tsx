"use client";
import { useEffect, useRef, useState } from "react";
import { postJson, type Citation, type CopilotAnswer } from "@/lib/api";
import { CitationDrawer } from "./CitationDrawer";
import { IconSparkles, IconX } from "./icons";
import { cx } from "./ui";

interface Turn {
  role: "user" | "assistant";
  content: string;
  answer?: CopilotAnswer;
  error?: boolean;
}

const STARTERS = [
  "How is customer data encrypted at rest and in transit?",
  "What are our RTO and RPO?",
  "How quickly do we notify customers of a security incident?",
  "Which sub-processors handle customer data?",
];

/** Slide-over chat that answers questions from the approved knowledge base, with citations. */
export function Copilot({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [citation, setCitation] = useState<Citation | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, busy]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !citation && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, citation, onClose]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const history = turns.filter((t) => !t.error).map((t) => ({ role: t.role, content: t.content }));
    setTurns((t) => [...t, { role: "user", content: q }]);
    setInput("");
    setBusy(true);
    try {
      const answer = await postJson<CopilotAnswer>("/ai/copilot", { question: q, history });
      setTurns((t) => [...t, { role: "assistant", content: answer.answer, answer }]);
    } catch (err) {
      setTurns((t) => [...t, { role: "assistant", content: err instanceof Error ? err.message : String(err), error: true }]);
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/20 backdrop-blur-[1px] animate-fade-in" onClick={onClose}>
        <aside className="flex h-full w-full max-w-lg flex-col bg-white shadow-pop animate-slide-in" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="AI Copilot">
          <header className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-fuchsia-500 text-white shadow-sm">
              <IconSparkles />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">Compliance Copilot</h2>
              <p className="text-[11px] text-slate-500">Answers only from approved, unexpired sources</p>
            </div>
            {turns.length > 0 && (
              <button onClick={() => setTurns([])} className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100">
                New chat
              </button>
            )}
            <button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
              <IconX />
            </button>
          </header>

          <div className="scroll-thin flex-1 space-y-5 overflow-y-auto px-5 py-5">
            {turns.length === 0 && (
              <div className="pt-6 text-center">
                <p className="text-sm font-medium text-slate-900">Ask anything about your security posture</p>
                <p className="mt-1 text-xs text-slate-500">Every answer links to the exact passage it came from.</p>
                <div className="mt-6 grid gap-2 text-left">
                  {STARTERS.map((s) => (
                    <button key={s} onClick={() => void ask(s)} className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700 transition-colors hover:border-brand-300 hover:bg-brand-50/50">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {turns.map((t, i) =>
              t.role === "user" ? (
                <div key={i} className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-3.5 py-2 text-sm text-white">{t.content}</p>
                </div>
              ) : (
                <div key={i} className="flex gap-2.5">
                  <span className={cx("mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full", t.error ? "bg-rose-100 text-rose-600" : "bg-brand-50 text-brand-600")}>
                    <IconSparkles width={12} height={12} />
                  </span>
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <p className={cx("text-sm leading-relaxed", t.error ? "text-rose-700" : "text-slate-800")}>{t.content}</p>
                    {t.answer && t.answer.citations.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {t.answer.citations.map((c, j) => (
                          <button
                            key={`${c.chunk_id}-${j}`}
                            onClick={() => setCitation(c)}
                            className="inline-flex max-w-full items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] text-slate-600 hover:bg-brand-50 hover:text-brand-700"
                            title={c.quote}
                          >
                            <span className="grid h-4 w-4 place-items-center rounded bg-white text-[9px] font-semibold text-brand-700">{j + 1}</span>
                            <span className="truncate">
                              {c.document}
                              {c.section ? ` · ${c.section}` : ""}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {t.answer && t.answer.confidence_score > 0 && (
                      <p className="text-[11px] text-slate-400">Confidence {Math.round(t.answer.confidence_score * 100)}%</p>
                    )}
                    {t.answer && i === turns.length - 1 && t.answer.follow_up_questions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {t.answer.follow_up_questions.map((f) => (
                          <button key={f} onClick={() => void ask(f)} className="rounded-full border border-brand-200 bg-brand-50/50 px-2.5 py-1 text-[11px] text-brand-700 hover:bg-brand-100">
                            {f}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ),
            )}

            {busy && (
              <div className="flex items-center gap-2.5 text-xs text-slate-500">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-brand-50 text-brand-600">
                  <IconSparkles width={12} height={12} className="animate-pulse" />
                </span>
                Searching your knowledge base…
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask(input);
            }}
            className="border-t border-slate-100 p-4"
          >
            <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm focus-within:border-brand-400 focus-within:ring-4 focus-within:ring-brand-100">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void ask(input);
                  }
                }}
                rows={1}
                placeholder="Ask about policies, controls, certifications…"
                className="max-h-32 min-h-[36px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm focus:outline-none"
              />
              <button type="submit" disabled={!input.trim() || busy} className="h-8 rounded-lg bg-brand-600 px-3 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-40">
                Ask
              </button>
            </div>
            <p className="mt-2 text-center text-[10px] text-slate-400">Enter to send · Shift+Enter for a new line · Esc to close</p>
          </form>
        </aside>
      </div>
      <CitationDrawer citation={citation} onClose={() => setCitation(null)} />
    </>
  );
}
