"use client";
import { useMemo, useState } from "react";
import { usePoll } from "@/lib/api";
import { SERVICE_LABEL, ago, outboxSummary, when } from "@/lib/format";
import type { Health, OutboxEntry } from "@/lib/types";
import { Band, Card, CtaBand, Btn, Empty, PageHero, SectionHead, cx } from "@/components/ui";

const ORDER = ["whatsapp", "email", "calcom", "hubspot", "slack", "apollo", "perplexity"];
const WHAT: Record<string, string> = {
  whatsapp: "Openers (approved template) and replies inside the 24-hour window, via Twilio.",
  email: "The 3-step sequence and email replies, via Resend, threaded with In-Reply-To.",
  calcom: "Availability checks in the prospect's timezone and bookings (API v2).",
  hubspot: "Contact upserts, ICP score and tier, deal creation and stage moves, timeline notes.",
  slack: "Approval cards with Approve / Reject buttons, booking and cancellation alerts.",
  apollo: "Company size, industry, funding stage and tech stack for each lead.",
  perplexity: "The last six months of company news, with citations.",
};

export default function Activity() {
  const outQ = usePoll<{ entries: OutboxEntry[] }>("dev/outbox", 4000);
  const health = usePoll<Health>("healthz", 10000);
  const [svc, setSvc] = useState("");
  const [q, setQ] = useState("");
  const entries = outQ.data?.entries ?? [];
  const counts = useMemo(() => Object.fromEntries(ORDER.map((s) => [s, entries.filter((e) => e.provider === s).length])), [entries]);
  const rows = [...entries].reverse().filter((e) => (!svc || e.provider === svc) && (!q || outboxSummary(e).toLowerCase().includes(q.toLowerCase())));
  const max = Math.max(1, ...Object.values(counts));
  const mode = (s: string) => health.data?.providers[s === "apollo" || s === "perplexity" ? "enrichment" : s];

  return (
    <>
      <PageHero eyebrow="Activity" title="Everything the agents did across your tools" sub="Each WhatsApp message, email, Cal.com check, CRM update and Slack card, newest first. This log shows the built-in mock services; once a key is set, that service's calls go to the real API and are tracked there instead.">
        <Btn href="#log">Jump to the log</Btn>
      </PageHero>

      <Band>
        <SectionHead eyebrow="By service" title="Calls per integration" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ORDER.map((s) => (
            <button key={s} onClick={() => setSvc(svc === s ? "" : s)} className={cx("rounded-[20px] border bg-white p-5 text-left shadow-card transition-colors", svc === s ? "border-teal ring-2 ring-teal/20" : "border-line hover:border-ink")}>
              <div className="flex items-center justify-between"><span className="font-semibold">{SERVICE_LABEL[s]}</span><span className={cx("rounded-full px-2 py-0.5 text-[11px] font-semibold", mode(s) === "live" ? "bg-[#e6f4ea] text-good" : "bg-surface text-mute")}>{mode(s) === "live" ? "Live" : "Mock"}</span></div>
              <div className="mt-3 font-display text-[40px] font-semibold leading-none">{counts[s]}</div>
              <div className="mt-3 h-1.5 rounded-full bg-surface"><div className="h-1.5 rounded-full bg-peach" style={{ width: `${(counts[s]! / max) * 100}%` }} /></div>
            </button>
          ))}
        </div>
      </Band>

      <Band tone="surface" id="log">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <SectionHead eyebrow="Log" title={svc ? `${SERVICE_LABEL[svc]} calls` : "All calls"} />
          <div className="mb-10 flex flex-wrap gap-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search activity" className="rounded-md border border-line bg-white px-3 py-2.5 text-[16px]" />
            {svc && <Btn kind="ghost" onClick={() => setSvc("")}>Show all</Btn>}
          </div>
        </div>
        {outQ.error ? <Empty>Activity isn't available ({outQ.error}). The log is only exposed when the engine isn't in production mode.</Empty> : rows.length ? (
          <div className="overflow-x-auto rounded-[20px] border border-line bg-white">
            <table className="w-full text-left text-[14px]">
              <thead><tr className="border-b border-line text-mute"><th className="px-5 py-3 font-medium">When</th><th className="px-5 py-3 font-medium">Service</th><th className="px-5 py-3 font-medium">Action</th><th className="px-5 py-3 font-medium">Details</th></tr></thead>
              <tbody>
                {rows.slice(0, 400).map((e, i) => (
                  <tr key={i} className="border-b border-line align-top last:border-0">
                    <td className="whitespace-nowrap px-5 py-3" title={when(e.at)}>{ago(e.at)}</td>
                    <td className="px-5 py-3"><span className="rounded-md bg-surface px-2 py-0.5 font-semibold">{SERVICE_LABEL[e.provider] ?? e.provider}</span></td>
                    <td className="whitespace-nowrap px-5 py-3 text-body">{e.action}</td>
                    <td className="px-5 py-3 text-body"><span className="line-clamp-3 break-words">{outboxSummary(e)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No calls yet. Add a lead and they'll show up here.</Empty>}
      </Band>

      <Band>
        <SectionHead eyebrow="Integrations" title="What each service is used for" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ORDER.map((s) => <Card key={s}><h3 className="text-[18px] font-semibold">{SERVICE_LABEL[s]}</h3><p className="mt-2 text-[14px] leading-relaxed text-body">{WHAT[s]}</p></Card>)}
        </div>
      </Band>

      <CtaBand title="Going live with a service?" sub="Add its key to .env and restart the engine. The health badge in the header turns that service from Mock to Live.">
        <Btn href="/">Back to overview</Btn>
      </CtaBand>
    </>
  );
}
