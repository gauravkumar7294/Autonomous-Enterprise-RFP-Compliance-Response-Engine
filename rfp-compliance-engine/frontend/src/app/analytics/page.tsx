"use client";
import { useEffect, useMemo, useState } from "react";
import { AutomationHeatmap } from "@/components/sections/Extra";
import { AnalyticsMore } from "@/components/sections/AnalyticsMore";
import { inputCls } from "@/components/Dropzone";
import { IconTrophy } from "@/components/icons";
import { Avatar, Card, CardHeader, cx, fmtMoney, Hero, HeroStat, SectionTitle, Skeleton, StatCard } from "@/components/ui";
import { api, type Analytics } from "@/lib/api";

// Validated pair (dataviz validator, light surface): AI-answered / human-answered.
const C_AUTO = "#4f46e5";
const C_HUMAN = "#14b8a6";
const MANUAL_MIN = 12;

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: "short" });

export default function AnalyticsPage() {
  const [a, setA] = useState<Analytics | null>(null);
  useEffect(() => {
    api<Analytics>("/analytics").then(setA, () => {});
  }, []);

  return (
    <div className="space-y-12 animate-fade-in">
      <Hero
        eyebrow="Analytics"
        title={<>The work your team <span className="text-glow">didn&apos;t have to do</span></>}
        description="Volume, automation, outcomes and time saved across every questionnaire. Hours saved assume 12 minutes of research and writing per answer done by hand."
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <HeroStat label="Hours saved" value={a ? a.hours_saved.toLocaleString() : "—"} hint="Last 6 months" />
          <HeroStat label="Automation rate" value={a ? `${Math.round(a.automation_rate * 100)}%` : "—"} hint="Answered with no human edit" />
          <HeroStat label="Win rate" value={a?.win_rate == null ? "—" : `${Math.round(a.win_rate * 100)}%`} hint={a ? `${a.totals.won} won · ${a.totals.lost} lost` : undefined} />
          <HeroStat label="Revenue won" value={a ? fmtMoney(a.totals.won_value) : "—"} hint="Deals with a submitted response" />
        </div>
      </Hero>

      <section className="space-y-4">
        <SectionTitle title="Questions answered per month" description="Split by who produced the final answer." />
        {a ? <VolumeChart data={a.monthly} /> : <Skeleton className="h-80 rounded-[20px]" />}
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="Automation by topic" subtitle="Share of answers approved with no human edit, and average confidence" />
          <ul className="space-y-4 px-6 py-5">
            {!a && <Skeleton className="h-48" />}
            {a?.categories.map((c) => {
              const rate = c.total ? c.auto / c.total : 0;
              return (
                <li key={c.category} className="grid grid-cols-[140px_1fr_90px] items-center gap-4 text-sm">
                  <span className="truncate font-medium text-ink">{c.category}</span>
                  <div className="h-2.5 rounded-full bg-paper-2" title={`${c.auto} of ${c.total} automated`}>
                    <div className="h-full rounded-full" style={{ width: `${Math.max(2, rate * 100)}%`, background: C_AUTO }} />
                  </div>
                  <span className="text-right tabular-nums text-slate-600">
                    <b className="font-semibold text-ink">{Math.round(rate * 100)}%</b> · {c.avg_confidence == null ? "—" : `${Math.round(c.avg_confidence * 100)}`}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-hairline px-6 py-3 text-xs text-slate-500">Low automation on a topic usually means a missing source document. Add one to the knowledge base to lift it.</p>
        </Card>

        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <StatCard label="Won" value={a?.totals.won ?? "—"} tone="good" icon={<IconTrophy />} />
            <StatCard label="Lost" value={a?.totals.lost ?? "—"} tone="warn" />
          </div>
          <Card>
            <CardHeader title="Top reviewers" subtitle="Answers approved or edited" />
            <ul className="divide-y divide-hairline">
              {a?.reviewers.length === 0 && <li className="px-6 py-4 text-sm text-slate-500">No reviews yet.</li>}
              {a?.reviewers.map((r, i) => (
                <li key={r.reviewer} className="flex items-center gap-3 px-6 py-3">
                  <span className="w-5 text-xs font-semibold tabular-nums text-slate-400">{i + 1}</span>
                  <Avatar name={r.reviewer} size={28} />
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">{r.reviewer}</span>
                  <span className="text-sm font-semibold tabular-nums">{r.reviewed}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </section>

      <AutomationHeatmap />

      <AnalyticsMore a={a} />

      <Roi automationRate={a?.automation_rate ?? 0.7} />
    </div>
  );
}

function VolumeChart({ data }: { data: Analytics["monthly"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const W = 920, H = 280, padL = 44, padB = 32, padT = 16;
  const max = Math.max(10, ...data.map((d) => d.questions));
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step;
  const ticks = [0, top / 4, top / 2, (top * 3) / 4, top];
  const slot = (W - padL) / data.length;
  const bw = Math.min(56, slot * 0.5);
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / top);

  return (
    <Card className="p-6">
      <div className="mb-4 flex flex-wrap items-center gap-5 text-sm">
        <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C_AUTO }} /> Answered by AI, no edits</span>
        <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C_HUMAN }} /> Reviewed or written by a person</span>
        <button onClick={() => setTable((t) => !t)} className="ml-auto rounded-full border border-hairline px-3 py-1 text-xs font-medium text-ink-2 hover:bg-paper">
          {table ? "Show chart" : "Show table"}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wider text-slate-500">
            <tr><th className="py-2">Month</th><th className="py-2 text-right">AI, no edits</th><th className="py-2 text-right">Person</th><th className="py-2 text-right">Total</th><th className="py-2 text-right">Automation</th></tr>
          </thead>
          <tbody className="divide-y divide-hairline tabular-nums">
            {data.map((d) => (
              <tr key={d.month}><td className="py-2">{monthLabel(d.month)}</td><td className="py-2 text-right">{d.auto}</td><td className="py-2 text-right">{d.questions - d.auto}</td><td className="py-2 text-right font-medium">{d.questions}</td><td className="py-2 text-right">{d.questions ? Math.round((d.auto / d.questions) * 100) : 0}%</td></tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Questions answered per month, AI versus person">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="#e8e1d6" strokeDasharray={t === 0 ? undefined : "3 4"} />
                <text x={padL - 10} y={y(t) + 4} textAnchor="end" className="fill-slate-400 text-[11px]">{Math.round(t)}</text>
              </g>
            ))}
            {data.map((d, i) => {
              const cx0 = padL + slot * i + slot / 2;
              const human = d.questions - d.auto;
              const yAutoTop = y(d.auto);
              const yHumanTop = y(d.auto + human);
              return (
                <g key={d.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  <rect x={cx0 - slot / 2} y={padT} width={slot} height={H - padT - padB} fill={hover === i ? "rgb(20 22 31 / 0.03)" : "transparent"} />
                  {/* auto: anchored to baseline */}
                  <rect x={cx0 - bw / 2} y={yAutoTop} width={bw} height={Math.max(0, y(0) - yAutoTop)} fill={C_AUTO} rx={0} />
                  {/* human: stacked with a 2px surface gap, rounded data end */}
                  {human > 0 && <path d={roundedTop(cx0 - bw / 2, yHumanTop, bw, Math.max(0, yAutoTop - yHumanTop - 2), 4)} fill={C_HUMAN} />}
                  <text x={cx0} y={H - 10} textAnchor="middle" className="fill-slate-500 text-[12px]">{monthLabel(d.month)}</text>
                </g>
              );
            })}
          </svg>
          {hover != null && data[hover] && (
            <div
              className="pointer-events-none absolute top-2 z-10 w-48 -translate-x-1/2 rounded-xl border border-hairline bg-white p-3 text-xs shadow-pop"
              style={{ left: `${((padL + ((W - padL) / data.length) * hover + (W - padL) / data.length / 2) / W) * 100}%` }}
            >
              <p className="font-semibold text-ink">{new Date(`${data[hover]!.month}-01T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</p>
              <p className="mt-1.5 flex justify-between"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: C_AUTO }} />AI, no edits</span><b className="tabular-nums">{data[hover]!.auto}</b></p>
              <p className="flex justify-between"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: C_HUMAN }} />Person</span><b className="tabular-nums">{data[hover]!.questions - data[hover]!.auto}</b></p>
              <p className="mt-1 flex justify-between border-t border-hairline pt-1 text-slate-500"><span>Automation</span><b className="tabular-nums text-ink">{Math.round((data[hover]!.auto / Math.max(1, data[hover]!.questions)) * 100)}%</b></p>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

function Roi({ automationRate }: { automationRate: number }) {
  const [perMonth, setPerMonth] = useState(12);
  const [questions, setQuestions] = useState(180);
  const [rate, setRate] = useState(85);
  const r = useMemo(() => {
    const manualHours = (perMonth * questions * MANUAL_MIN) / 60;
    const remaining = manualHours * (1 - automationRate) * 0.6;
    const saved = manualHours - remaining;
    return { manualHours, saved, yearly: saved * 12 * rate };
  }, [perMonth, questions, rate, automationRate]);

  const field = (label: string, value: number, set: (n: number) => void, suffix: string) => (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-ink-2">{label}</span>
      <div className="relative">
        <input type="number" min={0} value={value} onChange={(e) => set(Math.max(0, Number(e.target.value)))} className={cx(inputCls, "h-11 rounded-xl pr-24 tabular-nums")} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">{suffix}</span>
      </div>
    </label>
  );

  return (
    <section className="bg-wash grid gap-10 overflow-hidden rounded-[28px] border border-hairline p-8 sm:p-12 lg:grid-cols-[1fr_1.1fr]">
      <div>
        <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-2"><span className="h-2 w-2 bg-brand-600" /> ROI calculator</p>
        <h2 className="font-display mt-4 text-[34px] font-semibold leading-tight">How much is this worth to your team?</h2>
        <p className="mt-3 text-ink-2/75">Uses your current automation rate of <b className="text-ink">{Math.round(automationRate * 100)}%</b>. Answers that still need a person take about 40% less time, because they start from a cited draft.</p>
        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          {field("Questionnaires / month", perMonth, setPerMonth, "per month")}
          {field("Questions each", questions, setQuestions, "questions")}
          {field("Loaded cost", rate, setRate, "$ / hour")}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 self-center">
        <div className="rounded-[22px] border border-white/80 bg-white/80 p-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-2/60">Manual effort</p>
          <p className="font-display mt-2 text-[34px] font-semibold tabular-nums">{Math.round(r.manualHours).toLocaleString()}h</p>
          <p className="text-xs text-ink-2/60">per month today</p>
        </div>
        <div className="rounded-[22px] border border-white/80 bg-mint p-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-900/70">Hours saved</p>
          <p className="font-display mt-2 text-[34px] font-semibold tabular-nums">{Math.round(r.saved).toLocaleString()}h</p>
          <p className="text-xs text-emerald-900/60">per month</p>
        </div>
        <div className="col-span-2 rounded-[22px] bg-ink p-7 text-white">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/60">Estimated yearly savings</p>
          <p className="font-display mt-2 text-[48px] font-semibold leading-none tabular-nums">{fmtMoney(Math.round(r.yearly))}</p>
          <p className="mt-2 text-sm text-white/60">≈ {(r.saved / 140).toFixed(1)} full-time people freed up for higher-value work</p>
        </div>
      </div>
    </section>
  );
}
