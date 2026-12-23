"use client";

/** Long-form page sections shared by the console's overview pages: headers, steps, FAQs, CTA, footer, feeds. */
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Badge, ButtonLink, type Tone } from "@/components/ui";
import { api, type AuditEntry } from "@/lib/api";
import { ago, humanize } from "@/lib/format";
import { useLiveEvents } from "@/lib/live";

export function SectionHeader({ eyebrow, title, accent, sub, align = "left", children }: { eyebrow?: string; title: string; accent?: string; sub?: ReactNode; align?: "left" | "center"; children?: ReactNode }) {
  const center = align === "center";
  return (
    <div className={`mb-8 flex flex-wrap items-end gap-4 ${center ? "flex-col items-center text-center" : ""}`}>
      <div className={`min-w-0 flex-1 ${center ? "mx-auto max-w-2xl" : ""}`}>
        {eyebrow && <div className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-peach-ink">{eyebrow}</div>}
        <h2 className="font-display text-3xl font-medium leading-tight tracking-tight text-ink md:text-[36px]">
          {title} {accent && <span className="text-gradient">{accent}</span>}
        </h2>
        {sub && <p className={`mt-2 text-[15px] leading-relaxed text-ink-2 ${center ? "" : "max-w-2xl"}`}>{sub}</p>}
      </div>
      {children}
    </div>
  );
}

/** A full-width band; alternate tones give long pages rhythm. */
export function Band({ tone = "plain", children, id }: { tone?: "plain" | "wash" | "surface" | "navy"; children: ReactNode; id?: string }) {
  const bg = { plain: "bg-white", wash: "bg-wash", surface: "bg-surface", navy: "bg-navy text-white" }[tone];
  return (
    <section id={id} className={`${bg} border-t border-line`}>
      <div className="mx-auto max-w-6xl px-6 py-16">{children}</div>
    </section>
  );
}

export type Step = { title: string; body: ReactNode; meta?: string };

export function Steps({ steps, columns = 5 }: { steps: Step[]; columns?: 3 | 4 | 5 }) {
  const cols = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5" }[columns];
  return (
    <ol className={`grid gap-4 sm:grid-cols-2 ${cols}`}>
      {steps.map((s, i) => (
        <li key={s.title} className="relative rounded-[20px] border border-line bg-white p-5 shadow-card">
          <span className="grid size-8 place-items-center rounded-full bg-gradient-to-br from-[#f27b3d] via-[#e0457b] to-[#9b51e0] text-sm font-semibold text-white">{i + 1}</span>
          <h3 className="mt-4 font-display text-lg font-semibold leading-snug">{s.title}</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{s.body}</p>
          {s.meta && <p className="mt-3 font-mono text-[11px] text-muted">{s.meta}</p>}
        </li>
      ))}
    </ol>
  );
}

export type Feature = { title: string; body: ReactNode; tag?: string };

export function FeatureGrid({ items, columns = 3 }: { items: Feature[]; columns?: 2 | 3 | 4 }) {
  const cols = { 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-2 lg:grid-cols-4" }[columns];
  return (
    <div className={`grid gap-4 ${cols}`}>
      {items.map((f) => (
        <div key={f.title} className="rounded-[20px] border border-line bg-white p-6 shadow-card">
          {f.tag && <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-violet-ink">{f.tag}</div>}
          <h3 className="font-display text-lg font-semibold leading-snug">{f.title}</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{f.body}</p>
        </div>
      ))}
    </div>
  );
}

export function Faq({ items }: { items: { q: string; a: ReactNode }[] }) {
  return (
    <div className="divide-y divide-line overflow-hidden rounded-[20px] border border-line bg-white">
      {items.map((it) => (
        <details key={it.q} className="group px-6 py-4 [&_summary::-webkit-details-marker]:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-ink">
            {it.q}
            <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-sunken text-ink-2 transition-transform group-open:rotate-45">
              +
            </span>
          </summary>
          <div className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-2">{it.a}</div>
        </details>
      ))}
    </div>
  );
}

export function CtaBand({ title, accent, sub, primary, secondary }: { title: string; accent?: string; sub: string; primary: { href: string; label: string }; secondary?: { href: string; label: string } }) {
  return (
    <section className="mx-auto max-w-6xl bg-white px-6 pb-16">
      <div className="relative overflow-hidden rounded-[28px] bg-navy px-8 py-14 text-center text-white md:px-16">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-[#9b51e0]/40 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-28 -left-16 size-72 rounded-full bg-[#f27b3d]/35 blur-3xl" />
        <h2 className="relative font-display text-3xl font-medium tracking-tight md:text-[40px]">
          {title} {accent && <span className="bg-gradient-to-r from-[#f8a46b] via-[#f17aa5] to-[#c39bf5] bg-clip-text text-transparent">{accent}</span>}
        </h2>
        <p className="relative mx-auto mt-3 max-w-xl text-white/75">{sub}</p>
        <div className="relative mt-8 flex flex-wrap justify-center gap-3">
          <ButtonLink href={primary.href}>
            {primary.label} <span aria-hidden>→</span>
          </ButtonLink>
          {secondary && (
            <Link href={secondary.href} className="inline-flex items-center gap-2 rounded-xl border border-white/30 px-5 py-2.5 text-sm font-medium text-white hover:bg-white/10">
              {secondary.label} <span aria-hidden>→</span>
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

const FOOTER = [
  { head: "Operate", links: [["Dashboard", "/"], ["Inbox", "/inbox"], ["Incidents", "/incidents"]] },
  { head: "Agents", links: [["Agent fleet", "/agents"], ["Knowledge base", "/knowledge"]] },
  { head: "Trust", links: [["Policy guard", "/policy"], ["Audit log", "/audit"]] },
] as const;

export function PageFooter() {
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto grid max-w-6xl gap-8 px-6 py-12 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <div className="font-display text-lg font-semibold">
            support<span className="text-gradient">copilot</span>
          </div>
          <p className="mt-2 max-w-xs text-sm text-ink-2">Read-only agents, a deterministic guard and a human in the loop for anything that touches money or credentials.</p>
        </div>
        {FOOTER.map((col) => (
          <div key={col.head}>
            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">{col.head}</div>
            <ul className="mt-3 space-y-2 text-sm">
              {col.links.map(([label, href]) => (
                <li key={href}>
                  <Link href={href} className="text-ink-2 hover:text-ink">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-line py-4 text-center text-xs text-muted">Every write is guarded, every step is on the record.</div>
    </footer>
  );
}

/* ------------------------------------------------------------------ audit-driven feeds */

export const EVENT_META: Record<string, { label: string; tone: Tone }> = {
  "ticket.message_received": { label: "Customer message received", tone: "neutral" },
  "agent.proposed": { label: "Agent proposed an action", tone: "accent" },
  "agent.failed": { label: "Agent run failed", tone: "crit" },
  "action.auto_executed": { label: "Auto-executed (LOW risk)", tone: "good" },
  "action.executed": { label: "Executed after approval", tone: "good" },
  "action.failed": { label: "Execution failed", tone: "crit" },
  "guard.auto_execute": { label: "Guard: auto-execute", tone: "good" },
  "guard.awaiting_approval": { label: "Guard: needs approval", tone: "warn" },
  "guard.blocked": { label: "Guard blocked a proposal", tone: "crit" },
  "guard.no_action": { label: "Guard: no write needed", tone: "neutral" },
  "guard.blocked_at_execution": { label: "Guard blocked at execution", tone: "crit" },
  "operator.approved": { label: "Operator approved", tone: "info" },
  "operator.rejected": { label: "Operator rejected", tone: "warn" },
  "operator.agent_toggled": { label: "Agent switched on/off", tone: "neutral" },
};

export function eventLabel(e: string) {
  return EVENT_META[e]?.label ?? humanize(e);
}

/** Polls the audit log and refreshes on live events. */
export function useAudit() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const load = () => api.audit().then(setEntries).catch(() => setEntries((e) => e ?? []));
  useLiveEvents(() => void load());
  useEffect(() => {
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);
  return entries;
}

export function ActivityFeed({ entries, limit = 10, filter }: { entries: AuditEntry[] | null; limit?: number; filter?: (e: AuditEntry) => boolean }) {
  if (!entries) return <p className="text-sm text-muted">Loading…</p>;
  const rows = (filter ? entries.filter(filter) : entries).slice(0, limit);
  if (!rows.length) return <p className="text-sm text-muted">Nothing here yet.</p>;
  return (
    <ol className="relative space-y-4 before:absolute before:inset-y-1 before:left-[7px] before:w-px before:bg-line">
      {rows.map((e) => {
        const meta = EVENT_META[e.event];
        return (
          <li key={e.id} className="relative pl-7">
            <span className={`absolute left-0 top-1.5 size-[15px] rounded-full border-[3px] border-white ring-1 ring-line ${dotColor(meta?.tone)}`} aria-hidden />
            <div className="flex flex-wrap items-center gap-x-2 text-sm">
              <span className="font-medium text-ink">{eventLabel(e.event)}</span>
              <span className="text-xs text-muted">{ago(e.created_at)}</span>
            </div>
            <div className="mt-0.5 text-xs text-ink-2">
              {e.actor}
              {e.external_ticket_id && (
                <>
                  {" · "}
                  <Link href={`/inbox?t=${e.ticket_id}`} className="text-violet-ink hover:underline">
                    ticket #{e.external_ticket_id}
                  </Link>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function dotColor(t?: Tone) {
  return { good: "bg-good", crit: "bg-crit", warn: "bg-warn", info: "bg-info", accent: "bg-violet", peach: "bg-peach", neutral: "bg-line-strong" }[t ?? "neutral"];
}

export function MetricTile({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "peach" | "violet" }) {
  const bg = tone === "peach" ? "bg-peach-card" : tone === "violet" ? "bg-violet-card" : "bg-white";
  return (
    <div className={`rounded-[20px] border border-line p-5 shadow-card ${bg}`}>
      <div className="text-[13px] text-muted">{label}</div>
      <div className="mt-1 font-display text-3xl font-semibold tabular-nums tracking-tight text-ink">{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-2">{hint}</div>}
    </div>
  );
}

export function Check({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-2.5 text-sm leading-relaxed text-ink-2">
      <span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-good-soft text-[11px] font-bold text-good">
        ✓
      </span>
      <span>{children}</span>
    </li>
  );
}

export { Badge };
