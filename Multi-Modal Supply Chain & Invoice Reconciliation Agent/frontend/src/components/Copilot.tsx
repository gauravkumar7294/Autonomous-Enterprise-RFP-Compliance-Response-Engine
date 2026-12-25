"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, copilotStatus, streamCopilot, type DecisionProposal } from "@/lib/api";
import { money } from "@/lib/format";
import { ArrowRight } from "./ui";

/* ------------------------------------------------------------------------------------ context */

type OpenArgs = { prompt?: string; runId?: string };
const CopilotCtx = createContext<{ open: (args?: OpenArgs) => void; isOpen: boolean }>({ open: () => {}, isOpen: false });
export const useCopilot = () => useContext(CopilotCtx);

/** Name of the window event fired after the copilot's proposal is confirmed (pages reload on it). */
export const DECIDED_EVENT = "recon:decided";

/* ------------------------------------------------------------------------------------ types */

type ToolStep = { name: string; status: "running" | "done" | "error"; detail?: string };
type Msg =
  | { id: number; role: "user"; content: string }
  | { id: number; role: "assistant"; content: string; tools: ToolStep[]; proposals: DecisionProposal[]; error?: string; pending: boolean };

const TOOL_LABEL: Record<string, string> = {
  get_queue_summary: "Checked queue totals",
  list_reconciliations: "Searched reconciliations",
  get_reconciliation: "Read the 3-way match evidence",
  get_purchase_order: "Looked up the purchase order",
  get_vendor_history: "Reviewed vendor history",
  list_intake_documents: "Checked document intake",
  propose_decision: "Prepared a decision for you",
};

const RUN_PATH = /^\/audit\/([0-9a-f-]{36})/i;
const ACTOR_KEY = "recon.analystEmail";

/* ------------------------------------------------------------------------------------ provider */

export function CopilotProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const [pending, setPending] = useState<OpenArgs | null>(null);
  const open = useCallback((args?: OpenArgs) => {
    setOpen(true);
    if (args?.prompt) setPending(args);
  }, []);
  const value = useMemo(() => ({ open, isOpen }), [open, isOpen]);
  return (
    <CopilotCtx.Provider value={value}>
      {children}
      <CopilotDrawer isOpen={isOpen} onClose={() => setOpen(false)} pending={pending} clearPending={() => setPending(null)} />
      {!isOpen && (
        <button
          onClick={() => open()}
          className="fixed bottom-6 right-6 z-40 inline-flex items-center gap-2.5 rounded-full bg-deep py-3 pl-3.5 pr-5 text-[14px] font-semibold text-white shadow-[0_18px_40px_-14px_rgb(1_60_74/0.75)] transition-transform duration-300 hover:-translate-y-0.5"
          aria-label="Open the AP Copilot"
        >
          <SparkIcon className="h-5 w-5 text-brand" />
          Ask Copilot
        </button>
      )}
    </CopilotCtx.Provider>
  );
}

/* ------------------------------------------------------------------------------------ drawer */

