"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, type Analytics, type Integrations, type KnowledgeDoc, type LibraryStats, type ProjectSummary, type TrustAdmin } from "@/lib/api";
import type { ActivityItem } from "@/lib/mockData";
import { IconArrowRight, IconBook, IconCheck, IconClock, IconGlobe, IconLibrary, IconSheet, IconSparkles, IconUsers } from "../icons";
import { Avatar, Card, CardHeader, cx, fmtMoney, Pill, SectionTitle, Skeleton, relativeTime } from "../ui";

const DAY = 864e5;

/** Extra dashboard sections: onboarding, deadlines, pipeline, trend, freshness, full activity. */
export function DashboardMore({ projects }: { projects: ProjectSummary[] | null }) {
  const [docs, setDocs] = useState<KnowledgeDoc[] | null>(null);
  const [trust, setTrust] = useState<TrustAdmin | null>(null);
  const [lib, setLib] = useState<LibraryStats | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [integrations, setIntegrations] = useState<Integrations | null>(null);
  const [activity, setActivity] = useState<ActivityItem[] | null>(null);

  useEffect(() => {
    api<KnowledgeDoc[]>("/knowledge").then(setDocs, () => setDocs([]));
    api<TrustAdmin>("/trust/admin").then(setTrust, () => {});
    api<LibraryStats>("/library/stats").then(setLib, () => {});
    api<Analytics>("/analytics").then(setAnalytics, () => {});
    api<Integrations>("/integrations").then(setIntegrations, () => {});
    api<ActivityItem[]>("/activity?limit=30").then(setActivity, () => setActivity([]));
  }, []);

  // ---- onboarding checklist
  const steps = [
    { done: (docs?.length ?? 0) >= 3, title: "Add your compliance sources", body: "SOC 2, ISO certificate, policies and past RFPs.", href: "/knowledge", icon: <IconBook /> },
    { done: (projects?.length ?? 0) > 0, title: "Upload your first questionnaire", body: "Excel workbooks keep their formatting on export.", href: "/", icon: <IconSheet /> },
    { done: (lib?.total ?? 0) >= 10, title: "Build your answer library", body: "Approved answers are saved automatically for reuse.", href: "/library", icon: <IconLibrary /> },
    { done: !!trust?.profile.published, title: "Publish your Trust Center", body: "Let buyers self-serve documents before they send a questionnaire.", href: "/trust", icon: <IconGlobe /> },
    { done: !!integrations?.slack.enabled, title: "Connect Slack", body: "Route low-confidence answers to experts where they work.", href: "/settings?tab=integrations", icon: <IconUsers /> },
    { done: !!integrations?.llm.enabled, title: "Configure your AI provider", body: "OpenAI or Anthropic, set in the server environment.", href: "/settings?tab=ai", icon: <IconSparkles /> },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  // ---- deadlines
  const upcoming = useMemo(
    () =>
      (projects ?? [])
        .filter((p) => p.due_at && p.status !== "COMPLETED" && p.status !== "FAILED")
        .sort((a, b) => a.due_at!.localeCompare(b.due_at!))
        .slice(0, 6),
    [projects],
  );

  // ---- pipeline by stage
  const stages = useMemo(() => {
    const list = projects ?? [];
    const pick = (fn: (p: ProjectSummary) => boolean) => {
      const ps = list.filter(fn);
      return { n: ps.length, value: ps.reduce((a, p) => a + (p.deal_value ?? 0), 0), names: ps.map((p) => p.client_name) };
    };
    return [
      { label: "Drafting", tone: "bg-sky", ...pick((p) => ["PARSING", "DRAFTING"].includes(p.status)) },
      { label: "In review", tone: "bg-peach", ...pick((p) => p.status === "IN_REVIEW") },
      { label: "Submitted", tone: "bg-lilac", ...pick((p) => p.status === "COMPLETED" && !p.outcome) },
      { label: "Won", tone: "bg-mint", ...pick((p) => p.outcome === "WON") },
    ];
  }, [projects]);

  // ---- expiring sources
  const expiring = useMemo(
    () =>
      (docs ?? [])
        .filter((d) => d.expires_at)
        .map((d) => ({ ...d, days: Math.round((new Date(d.expires_at!).getTime() - Date.now()) / DAY) }))
        .sort((a, b) => a.days - b.days)
        .slice(0, 5),
    [docs],
  );

  const trend = analytics?.monthly ?? [];
  const tMax = Math.max(1, ...trend.map((m) => m.questions));

  return (
    <>
      {/* Getting started */}
      <section className="space-y-4">
        <SectionTitle
          title="Getting started"
          description="Everything a production workspace needs. Finish these to get the highest automation rate."
          action={<Pill tone={doneCount === steps.length ? "good" : "brand"}>{doneCount} of {steps.length} done</Pill>}
        />
        <div className="h-1.5 overflow-hidden rounded-full bg-paper-2">
          <div className="h-full rounded-full bg-ink transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {steps.map((s, i) => (
            <Link key={s.title} href={s.href} className={cx("group flex items-start gap-4 rounded-[20px] border p-5 transition", s.done ? "border-hairline bg-white/60" : "border-hairline bg-white hover:-translate-y-0.5 hover:shadow-card")}>
              <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-full", s.done ? "bg-mint text-emerald-700" : "bg-paper-2 text-ink-2")}>
                {s.done ? <IconCheck /> : s.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold tabular-nums text-slate-400">{String(i + 1).padStart(2, "0")}</span>
                  <span className={cx("font-semibold", s.done ? "text-slate-500 line-through decoration-slate-300" : "text-ink")}>{s.title}</span>
                </span>
                <span className="mt-1 block text-sm text-slate-500">{s.body}</span>
              </span>
              {!s.done && <IconArrowRight className="mt-2 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-ink" />}
            </Link>
          ))}
        </div>
      </section>

      {/* Deadlines + pipeline */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1.2fr]">
        <Card className="overflow-hidden">
          <CardHeader title="Upcoming deadlines" subtitle="Open questionnaires by due date" />
          {!projects ? (
            <div className="p-6"><Skeleton className="h-40" /></div>
          ) : upcoming.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-slate-500">No open questionnaires with a due date.</p>
          ) : (
            <ol className="relative px-6 py-5">
              <span className="absolute bottom-8 left-[39px] top-8 w-px bg-hairline" />
              {upcoming.map((p) => {
                const days = Math.round((new Date(p.due_at!).getTime() - Date.now()) / DAY);
                const urgent = days <= 3;
                const pct = p.total ? Math.round(((p.breakdown?.auto ?? 0) + (p.breakdown?.human ?? 0)) / p.total * 100) : 0;
                return (
                  <li key={p.id} className="relative flex items-center gap-4 py-3">
                    <span className={cx("relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full text-[11px] font-semibold ring-4 ring-white", urgent ? "bg-rose-100 text-rose-700" : "bg-paper-2 text-ink-2")}>
                      {days < 0 ? "!" : days}
                    </span>
                    <Link href={`/rfps/${p.id}`} className="min-w-0 flex-1 rounded-xl px-2 py-1 hover:bg-paper">
                      <p className="truncate text-sm font-semibold text-ink">{p.client_name}</p>
                      <p className="text-xs text-slate-500">
                        {days < 0 ? `Overdue by ${-days} day${days === -1 ? "" : "s"}` : days === 0 ? "Due today" : `Due in ${days} day${days === 1 ? "" : "s"}`} · {pct}% ready · {fmtMoney(p.deal_value)}
                      </p>
                    </Link>
                    {urgent && <Pill tone="crit">Urgent</Pill>}
                  </li>
                );
              })}
            </ol>
          )}
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="Deal pipeline" subtitle="Questionnaires by stage, with the deal value they support" />
          <div className="grid grid-cols-2 gap-3 p-6 lg:grid-cols-4">
            {stages.map((s) => (
              <div key={s.label} className={cx("flex min-h-44 flex-col rounded-[18px] border border-white/80 p-4", s.tone)}>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-2/70">{s.label}</p>
                <p className="font-display mt-2 text-[28px] font-semibold leading-none">{s.n}</p>
                <p className="mt-1 text-xs font-medium text-ink-2/70">{fmtMoney(s.value)}</p>
                <ul className="mt-auto space-y-1 pt-3">
                  {s.names.slice(0, 3).map((n) => (
                    <li key={n} className="truncate rounded-lg bg-white/70 px-2 py-1 text-[11px] font-medium text-ink-2">{n}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      </section>

      {/* Trend + freshness */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader title="Automation trend" subtitle="Share of answers approved with no human edit, by month" action={<Link href="/analytics" className="text-xs font-medium text-brand-700 hover:underline">Analytics</Link>} />
          <div className="px-6 pb-5 pt-6">
            {trend.length === 0 ? (
              <Skeleton className="h-40" />
            ) : (
              <div className="flex h-44 items-end gap-3">
                {trend.map((m) => {
                  const rate = m.questions ? m.auto / m.questions : 0;
                  return (
                    <div key={m.month} className="group flex flex-1 flex-col items-center gap-2" title={`${m.auto} of ${m.questions} automated`}>
                      <span className="text-xs font-semibold tabular-nums text-ink opacity-0 transition group-hover:opacity-100">{Math.round(rate * 100)}%</span>
                      <div className="flex w-full max-w-14 flex-col justify-end overflow-hidden rounded-t-lg bg-paper-2" style={{ height: `${(m.questions / tMax) * 120 + 12}px` }}>
                        <div className="w-full rounded-t-lg bg-brand-600" style={{ height: `${rate * 100}%` }} />
                      </div>
                      <span className="text-[11px] text-slate-500">{new Date(`${m.month}-01T00:00:00`).toLocaleDateString(undefined, { month: "short" })}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="mt-4 text-xs text-slate-500">Bar height is questions answered; the filled part is the automated share. Hover a month for its rate.</p>
          </div>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="Source freshness" subtitle="Knowledge documents closest to expiry" action={<Link href="/knowledge" className="text-xs font-medium text-brand-700 hover:underline">Knowledge base</Link>} />
          <ul className="divide-y divide-hairline">
            {docs === null && <li className="p-6"><Skeleton className="h-32" /></li>}
            {expiring.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-6 py-3">
                <span className={cx("grid h-9 w-9 place-items-center rounded-full", d.days < 0 ? "bg-rose-100 text-rose-700" : d.days < 60 ? "bg-peach text-orange-700" : "bg-mint text-emerald-700")}>
                  <IconClock />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{d.title}</p>
                  <p className="text-xs text-slate-500">{d.days < 0 ? `Expired ${-d.days} days ago · excluded from answers` : `Expires in ${d.days} days`}</p>
                </div>
                <span className="text-[11px] font-medium text-slate-400">{d.doc_type}</span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      {/* Activity timeline */}
      <section className="space-y-4">
        <SectionTitle title="Workspace timeline" description="Everything agents and people did, newest first. Every action is also in the audit log." />
        <Card className="overflow-hidden">
          {activity === null ? (
            <div className="p-6"><Skeleton className="h-48" /></div>
          ) : (
            <ol className="grid grid-cols-1 divide-y divide-hairline md:grid-cols-2 md:divide-y-0">
              {activity.map((a, i) => {
                const agent = /agent|parser|export|knowledge|automation/i.test(a.actor);
                return (
                  <li key={a.id} className={cx("flex gap-3 px-6 py-3.5", "md:border-b md:border-hairline", i % 2 === 0 && "md:border-r")}>
                    {agent ? (
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ink text-white"><IconSparkles width={13} height={13} /></span>
                    ) : (
                      <Avatar name={a.actor} size={28} />
                    )}
                    <div className="min-w-0 text-sm leading-relaxed">
                      <p className="text-slate-600">
                        <b className="font-semibold text-ink">{a.actor}</b> {a.action}{" "}
                        {a.project_id ? <Link href={`/rfps/${a.project_id}`} className="font-semibold text-ink hover:underline">{a.target}</Link> : <b className="font-semibold text-ink">{a.target}</b>}
                      </p>
                      <p className="text-xs text-slate-400">{relativeTime(a.at)}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      </section>
    </>
  );
}
