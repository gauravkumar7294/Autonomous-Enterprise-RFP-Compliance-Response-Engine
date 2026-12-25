"use client";
import Link from "next/link";
import { usePoll } from "@/lib/api";
import { SERVICE_LABEL, ago, outboxSummary } from "@/lib/format";
import type { Health, HitlTask, Lead, OutboxEntry } from "@/lib/types";
import { Band, Btn, Card, CtaBand, Empty, Faq, PageHero, SectionHead, Stat, StatusPill, TierPill, cx } from "@/components/ui";

const PHASES = [
  { n: "1", t: "Research", d: "A new signup or CSV row is deduplicated, synced to HubSpot, then enriched: firmographics from Apollo and the last six months of company news from Perplexity." },
  { n: "2", t: "Score & route", d: "The ICP scorer rates industry, size, seniority, tech stack and buying signals (0–100). Hot leads get WhatsApp now, warm leads a 3-step email sequence, the rest go to nurture." },
  { n: "3", t: "Reply & book", d: "Replies are read with the whole thread as memory. Meeting requests are resolved in the prospect's timezone and booked on Cal.com; anything risky pauses for a human." },
];

const AGENTS = [
  { n: "01", t: "Research agent", d: "Merges firmographics and live news into a profile with 2–4 likely pain points.", tag: "Apollo · Perplexity" },
  { n: "02", t: "ICP scorer", d: "Scores against a written rubric and explains every point. Code, not the model, picks the tier.", tag: "Structured JSON" },
  { n: "03", t: "Copywriter", d: "Writes a 2-sentence WhatsApp opener and a 3-step email sequence that cite one real detail.", tag: "Output-guarded" },
  { n: "04", t: "Reply router", d: "Classifies intent, extracts requested times, books on Cal.com or escalates to Slack.", tag: "Cal.com v2 · Slack" },
];

const GUARDS = [
  ["Hard-stop opt-out", "STOP, unsubscribe or \"don't contact me\" pauses every thread before any AI runs."],
  ["Idempotent webhooks", "Retried deliveries return the first result: no double messages, no double bookings."],
  ["Timezone-aware booking", "\"Thursday at 3\" means 3pm where the prospect is, daylight saving included."],
  ["Human-in-the-loop", "Enterprise pricing, legal terms, anger or low confidence go to a rep with a drafted reply."],
  ["Output guard", "AI drafts with prices, discounts or unapproved links are held, never sent."],
  ["Fail closed", "If the model is down, replies wait for a human instead of being guessed."],
];