function CopilotDrawer({ isOpen, onClose, pending, clearPending }: { isOpen: boolean; onClose: () => void; pending: OpenArgs | null; clearPending: () => void }) {
  const pathname = usePathname();
  const viewingRun = RUN_PATH.exec(pathname)?.[1];
  const [status, setStatus] = useState<{ enabled: boolean; model: string | null } | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);

  useEffect(() => {
    if (!isOpen || status) return;
    copilotStatus()
      .then(setStatus)
      .catch(() => setStatus({ enabled: false, model: null }));
  }, [isOpen, status]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [msgs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && isOpen && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const patchLast = (fn: (m: Extract<Msg, { role: "assistant" }>) => Extract<Msg, { role: "assistant" }>) =>
    setMsgs((all) => {
      const last = all[all.length - 1];
      if (!last || last.role !== "assistant") return all;
      return [...all.slice(0, -1), fn(last)];
    });

  const send = useCallback(
    async (text: string, runId = viewingRun) => {
      const content = text.trim();
      if (!content || busy) return;
      setInput("");
      setBusy(true);
      const user: Msg = { id: nextId.current++, role: "user", content };
      const reply: Msg = { id: nextId.current++, role: "assistant", content: "", tools: [], proposals: [], pending: true };
      // History sent to the model: text turns only, skipping failed or empty answers.
      const history = [...msgs, user]
        .filter((m) => m.role === "user" || (m.content && !m.error))
        .slice(-20)
        .map((m) => ({ role: m.role, content: m.content }));
      setMsgs((all) => [...all, user, reply]);

      const ctrl = new AbortController();
      abort.current = ctrl;
      try {
        await streamCopilot(
          { messages: history, context: runId ? { runId } : {} },
          (e) => {
            if (e.type === "text") patchLast((m) => ({ ...m, content: m.content + e.delta }));
            else if (e.type === "tool")
              patchLast((m) => {
                const tools = [...m.tools];
                const i = tools.findLastIndex((t) => t.name === e.name && t.status === "running");
                if (e.status === "running" || i === -1) tools.push({ name: e.name, status: e.status, detail: e.detail });
                else tools[i] = { name: e.name, status: e.status, detail: e.detail };
                return { ...m, tools };
              });
            else if (e.type === "proposal") patchLast((m) => ({ ...m, proposals: [...m.proposals, e.proposal] }));
            else if (e.type === "error") patchLast((m) => ({ ...m, error: e.message }));
          },
          ctrl.signal,
        );
      } catch (err) {
        if (!ctrl.signal.aborted) {
          const message = err instanceof ApiError ? err.message : "Could not reach the copilot. Check your connection and try again.";
          patchLast((m) => ({ ...m, error: message }));
        }
      } finally {
        patchLast((m) => ({ ...m, pending: false }));
        setBusy(false);
        abort.current = null;
      }
    },
    [busy, msgs, viewingRun],
  );

  // A page asked to open the copilot with a question (e.g. "Explain this exception").
  useEffect(() => {
    if (!pending?.prompt || !status?.enabled || busy) return;
    clearPending();
    void send(pending.prompt, pending.runId);
  }, [pending, status, busy, send, clearPending]);

  const suggestions = viewingRun
    ? ["Explain this exception in plain terms", "What should I decide, and why?", "Draft an e-mail to the vendor about this discrepancy"]
    : ["What needs my review today?", "Which open exception has the biggest variance?", "Which vendors cause the most exceptions?", "Anything stuck in document intake?"];

  return (
    <>
      <div
        className={`fixed inset-0 z-40 bg-deep/20 backdrop-blur-[2px] transition-opacity duration-300 lg:hidden ${isOpen ? "opacity-100" : "pointer-events-none opacity-0"}`}
        onClick={onClose}
      />
      <aside
        aria-label="AP Copilot"
        aria-hidden={!isOpen}
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-[460px] flex-col border-l border-line bg-canvas shadow-[0_0_60px_-10px_rgb(1_60_74/0.35)] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isOpen ? "translate-x-0" : "pointer-events-none translate-x-full"
        }`}
      >
        {/* Header */}
        <div className="band-dark flex items-start justify-between gap-3 px-5 pb-5 pt-5">
          <div>
            <div className="eyebrow text-brand">
              <SparkIcon className="h-3.5 w-3.5" /> AP Copilot
            </div>
            <p className="mt-2 font-serif text-[24px] leading-tight">
              Ask anything about <span className="italic text-brand">your queue</span>
            </p>
            <p className="mt-1 text-[12.5px] text-white/65">
              {viewingRun ? "Looking at the reconciliation on screen. " : ""}Reads live data; decisions always stay with you.
            </p>
          </div>
          <div className="flex items-center gap-1">
            {msgs.length > 0 && (
              <button onClick={() => (abort.current?.abort(), setMsgs([]))} className="rounded px-2 py-1 text-[12px] text-white/70 transition-colors hover:bg-white/10 hover:text-white">
                New chat
              </button>
            )}
            <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded text-white/70 transition-colors hover:bg-white/10 hover:text-white">
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden>
                <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        {/* Conversation */}
        <div ref={scroller} className="scroll-thin flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {status && !status.enabled && (
            <div className="rounded-xl border border-warn/25 bg-warn-soft px-4 py-3 text-[13px] text-warn">
              The copilot isn&apos;t configured on this deployment. An administrator needs to set <code className="font-mono text-[12px]">ANTHROPIC_API_KEY</code>.
            </div>
          )}

          {msgs.length === 0 && status?.enabled !== false && (
            <div className="animate-fade-in">
              <p className="text-[13px] text-muted">Try one of these:</p>
              <div className="mt-3 flex flex-col gap-2">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    onClick={() => send(s)}
                    disabled={!status?.enabled}
                    className="group flex items-center justify-between gap-3 rounded-xl border border-line bg-white px-4 py-3 text-left text-[13.5px] text-ink transition-colors hover:border-brand hover:bg-brand-soft/50 disabled:opacity-50"
                  >
                    {s}
                    <ArrowRight className="shrink-0 text-brand-ink" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {msgs.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="flex justify-end animate-fade-in">
                <div className="max-w-[85%] rounded-2xl rounded-br-md bg-deep px-4 py-2.5 text-[13.5px] leading-relaxed text-white">{m.content}</div>
              </div>
            ) : (
              <div key={m.id} className="animate-fade-in space-y-2.5">
                {m.tools.length > 0 && (
                  <ul className="space-y-1">
                    {m.tools.map((t, i) => (
                      <li key={i} className="flex items-center gap-2 text-[12px] text-muted">
                        {t.status === "running" ? (
                          <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-line-strong border-t-brand-ink" />
                        ) : t.status === "done" ? (
                          <span className="grid h-3 w-3 place-items-center rounded-full bg-brand text-[8px] text-deep">✓</span>
                        ) : (
                          <span className="grid h-3 w-3 place-items-center rounded-full bg-crit text-[8px] text-white">!</span>
                        )}
                        {TOOL_LABEL[t.name] ?? t.name}
                      </li>
                    ))}
                  </ul>
                )}
                {m.content && (
                  <div className="card px-4 py-3 text-[13.5px] leading-relaxed text-ink-2">
                    <Prose text={m.content} />
                  </div>
                )}
                {m.pending && !m.content && (
                  <div className="flex items-center gap-1 px-1 py-2" aria-label="Thinking">
                    <span className="typing-dot" />
                    <span className="typing-dot" />
                    <span className="typing-dot" />
                  </div>
                )}
                {m.proposals.map((p, i) => (
                  <ProposalCard key={i} p={p} />
                ))}
                {m.error && <div className="rounded-xl border border-crit/20 bg-crit-soft px-4 py-2.5 text-[13px] text-crit">{m.error}</div>}
              </div>
            ),
          )}
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
          className="border-t border-line bg-white px-4 py-3"
        >
          <div className="flex items-end gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              rows={1}
              maxLength={8000}
              placeholder={status?.enabled === false ? "Copilot unavailable" : "Ask about an invoice, vendor or PO…"}
              disabled={status?.enabled === false}
              className="input max-h-36 min-h-[42px] resize-none"
            />
            {busy ? (
              <button type="button" onClick={() => abort.current?.abort()} className="btn btn-quiet h-[42px]">
                Stop
              </button>
            ) : (
              <button type="submit" disabled={!input.trim() || !status?.enabled} className="btn btn-primary h-[42px]" aria-label="Send">
                <ArrowRight />
              </button>
            )}
          </div>
          <p className="mt-2 text-[11px] text-muted">AI can make mistakes. Check the evidence on the audit page before you decide.</p>
        </form>
      </aside>
    </>
  );
}

/* ------------------------------------------------------------------------------------ proposal */

const DECISION_LABEL = { APPROVE_SHORT_PAY: "Approve short-pay", APPROVE_FULL: "Approve full amount", REJECT: "Reject invoice" } as const;

function ProposalCard({ p }: { p: DecisionProposal }) {
  const [actor, setActor] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setActor(localStorage.getItem(ACTOR_KEY) ?? ""), []);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(actor);

  async function confirm() {
    if (!emailOk) return setError("Enter your work e-mail: it is recorded in the audit trail.");
    setError(null);
    setState("busy");
    try {
      localStorage.setItem(ACTOR_KEY, actor);
      await api.decide(p.runId, { decision: p.decision, actor, notes: `${p.rationale}\n\n(Drafted with AP Copilot, confirmed by ${actor})` });
      setState("sent");
      window.dispatchEvent(new CustomEvent(DECIDED_EVENT, { detail: { runId: p.runId } }));
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  }

  const tone = p.decision === "REJECT" ? "border-crit/30" : p.decision === "APPROVE_FULL" ? "border-warn/30" : "border-brand";
  return (
    <div className={`rounded-2xl border-2 ${tone} bg-white p-4`}>
      <div className="eyebrow text-brand-ink">Proposed decision · needs your confirmation</div>
      <div className="mt-2 flex items-baseline justify-between gap-3">
        <span className="text-[15px] font-semibold text-ink">{DECISION_LABEL[p.decision]}</span>
        {p.decision === "APPROVE_SHORT_PAY" && <span className="num font-serif text-[20px] text-deep">{money(p.recommendedPayable, p.currency ?? "USD")}</span>}
      </div>
      <p className="mt-1 text-[12px] text-muted">
        PO <span className="font-mono">{p.poNumber}</span>
        {p.invoiceNumber && (
          <>
            {" "}
            · Invoice <span className="font-mono">{p.invoiceNumber}</span>
          </>
        )}{" "}
        ·{" "}
        <Link href={`/audit/${p.runId}`} className="font-medium text-brand-ink hover:underline">
          Open evidence
        </Link>
      </p>
      <p className="mt-2 rounded-lg bg-sunken px-3 py-2 text-[12.5px] leading-relaxed text-ink-2">{p.rationale}</p>
      {state === "sent" ? (
        <p className="mt-3 flex items-center gap-2 text-[13px] font-medium text-good">
          <span className="live-dot" /> Sent to the workflow. The run closes in a moment.
        </p>
      ) : (
        <div className="mt-3 flex gap-2">
          <input value={actor} onChange={(e) => setActor(e.target.value)} placeholder="you@company.com" type="email" className="input py-2 text-[13px]" aria-label="Your work e-mail" />
          <button onClick={confirm} disabled={state === "busy"} className={`btn ${p.decision === "REJECT" ? "btn-danger" : "btn-dark"} shrink-0`}>
            {state === "busy" ? "Sending…" : "Confirm"}
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-[12.5px] text-crit">{error}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------------------------ prose */

/** Minimal, safe Markdown subset: paragraphs, "-" bullets, **bold**, `code`. No HTML is injected. */
function Prose({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  let list: string[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) blocks.push(<p key={blocks.length}>{inline(para.join(" "))}</p>);
    para = [];
  };
  const flushList = () => {
    if (list.length)
      blocks.push(
        <ul key={blocks.length}>
          {list.map((l, i) => (
            <li key={i}>{inline(l)}</li>
          ))}
        </ul>,
      );
    list = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    const bullet = /^[-*•]\s+(.*)$/.exec(line) ?? /^\d+[.)]\s+(.*)$/.exec(line);
    if (bullet) {
      flushPara();
      list.push(bullet[1]!);
    } else if (!line) {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line.replace(/^#{1,6}\s+/, ""));
    }
  }
  flushPara();
  flushList();
  return <div className="chat-prose">{blocks}</div>;
}

function inline(s: string): React.ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : part.startsWith("`") && part.endsWith("`") && part.length > 2 ? (
      <code key={i}>{part.slice(1, -1)}</code>
    ) : (
      part
    ),
  );
}

export function SparkIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden className={className}>
      <path d="M10 1.8 11.9 7.6 17.7 9.5 11.9 11.4 10 17.2 8.1 11.4 2.3 9.5 8.1 7.6Z" fill="currentColor" />
      <path d="M16.2 1.9 16.8 3.6 18.5 4.2 16.8 4.8 16.2 6.5 15.6 4.8 13.9 4.2 15.6 3.6Z" fill="currentColor" opacity=".7" />
    </svg>
  );
}
