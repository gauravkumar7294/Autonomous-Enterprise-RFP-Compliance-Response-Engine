"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { RunStatusBadge } from "@/components/Badges";
import { SparkIcon, useCopilot } from "@/components/Copilot";
import { ArrowRight, EmptyState, SearchIcon, Segmented, Skeleton, SkeletonRows } from "@/components/ui";
import { api, type RunStatus, type RunSummary, type Stats } from "@/lib/api";
import { humanCode, money, signedMoney, when } from "@/lib/format";

type Tab = RunStatus | "ALL";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "EXCEPTION", label: "Needs review" },
  { key: "MATCHED", label: "Auto-approved" },
  { key: "RESOLVED", label: "Resolved" },
  { key: "ALL", label: "All" },
];

const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties;

export default function QueuePage() {
  const router = useRouter();
  const copilot = useCopilot();
  const [tab, setTab] = useState<Tab>("EXCEPTION");
  const [q, setQ] = useState("");
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([api.runs({ status: tab === "ALL" ? undefined : tab, q: q.trim() || undefined }), api.stats()]);
      setRuns(r.items);
      setStats(s);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [tab, q]);

  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    const every = setInterval(load, 10_000);
    return () => {
      clearTimeout(t);
      clearInterval(every);
    };
  }, [load, q]);

  const exceptions = Number(stats?.exceptions ?? 0);
  const triage = Number(stats?.needs_triage ?? 0);

  return (
    <div className="space-y-12">
      {/* Hero */}
      <section className="grid items-center gap-10 lg:grid-cols-[1.25fr_1fr]">
        <div>
          <span className="pill enter">
            <span className="live-dot text-brand-ink" />
            <span>
              <b className="font-semibold text-ink">{stats ? exceptions : "—"}</b> {exceptions === 1 ? "invoice is" : "invoices are"} waiting for a decision
            </span>
          </span>
          <h1 className="enter mt-6 text-[44px] leading-[1.04] text-deep sm:text-[64px]" style={stagger(1)}>
            Every invoice matched to what was <span className="accent-word">ordered</span> &amp; <span className="accent-word">received</span>
          </h1>
          <p className="enter mt-6 max-w-xl text-[17px] leading-relaxed text-ink-2" style={stagger(2)}>
            The agent reads each invoice and bill of lading, checks quantities, prices, duplicates and arithmetic against the purchase order, and pays clean
            ones automatically. Exceptions wait here, with the evidence and an AI copilot to explain them.
          </p>
          <div className="enter mt-8 flex flex-wrap gap-3" style={stagger(3)}>
            <button onClick={() => setTab("EXCEPTION")} className="btn btn-dark px-5 py-3 text-[15px]">
              Review exceptions
              <ArrowRight />
            </button>
            <button onClick={() => copilot.open({ prompt: "What needs my review today? Prioritise by payment risk." })} className="btn btn-outline px-5 py-3 text-[15px]">
              <SparkIcon className="h-4 w-4" />
              Ask Copilot to prioritise
            </button>
          </div>
        </div>
        <MatchRateCard stats={stats} />
      </section>

      {/* Stats */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat i={0} index="01" label="Awaiting review" value={stats ? String(exceptions) : undefined} pill={exceptions > 0 ? "Workflows paused" : "All clear"} pillTone={exceptions > 0 ? "warn" : "good"} />
        <Stat
          i={1}
          index="02"
          label="Open variance"
          value={stats ? signedMoney(stats.open_variance) : undefined}
          valueTone={Number(stats?.open_variance ?? 0) < 0 ? "text-crit" : undefined}
          pill="Billed vs payable"
        />
        <Stat i={2} index="03" label="Auto-approved" value={stats ? money(stats.auto_approved_amount) : undefined} pill={stats ? `${stats.matched} ${Number(stats.matched) === 1 ? "invoice" : "invoices"}` : undefined} pillTone="good" />
        <Stat
          i={3}
          index="04"
          label="In intake"
          value={stats ? String(stats.awaiting_extraction) : undefined}
          suffix="processing"
          pill={triage > 0 ? `${triage} need triage` : "Nothing to triage"}
          pillTone={triage > 0 ? "crit" : undefined}
          href={triage > 0 ? "/intake" : undefined}
        />
      </section>

      {/* Queue */}
      <section className="card enter overflow-hidden" style={stagger(6)}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <Segmented label="Filter by status" options={TABS} value={tab} onChange={setTab} />
          <label className="relative block w-full sm:w-72">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search PO, invoice #, vendor" className="input pl-9" />
          </label>
        </div>

        {error && <div className="border-b border-crit/10 bg-crit-soft px-5 py-2.5 text-sm text-crit">Could not load the queue: {error}</div>}

        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="border-b border-line bg-surface">
              <tr>
                <th className="th pl-5 pr-2">Status</th>
                <th className="th px-2">PO</th>
                <th className="th px-2">Vendor</th>
                <th className="th px-2">Invoice #</th>
                <th className="th px-2 text-right">Invoice total</th>
                <th className="th px-2 text-right">Payable</th>
                <th className="th px-2 text-right">Variance</th>
                <th className="th px-2">Findings</th>
                <th className="th pl-2 pr-5 text-right">Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {runs === null && !error && <SkeletonRows cols={9} />}
              {runs?.map((r, idx) => {
                const cur = r.currency ?? "USD";
                const blocking = r.discrepancies.filter((d) => d.severity === "BLOCKING");
                const variance = Number(r.variance_amount ?? 0);
                return (
                  <tr key={r.id} onClick={() => router.push(`/audit/${r.id}`)} className="row enter cursor-pointer" style={stagger(Math.min(idx, 12))}>
                    <td className="py-3.5 pl-5 pr-2">
                      <RunStatusBadge status={r.status} resolution={r.resolution} />
                    </td>
                    <td className="px-2 py-3.5 font-mono text-[12.5px] text-ink">
                      <Link href={`/audit/${r.id}`} className="transition-colors hover:text-brand-ink" onClick={(e) => e.stopPropagation()}>
                        {r.po_number}
                      </Link>
                    </td>
                    <td className="max-w-[220px] truncate px-2 py-3.5 font-medium text-ink">{r.vendor_name ?? r.vendor_id ?? "—"}</td>
                    <td className="px-2 py-3.5 font-mono text-[12.5px] text-ink-2">{r.invoice_number ?? "—"}</td>
                    <td className="num px-2 py-3.5 text-right text-ink-2">{money(r.invoice_total, cur)}</td>
                    <td className="num px-2 py-3.5 text-right font-semibold text-ink">{money(r.recommended_payable, cur)}</td>
                    <td className={`num px-2 py-3.5 text-right font-medium ${variance < 0 ? "text-crit" : variance > 0 ? "text-warn" : "text-muted"}`}>
                      {variance === 0 ? "—" : signedMoney(variance, cur)}
                    </td>
                    <td className="px-2 py-3.5">
                      <div className="flex max-w-[320px] flex-wrap gap-1">
                        {blocking.slice(0, 2).map((d, i) => (
                          <span key={i} className="rounded-md bg-crit-soft px-2 py-0.5 text-[11.5px] font-medium text-crit">
                            {humanCode(d.code)}
                          </span>
                        ))}
                        {blocking.length > 2 && <span className="self-center text-[11.5px] text-muted">+{blocking.length - 2}</span>}
                        {blocking.length === 0 && <span className="text-[12px] text-muted">—</span>}
                      </div>
                    </td>
                    <td className="whitespace-nowrap py-3.5 pl-2 pr-5 text-right text-[12.5px] text-muted">
                      <span className="inline-flex items-center gap-2">
                        {when(r.created_at)}
                        <span className="row-chevron text-brand-ink">
                          <ArrowRight />
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {runs?.length === 0 && (
            <EmptyState
              title={tab === "EXCEPTION" ? "No exceptions waiting" : "Nothing here yet"}
              body={tab === "EXCEPTION" ? "Everything that arrived has been matched or decided." : "Upload an invoice and its bill of lading to start a reconciliation."}
            />
          )}
        </div>
      </section>
    </div>
  );
}

const PILL_TONE = {
  good: "text-good",
  warn: "text-warn",
  crit: "text-crit",
} as const;

function Stat({
  i,
  index,
  label,
  value,
  suffix,
  valueTone,
  pill,
  pillTone,
  href,
}: {
  i: number;
  index: string;
  label: string;
  value?: string;
  suffix?: string;
  valueTone?: string;
  pill?: string;
  pillTone?: keyof typeof PILL_TONE;
  href?: string;
}) {
  const body = (
    <div className={`card enter h-full p-6 ${href ? "card-hover" : ""}`} style={stagger(i + 3)}>
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow text-muted">
          <span className="grid h-5 min-w-5 place-items-center rounded-sm bg-brand-soft px-1 text-[10px] font-bold tracking-normal text-brand-ink">{index}</span>
          {label}
        </span>
        {pill && <span className={`pill py-0.5 text-[11.5px] ${pillTone ? PILL_TONE[pillTone] : ""}`}>{pill}</span>}
      </div>
      <div className="mt-5 flex items-baseline gap-2">
        {value === undefined ? (
          <Skeleton className="h-8 w-28" />
        ) : (
          <span className={`num font-serif text-[38px] leading-none ${valueTone ?? "text-deep"}`}>{value}</span>
        )}
        {suffix && value !== undefined && <span className="text-[13px] text-muted">{suffix}</span>}
      </div>
      {href && (
        <div className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-brand-ink">
          Open intake <ArrowRight />
        </div>
      )}
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Loopio-style product card: the share of invoices the agent settled without a human. */
function MatchRateCard({ stats }: { stats: Stats | null }) {
  const total = Number(stats?.total ?? 0);
  const auto = Number(stats?.matched ?? 0);
  const resolved = Number(stats?.resolved ?? 0);
  const open = Number(stats?.exceptions ?? 0);
  const rate = total > 0 ? Math.round((auto / total) * 100) : null;
  const seg = (n: number) => (total > 0 ? `${(n / total) * 100}%` : "0%");
  return (
    <div className="enter relative" style={stagger(2)}>
      <div className="absolute -inset-4 -z-10 rounded-[32px] bg-gradient-to-br from-brand/25 via-brand-soft to-transparent blur-2xl" aria-hidden />
      <div className="card overflow-hidden">
        <div className="band-dark px-6 pb-6 pt-5">
          <div className="eyebrow text-brand">Touchless rate</div>
          <div className="mt-3 flex items-baseline gap-2">
            {stats ? <span className="num font-serif text-[64px] leading-none">{rate ?? "—"}</span> : <Skeleton className="h-14 w-28 bg-white/10" />}
            {rate !== null && <span className="font-serif text-[28px] text-brand">%</span>}
          </div>
          <p className="mt-2 text-[13px] text-white/70">of invoices matched and paid with no human touch</p>
        </div>
        <div className="space-y-4 px-6 py-5">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-chip">
            <span className="bg-brand transition-[width] duration-700" style={{ width: seg(auto) }} />
            <span className="bg-deep transition-[width] duration-700" style={{ width: seg(resolved) }} />
            <span className="bg-warn transition-[width] duration-700" style={{ width: seg(open) }} />
          </div>
          <dl className="grid grid-cols-3 gap-3 text-[12px]">
            {[
              ["Auto-approved", auto, "bg-brand"],
              ["Decided by analysts", resolved, "bg-deep"],
              ["Waiting", open, "bg-warn"],
            ].map(([label, n, dot]) => (
              <div key={String(label)}>
                <dt className="flex items-center gap-1.5 text-muted">
                  <span className={`h-2 w-2 rounded-full ${dot}`} />
                  {label}
                </dt>
                <dd className="num mt-1 text-[18px] font-semibold text-ink">{stats ? String(n) : "—"}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  );
}