export default function Overview() {
  const leadsQ = usePoll<{ leads: Lead[] }>("leads");
  const tasksQ = usePoll<{ tasks: HitlTask[] }>("hitl/tasks?status=PENDING");
  const outQ = usePoll<{ entries: OutboxEntry[] }>("dev/outbox");
  const health = usePoll<Health>("healthz", 8000);
  const leads = leadsQ.data?.leads ?? [];
  const tasks = tasksQ.data?.tasks ?? [];
  const out = outQ.data?.entries ?? [];
  const count = (f: (l: Lead) => boolean) => leads.filter(f).length;
  const booked = count((l) => l.status === "MEETING_BOOKED");
  const messages = out.filter((e) => e.provider === "whatsapp" || e.provider === "email").length;
  const tiers = [
    { k: "TIER_1_HOT", label: "Hot · WhatsApp now", n: count((l) => l.tier === "TIER_1_HOT"), c: "bg-hot" },
    { k: "TIER_2_WARM", label: "Warm · email sequence", n: count((l) => l.tier === "TIER_2_WARM"), c: "bg-warm" },
    { k: "TIER_3_NURTURE", label: "Nurture · newsletter", n: count((l) => l.tier === "TIER_3_NURTURE"), c: "bg-mute" },
  ];
  const funnel = [
    ["Leads in", leads.length],
    ["Contacted", count((l) => !["ENRICHING", "SCORED", "NURTURE", "FAILED"].includes(l.status) || l.sequenceStep > 0)],
    ["Replied", count((l) => ["ENGAGED", "MEETING_BOOKED", "NEEDS_HUMAN_REVIEW"].includes(l.status))],
    ["Meeting booked", booked],
  ] as const;
  const max = Math.max(1, ...funnel.map((f) => f[1]));

  return (
    <>
      <PageHero
        eyebrow="Autonomous revenue operations"
        title={<>Every lead researched, contacted and <span className="accent-text">booked by AI agents</span></>}
        sub="From form fill to calendar invite: the engine enriches the lead, scores it against your ideal customer profile, picks WhatsApp or email, reads the reply and books the meeting. Risky replies wait for you."
        aside={
          <Card className="shadow-lift">
            <div className="flex items-center justify-between">
              <h3 className="text-[18px] font-semibold">Live pipeline</h3>
              <Link href="/pipeline" className="text-[14px] font-medium text-body hover:text-ink">Open →</Link>
            </div>
            <div className="mt-4 divide-y divide-line">
              {leads.slice(0, 5).map((l) => (
                <Link key={l.id} href={`/pipeline?lead=${l.id}`} className="flex items-center gap-3 py-3 hover:bg-surface">
                  <span className="grid size-10 flex-none place-items-center rounded-full bg-lav font-display font-bold text-lav-ink">{l.fullName[0]}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{l.fullName}</span>
                    <span className="block truncate text-[13px] text-body">{l.companyName}</span>
                  </span>
                  <span className="text-right"><span className="block font-display text-[22px] font-semibold leading-none">{l.icpScore ?? "–"}</span><TierPill tier={l.tier} /></span>
                </Link>
              ))}
              {!leads.length && <p className="py-8 text-center text-body">No leads yet. Add one to watch the agents work.</p>}
            </div>
          </Card>
        }
      >
        <Btn href="/leads/new">Add a lead</Btn>
        <Btn href="/pipeline" kind="ghost">Open pipeline</Btn>
      </PageHero>

      <Band>
        <SectionHead eyebrow="Right now" title="The results so far" sub="Live from the engine. Refreshes every few seconds." />
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          <Stat value={leads.length} label="Leads processed" note="researched and scored" />
          <Stat value={booked} label="Meetings booked" note="straight onto Cal.com" />
          <Stat value={messages} label="Messages sent" note="WhatsApp and email" />
          <Stat value={tasks.length} label="Waiting for you" note={tasks.length ? "in the review queue" : "nothing to review"} />
        </div>
      </Band>

      <Band tone="surface">
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <h3 className="text-[20px] font-semibold">Where leads are going</h3>
            <p className="mt-1 text-[14px] text-body">Tier decides the channel.</p>
            <div className="mt-6 space-y-4">
              {tiers.map((t) => (
                <Link key={t.k} href={`/pipeline?tier=${t.k}`} className="block">
                  <div className="flex justify-between text-[14px]"><span className="font-medium">{t.label}</span><span className="tabular-nums text-body">{t.n}</span></div>
                  <div className="mt-1.5 h-3 rounded-full bg-surface"><div className={cx("h-3 rounded-full", t.c)} style={{ width: `${leads.length ? (t.n / leads.length) * 100 : 0}%` }} /></div>
                </Link>
              ))}
            </div>
          </Card>
          <Card>
            <h3 className="text-[20px] font-semibold">Funnel</h3>
            <p className="mt-1 text-[14px] text-body">How far each lead got.</p>
            <div className="mt-6 space-y-3">
              {funnel.map(([label, n], i) => (
                <div key={label} className="grid grid-cols-[120px_minmax(0,1fr)_40px] items-center gap-3 text-[14px]">
                  <span className="font-medium">{label}</span>
                  <div className="h-8 rounded-md bg-surface"><div className="h-8 rounded-md" style={{ width: `${(n / max) * 100}%`, background: ["#10302a", "#1b453c", "#2f6b4f", "#f2c46d"][i] }} /></div>
                  <span className="text-right font-semibold tabular-nums">{n}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </Band>

      <Band>
        <SectionHead eyebrow="How it works" title="Three phases, one engine" sub="n8n handles triggers, waits and retries. The engine owns every decision, message and booking, and keeps the full conversation in PostgreSQL." />
        <div className="grid gap-6 md:grid-cols-3">
          {PHASES.map((p) => (
            <Card key={p.n} className="relative overflow-hidden">
              <span className="font-display text-[64px] font-bold leading-none text-lav-ink">{p.n}</span>
              <h3 className="mt-4 text-[22px] font-semibold">{p.t}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-body">{p.d}</p>
            </Card>
          ))}
        </div>
      </Band>

      <Band tone="peach">
        <SectionHead eyebrow="The agents" title="Four specialists, each with one job" />
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {AGENTS.map((a) => (
            <Card key={a.n}>
              <span className="grid size-11 place-items-center rounded-xl bg-teal font-display font-bold text-peach">{a.n}</span>
              <h3 className="mt-5 text-[19px] font-semibold">{a.t}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-body">{a.d}</p>
              <span className="mt-4 inline-flex rounded-full bg-lav px-3 py-1 text-[12px] font-medium text-lav-ink">{a.tag}</span>
            </Card>
          ))}
        </div>
      </Band>

      <Band>
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <SectionHead eyebrow="Needs you" title="Review queue" sub="Replies the engine paused instead of answering." />
            {tasks.length ? (
              <div className="space-y-3">
                {tasks.slice(0, 4).map((t) => {
                  const l = leads.find((x) => x.id === t.leadId);
                  return (
                    <Link key={t.id} href="/review" className="block rounded-[16px] border border-line p-4 hover:border-ink">
                      <div className="flex justify-between gap-3"><b>{l?.fullName ?? "Lead"}</b><span className="text-[13px] text-mute">{ago(t.createdAt)}</span></div>
                      <p className="mt-1 text-[14px] text-[#9a6b00]">{t.reason}</p>
                    </Link>
                  );
                })}
                <Btn href="/review" kind="ghost">Open review queue</Btn>
              </div>
            ) : <Empty>Nothing waiting. Enterprise pricing questions, legal terms and unclear replies land here.</Empty>}
          </div>
          <div>
            <SectionHead eyebrow="Latest" title="Recent activity" sub="What the agents just did across your tools." />
            <div className="divide-y divide-line rounded-[20px] border border-line">
              {[...out].reverse().slice(0, 7).map((e, i) => (
                <div key={i} className="flex gap-3 px-5 py-3.5">
                  <span className="mt-0.5 flex-none rounded-md bg-surface px-2 py-0.5 text-[12px] font-semibold">{SERVICE_LABEL[e.provider] ?? e.provider}</span>
                  <span className="min-w-0 flex-1 truncate text-[14px] text-body">{outboxSummary(e)}</span>
                  <span className="flex-none text-[12px] text-mute">{ago(e.at)}</span>
                </div>
              ))}
              {!out.length && <p className="px-5 py-8 text-center text-body">No activity yet.</p>}
            </div>
            <div className="mt-4"><Btn href="/activity" kind="ghost">See all activity</Btn></div>
          </div>
        </div>
      </Band>

      <Band tone="teal">
        <SectionHead dark eyebrow="Guardrails" title="Built so it can't embarrass you" sub="Every safeguard below is covered by automated tests." />
        <div className="grid gap-px overflow-hidden rounded-[20px] border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-3">
          {GUARDS.map(([t, d]) => (
            <div key={t} className="bg-teal p-6">
              <h3 className="text-[18px] font-semibold text-peach">{t}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-white/75">{d}</p>
            </div>
          ))}
        </div>
      </Band>

      <Band>
        <SectionHead eyebrow="Integrations" title="Connected to the tools you already use" sub="Each service runs against a built-in mock until its API key is set, so you can go live one integration at a time." />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(health.data?.providers ?? {}).map(([k, mode]) => (
            <Card key={k} className="flex items-center justify-between">
              <div><h3 className="text-[17px] font-semibold">{SERVICE_LABEL[k] ?? k}</h3><p className="text-[13px] text-body">{{ enrichment: "Apollo + Perplexity", hubspot: "Contacts, deals, notes", whatsapp: "Twilio Business API", email: "Resend", calcom: "Slots + bookings (API v2)", slack: "Approval cards" }[k]}</p></div>
              <span className={cx("rounded-full px-3 py-1 text-[12px] font-semibold", mode === "live" ? "bg-[#e6f4ea] text-good" : "bg-surface text-mute border border-line")}>{mode === "live" ? "Live" : "Mock"}</span>
            </Card>
          ))}
          <Card className="flex items-center justify-between">
            <div><h3 className="text-[17px] font-semibold">Claude</h3><p className="text-[13px] text-body">Scoring, copy, reply classification</p></div>
            <span className={cx("rounded-full px-3 py-1 text-[12px] font-semibold", health.data && health.data.llm !== "heuristic" ? "bg-[#e6f4ea] text-good" : "bg-surface text-mute border border-line")}>{health.data && health.data.llm !== "heuristic" ? "Live" : "Offline"}</span>
          </Card>
        </div>
      </Band>

      <Band tone="surface">
        <SectionHead center eyebrow="FAQ" title="Questions teams ask" />
        <div className="mx-auto max-w-3xl">
          <Faq items={[
            ["Will it message someone who asked to stop?", "No. Opt-out words are checked with plain pattern matching before any AI runs. A match pauses every conversation with that lead, marks them unsubscribed in HubSpot and stops the email sequence."],
            ["What happens if Twilio sends the same webhook twice?", "The provider's message id is an idempotency key. The second delivery gets the first result back, so the prospect never sees a duplicate message and Cal.com never gets a double booking."],
            ["Can the AI quote prices or offer discounts?", "No. Standard pricing questions get your pricing page. Custom or enterprise pricing, discounts and contract terms always go to a human, and an output guard blocks any AI draft that mentions a price."],
            ["How does it know which timezone \"Thursday at 3\" means?", "Each lead has a timezone. Requested times are resolved there, converted to UTC, and checked against your Cal.com event type's real availability."],
            ["Do I need every API key to try it?", "No. Every integration has a mock. Add keys one at a time; the health indicator shows which services are live."],
          ]} />
        </div>
      </Band>

      <CtaBand title="Put a lead through the engine" sub="Use a sample persona or your own details. You'll see the research, the score, the first message and how replies are handled.">
        <Btn href="/leads/new">Add a lead</Btn>
        <Btn href="/pipeline" kind="ghost" className="border-white/30 bg-transparent text-white hover:border-white">View pipeline</Btn>
      </CtaBand>
    </>
  );
}
