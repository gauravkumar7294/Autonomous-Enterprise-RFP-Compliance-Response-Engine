"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ActionApprovalCard } from "@/components/ActionApprovalCard";
import { AgentInsights, HandoffBrief } from "@/components/AgentInsights";
import { DiagnosticTimeline } from "@/components/DiagnosticTimeline";
import { Badge, Button, Card, ChurnBadge, Empty, PriorityBadge, RiskBadge, SentimentBadge, StatusBadge } from "@/components/ui";
import { api, insightOf, type TicketDetail, type TicketSummary } from "@/lib/api";
import { ACTION_LABEL, ago, humanize, time } from "@/lib/format";
import { useLiveEvents } from "@/lib/live";

type Filter = "all" | "needs_review" | "p1";
type Sort = "newest" | "priority";
type Tab = "action" | "agents" | "diagnosis" | "audit";

const PRIORITY_RANK: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };

export default function InboxPage() {
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("priority");
  const [search, setSearch] = useState("");
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // Deep link: /inbox?t=<ticket id> (from Incidents, Knowledge, Dashboard).
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("t");
    if (t) setSelected(t);
  }, []);

  const loadTickets = useCallback(async () => {
    try {
      setTickets(await api.tickets());
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const d = await api.ticket(id);
      if (selectedRef.current === id) {
        setDetail(d);
        setDetailError(null);
      }
    } catch (e) {
      // Keep the last good detail; only surface the error if there is none.
      if (selectedRef.current === id) setDetailError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refresh = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void loadTickets();
      if (selectedRef.current) void loadDetail(selectedRef.current);
    }, 150);
  }, [loadTickets, loadDetail]);

  const { connected } = useLiveEvents(refresh);

  useEffect(() => {
    void loadTickets();
    const poll = setInterval(refresh, connected ? 30_000 : 5_000);
    return () => clearInterval(poll);
  }, [loadTickets, refresh, connected]);

  // A deep link may carry the visible ticket number (#1012) instead of the id.
  useEffect(() => {
    if (!selected || tickets.some((t) => t.id === selected)) return;
    const match = tickets.find((t) => t.external_ticket_id === selected.replace(/^#/, ""));
    if (match) setSelected(match.id);
  }, [selected, tickets]);

  useEffect(() => {
    setDetail(null);
    setDetailError(null);
    if (selected) {
      void loadDetail(selected);
      window.history.replaceState(null, "", `/inbox?t=${selected}`);
    }
  }, [selected, loadDetail]);

  const q = search.trim().toLowerCase();
  const visible = tickets
    .filter((t) => (filter === "needs_review" ? t.status === "AWAITING_APPROVAL" : filter === "p1" ? t.priority === "P1" : true))
    .filter((t) => !q || `${t.subject} ${t.requester_email} ${t.external_ticket_id}`.toLowerCase().includes(q))
    .sort((a, b) =>
      sort === "priority"
        ? (PRIORITY_RANK[a.priority ?? "P4"] ?? 4) - (PRIORITY_RANK[b.priority ?? "P4"] ?? 4) || b.updated_at.localeCompare(a.updated_at)
        : b.updated_at.localeCompare(a.updated_at),
    );
  const counts = {
    all: tickets.length,
    needs_review: tickets.filter((t) => t.status === "AWAITING_APPROVAL").length,
    p1: tickets.filter((t) => t.priority === "P1").length,
  };

  return (
    <div className="grid h-full grid-cols-[minmax(320px,380px)_minmax(0,1fr)_minmax(400px,500px)]">
      {/* ------------------------------------------------ inbox */}
      <aside className="flex min-h-0 flex-col border-r border-line bg-white">
        <div className="border-b border-line px-5 pb-3 pt-5">
          <div className="flex items-center gap-2">
            <h1 className="font-display text-2xl font-semibold tracking-tight">Inbox</h1>
            <span
              className={`size-2 rounded-full ${connected ? "animate-pulse-dot bg-good" : "bg-line-strong"}`}
              title={connected ? "Live updates connected" : "Live updates disconnected: polling"}
            />
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="ml-auto rounded-md border border-line bg-white px-2 py-1 text-xs text-ink-2" aria-label="Sort">
              <option value="priority">Sort: priority</option>
              <option value="newest">Sort: newest</option>
            </select>
          </div>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search subject, email, #id"
            className="mt-3 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-violet/25"
          />
          <div className="mt-3 flex gap-1 text-xs">
            {(
              [
                ["all", "All"],
                ["needs_review", "Needs review"],
                ["p1", "P1"],
              ] as const
            ).map(([f, label]) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-full px-3 py-1 ${filter === f ? "bg-navy font-medium text-white" : "bg-sunken text-ink-2 hover:bg-line"}`}
              >
                {label} · {counts[f]}
              </button>
            ))}
          </div>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {loadError && <li className="p-4 text-sm text-crit">API unavailable: {loadError}</li>}
          {!loadError && visible.length === 0 && (
            <li>
              <Empty>No tickets here. Use “Simulate ticket” in the header to send one through the mock Zendesk.</Empty>
            </li>
          )}
          {visible.map((t) => (
            <li key={t.id}>
              <button
                onClick={() => setSelected(t.id)}
                aria-current={selected === t.id}
                className={`relative w-full border-b border-line px-5 py-3.5 text-left transition-colors ${selected === t.id ? "bg-peach-soft" : "hover:bg-surface"}`}
              >
                {selected === t.id && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-[#f27b3d] via-[#e0457b] to-[#9b51e0]" />}
                <div className="flex items-center gap-2">
                  {t.priority && <PriorityBadge p={t.priority} />}
                  <span className="truncate text-[15px] font-medium">{t.subject}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted">{ago(t.updated_at)}</span>
                </div>
                <div className="mt-0.5 truncate text-xs text-muted">
                  {t.requester_email} · {t.source} #{t.external_ticket_id}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <StatusBadge status={t.status} />
                  {t.action_type && <Badge>{ACTION_LABEL[t.action_type] ?? t.action_type}</Badge>}
                  {t.pending_risk && <RiskBadge risk={t.pending_risk} />}
                  {t.sentiment && t.sentiment !== "neutral" && <SentimentBadge s={t.sentiment} />}
                  {t.churn_risk && <ChurnBadge risk={t.churn_risk} />}
                </div>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      {/* ------------------------------------------------ thread */}
      <section className="min-h-0 overflow-y-auto bg-surface">
        {!selected ? (
          <Empty>
            <div>
              <p className="font-display text-xl font-medium text-ink">Pick a ticket</p>
              <p className="mt-1">The thread appears here, the agents&apos; work on the right.</p>
            </div>
          </Empty>
        ) : !detail ? (
          <Empty>{detailError && (tickets.length > 0 || !/^#?\d+$/.test(selected)) ? "Ticket not found." : "Loading…"}</Empty>
        ) : (
          <Thread detail={detail} onFollowup={refresh} />
        )}
      </section>

      {/* ------------------------------------------------ copilot sidebar */}
      <aside className="min-h-0 overflow-y-auto border-l border-line bg-white">
        {!detail ? (
          <Empty>The copilot shows the agents&apos; investigation and any action awaiting your approval.</Empty>
        ) : (
          <Copilot detail={detail} onChanged={refresh} />
        )}
      </aside>
    </div>
  );
}

function Thread({ detail, onFollowup }: { detail: TicketDetail; onFollowup: () => void }) {
  const { ticket } = detail;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const sentReplies = detail.approvals.filter((a) => a.final_reply && (a.status === "EXECUTED" || a.status === "APPROVED"));
  const items = [
    ...ticket.messages.map((m) => ({ kind: "customer" as const, at: m.at, body: m.body, by: null as string | null })),
    ...sentReplies.map((a) => ({ kind: "agent" as const, at: a.reviewed_at ?? a.created_at, body: a.final_reply!, by: a.reviewed_by })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  async function sendFollowup() {
    setBusy(true);
    try {
      await api.followup(ticket.external_ticket_id, text);
      setText("");
      onFollowup();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-8">
      <div className="mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-display text-[28px] font-medium leading-tight tracking-tight">{ticket.subject}</h1>
          <StatusBadge status={ticket.status} />
        </div>
        <p className="mt-1.5 text-sm text-muted">
          {ticket.requester_email} · {ticket.source} #{ticket.external_ticket_id} · opened {time(ticket.created_at)}
          {ticket.customer_id ? ` · customer ${ticket.customer_id}` : " · unknown requester"}
        </p>
      </div>
      <HandoffBrief detail={detail} />
      <ol className="space-y-4">
        {items.map((m, i) => (
          <li key={i} className={`flex ${m.kind === "agent" ? "justify-end" : ""}`}>
            <div className={`max-w-[85%] rounded-[18px] border px-5 py-4 text-[15px] ${m.kind === "agent" ? "border-transparent bg-navy text-white" : "border-line bg-white shadow-card"}`}>
              <div className={`mb-1.5 text-xs ${m.kind === "agent" ? "text-white/60" : "text-muted"}`}>
                {m.kind === "agent" ? `Support · ${m.by ?? "operator"}` : ticket.requester_email} · {time(m.at)}
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-muted">Customer text is shown after PII and secret redaction, exactly as the agents saw it.</p>

      {ticket.source === "mock" && (
        <Card title="Simulate a customer follow-up" className="mt-8">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            placeholder="e.g. “Any update? Still locked out.” — re-runs every agent on the whole thread (debounced)"
            className="w-full rounded-lg border border-line-strong p-3 text-sm"
          />
          <div className="mt-2 flex justify-end">
            <Button variant="dark" onClick={sendFollowup} disabled={busy || !text.trim()}>
              {busy ? "Sending…" : "Send as customer"}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function Copilot({ detail, onChanged }: { detail: TicketDetail; onChanged: () => void }) {
  const [tab, setTab] = useState<Tab>("action");
  const run = detail.runs[0];
  const pending = detail.approvals.filter((a) => a.status === "PENDING");
  const history = detail.approvals.filter((a) => a.status !== "PENDING");
  const qa = insightOf(detail, "reply_qa")?.output ?? null;

  const TABS: { id: Tab; label: string; count?: number }[] = [
    { id: "action", label: "Action", count: pending.length },
    { id: "agents", label: "Agents", count: detail.insights?.length },
    { id: "diagnosis", label: "Diagnosis" },
    { id: "audit", label: "Audit", count: detail.audit.length },
  ];

  return (
    <div>
      <div className="sticky top-0 z-10 border-b border-line bg-white/95 px-4 pt-4 backdrop-blur">
        <div className="mb-3 flex items-center">
          <h2 className="font-display text-lg font-semibold">
            <span className="text-gradient">Copilot</span>
          </h2>
          {detail.ticket.status === "DIAGNOSING" && (
            <span className="ml-auto flex items-center gap-1.5 text-xs text-info">
              <span className="size-2 animate-pulse-dot rounded-full bg-info" /> agents working…
            </span>
          )}
        </div>
        <div className="flex gap-1" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-3 pb-2 text-sm ${tab === t.id ? "border-navy font-semibold text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              {t.label}
              {t.count ? <span className="ml-1 rounded-full bg-sunken px-1.5 text-[11px] text-ink-2">{t.count}</span> : null}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-4 p-4">
        {!run && detail.ticket.status === "DIAGNOSING" && (
          <p className="rounded-xl bg-info-soft px-3 py-2 text-sm text-info">Investigating: reading billing, CRM, logs and SOPs…</p>
        )}
        {!run && detail.ticket.status !== "DIAGNOSING" && <Empty>No diagnosis yet.</Empty>}

        {run && tab === "action" && (
          <>
            {pending.length === 0 && <p className="rounded-xl bg-sunken px-3 py-2 text-sm text-ink-2">Nothing awaiting approval on this ticket.</p>}
            {pending.map((a) => (
              <ActionApprovalCard key={a.id} approval={a} onDone={onChanged} qa={qa} />
            ))}
            {history.length > 0 && (
              <div className="space-y-3 pt-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Action history</h3>
                {history.map((a) => (
                  <ActionApprovalCard key={a.id} approval={a} onDone={onChanged} />
                ))}
              </div>
            )}
          </>
        )}
        {run && tab === "agents" && <AgentInsights detail={detail} />}
        {run && tab === "diagnosis" && <DiagnosticTimeline run={run} />}
        {tab === "audit" && (
          <ol className="space-y-1.5 text-xs">
            {detail.audit.map((e) => (
              <li key={e.id} className="flex gap-2 rounded-lg border border-line px-3 py-2">
                <span className="w-32 shrink-0 text-muted">{time(e.created_at)}</span>
                <code className="shrink-0 font-medium">{e.event}</code>
                <span className="ml-auto truncate text-muted">{humanize(e.actor)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
