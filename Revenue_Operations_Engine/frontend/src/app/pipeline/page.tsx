"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { post, usePoll } from "@/lib/api";
import { STATUS_LABEL, first, when } from "@/lib/format";
import type { Lead, LeadDetail, LeadStatus, Tier } from "@/lib/types";
import { Band, Btn, Card, CtaBand, Empty, Faq, PageHero, SectionHead, StatusPill, TierPill, cx } from "@/components/ui";
import { Toast, useToast } from "@/components/Toast";

const CHIPS: Array<[string, string]> = [
  ["Can we chat Thursday afternoon?", "Books: offers 3 real slots in their timezone"],
  ["Thursday at 3pm?", "Books directly if that exact time is free"],
  ["2", "Picks option 2 from the slots just offered"],
  ["What does it cost?", "Sends the pricing page and a call link"],
  ["Does it integrate with Pipedrive?", "Answers and invites a call"],
  ["Not right now, maybe next quarter", "Polite reply, lead moves to nurture"],
  ["We need custom enterprise pricing and your MSA", "Paused for human review"],
  ["STOP", "Unsubscribes instantly, nothing sent"],
];

const STAGES: Array<[LeadStatus, string]> = [
  ["CONTACTED", "Hot lead got the WhatsApp opener; waiting for a reply."],
  ["IN_SEQUENCE", "Warm lead is in the 3-step email sequence; n8n sends each step in their business hours."],
  ["ENGAGED", "The prospect replied and the agent answered."],
  ["MEETING_BOOKED", "A Cal.com booking exists; automation stops and the HubSpot deal moves to the meeting stage."],
  ["NEEDS_HUMAN_REVIEW", "Automation paused; a drafted reply waits in the review queue."],
  ["NURTURE", "Low fit, objected, or finished the sequence; tagged for the newsletter."],
  ["UNSUBSCRIBED", "Opted out. Nothing will be sent again."],
];

function Pipeline() {
  const params = useSearchParams();
  const router = useRouter();
  const [tier, setTier] = useState<Tier | "">((params.get("tier") as Tier) ?? "");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(params.get("lead"));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const { toast, show } = useToast();
  const leadsQ = usePoll<{ leads: Lead[] }>("leads");
  const detailQ = usePoll<LeadDetail>(selected ? `leads/${selected}` : null, 3000);
  const leads = leadsQ.data?.leads ?? [];
  const visible = useMemo(() => leads.filter((l) => (!tier || l.tier === tier) && (!q || `${l.fullName} ${l.companyName} ${l.email}`.toLowerCase().includes(q.toLowerCase()))), [leads, tier, q]);
  const d = detailQ.data && detailQ.data.lead.id === selected ? detailQ.data : null;
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => { if (!selected && leads[0]) setSelected(leads[0].id); }, [leads, selected]);
  const msgs = useMemo(() => (d ? d.conversations.flatMap((c) => c.messages.map((m) => ({ ...m, channel: c.channel }))).sort((a, b) => a.sentAt.localeCompare(b.sentAt)) : []), [d]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [msgs.length]);

  const pick = (id: string) => { setSelected(id); router.replace(`/pipeline?lead=${id}`, { scroll: false }); };

  async function reply(body: string) {
    if (!d || !body.trim()) return;
    const l = d.lead;
    const ch = l.phone && (d.conversations.some((c) => c.channel === "WHATSAPP") || !d.conversations.length) ? "WHATSAPP" : "EMAIL";
    setBusy(true);
    try {
      const r = await post("webhooks/inbound-reply", { channel: ch, providerMessageId: `ui-${Date.now()}`, from: ch === "WHATSAPP" ? `whatsapp:${l.phone}` : l.email, body });
      show(({ BOOKED: "Meeting booked on Cal.com", REPLIED: `Agent replied · ${r.intent}`, HITL: "Paused and sent to the review queue", UNSUBSCRIBED: "Unsubscribed · automation stopped", HUMAN_OWNED: "A human owns this thread · no auto-reply" } as Record<string, string>)[r.status] ?? r.status, r.reasons?.join("; "));
      setText("");
      await Promise.all([detailQ.reload(), leadsQ.reload()]);
    } catch (e) { show("Couldn't send", (e as Error).message, true); } finally { setBusy(false); }
  }
  async function advance() {
    if (!d) return;
    setBusy(true);
    try {
      const r = await post(`sequences/${d.lead.id}/advance`);
      if (r.action === "SENT") show(`Email ${r.step} of 3 sent`, r.done ? "Sequence complete" : `n8n waits ${r.nextDelayHours}h before the next one`);
      else if (r.action === "WAIT_UNTIL") show("Outside their business hours", `n8n waits until ${new Date(r.until).toLocaleString()}`);
      else show("Sequence stopped", r.reason);
      await Promise.all([detailQ.reload(), leadsQ.reload()]);
    } catch (e) { show("Couldn't advance", (e as Error).message, true); } finally { setBusy(false); }
  }

  const paused = d?.conversations.find((c) => c.aiPaused);
  const e = d?.enrichment;
  const timeline = d ? [
    { at: d.lead.createdAt, t: "Lead received", s: `Source: ${d.lead.source.replaceAll("_", " ")}` },
    ...(e ? [{ at: d.lead.createdAt, t: "Researched", s: `${e.sources.filter((x) => !x.startsWith("http")).join(" + ") || "no sources"} · ${e.painPoints.length} pain points` }] : []),
    ...(d.lead.icpScore != null ? [{ at: d.lead.createdAt, t: `Scored ${d.lead.icpScore}/100`, s: `Tier: ${d.lead.tier?.replaceAll("_", " ").toLowerCase()}` }] : []),
    ...msgs.map((m) => ({ at: m.sentAt, t: m.sender === "PROSPECT" ? `${first(d.lead.fullName)} replied` : m.sender === "HUMAN" ? "Rep sent an approved reply" : m.metadata.kind === "sequence" ? `Sequence email ${m.metadata.step} sent` : m.metadata.kind === "first_touch" ? "WhatsApp opener sent" : "Agent replied", s: m.metadata.intent ? `${m.metadata.intent}${m.metadata.confidence != null ? ` · confidence ${Number(m.metadata.confidence).toFixed(2)}` : ""}` : m.channel === "WHATSAPP" ? "WhatsApp" : "Email" })),
    ...d.bookings.map((b) => ({ at: b.startTime, t: `Meeting ${b.status.toLowerCase()}`, s: when(b.startTime) })),
  ] : [];

  return (
    <>
      <PageHero eyebrow="Pipeline" title="Every conversation, with the research behind it" sub="Pick a lead to see what the agents found, what they sent, and how the prospect answered. Use the reply buttons to play the prospect and watch the engine respond.">
        <Btn href="/leads/new">Add a lead</Btn>
        <Btn href="/review" kind="ghost">Review queue</Btn>
      </PageHero>

      <Band className="pt-0 md:pt-0 -mt-6">
        <div className="overflow-hidden rounded-[24px] border border-line bg-white shadow-lift">
          <div className="grid lg:grid-cols-[300px_minmax(0,1fr)_300px]" style={{ minHeight: 640 }}>
            {/* lead list */}
            <aside className="border-b border-line lg:border-r lg:border-b-0">
              <div className="space-y-2 border-b border-line p-4">
                <input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Search leads" aria-label="Search leads" className="w-full rounded-md border border-line px-3 py-2.5 text-[16px]" />
                <div className="flex flex-wrap gap-1.5">
                  {([["", "All"], ["TIER_1_HOT", "Hot"], ["TIER_2_WARM", "Warm"], ["TIER_3_NURTURE", "Nurture"]] as const).map(([k, l]) => (
                    <button key={k} onClick={() => setTier(k)} className={cx("rounded-full border px-3 py-1 text-[13px] font-medium", tier === k ? "border-teal bg-teal text-white" : "border-line text-body")}>{l}</button>
                  ))}
                </div>
              </div>
              <div className="max-h-[260px] overflow-y-auto lg:max-h-[580px]">
                {visible.map((l) => (
                  <button key={l.id} onClick={() => pick(l.id)} className={cx("block w-full border-b border-line px-4 py-3.5 text-left", l.id === selected ? "bg-peach-soft" : "hover:bg-surface")}>
                    <div className="flex items-baseline justify-between gap-2"><span className="truncate font-semibold">{l.fullName}</span><span className="font-display text-[20px] font-semibold">{l.icpScore ?? "–"}</span></div>
                    <div className="truncate text-[13px] text-body">{l.title ? `${l.title} · ` : ""}{l.companyName}</div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5"><TierPill tier={l.tier} /><StatusPill status={l.status} /></div>
                  </button>
                ))}
                {!visible.length && <p className="p-6 text-center text-[14px] text-body">{leads.length ? "No leads match." : "No leads yet."}</p>}
              </div>
            </aside>

            {/* thread */}
            <section className="flex min-h-[520px] flex-col border-b border-line lg:border-b-0">
              {d ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
                    <div>
                      <h2 className="text-[22px] font-semibold">{d.lead.fullName}</h2>
                      <p className="text-[13px] text-body">{d.lead.email}{d.lead.phone ? ` · ${d.lead.phone}` : ""} · {d.lead.timezone.replaceAll("_", " ")}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2"><TierPill tier={d.lead.tier} /><StatusPill status={d.lead.status} />
                      {d.lead.status === "IN_SEQUENCE" && <Btn kind="dark" onClick={advance} disabled={busy}>Send email {d.lead.sequenceStep + 1} of 3</Btn>}
                    </div>
                  </div>
                  <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto bg-surface px-6 py-5" style={{ maxHeight: 520 }}>
                    {paused && <p className="rounded-md bg-[#fff4d6] px-3 py-2 text-center text-[13px] text-[#9a6b00]">Automation paused · {paused.pausedReason}</p>}
                    {msgs.map((m) => {
                      const md = m.metadata;
                      const mine = m.sender === "PROSPECT";
                      return (
                        <div key={m.id} className={cx("max-w-[82%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed", mine ? "ml-auto rounded-br-sm bg-teal text-white" : m.sender === "HUMAN" ? "rounded-bl-sm border border-peach bg-peach-soft" : "rounded-bl-sm border border-line bg-white")}>
                          <div className={cx("mb-1 text-[12px]", mine ? "text-white/60" : "text-mute")}>
                            {mine ? first(d.lead.fullName) : m.sender === "HUMAN" ? "Sales rep" : "Agent"} · {m.channel === "WHATSAPP" ? "WhatsApp" : "Email"} · {when(m.sentAt)}
                            {md.intent && <> · {md.intent}</>}{md.subject && <> · “{md.subject}”</>}{md.draftOnly && <> · held by output guard</>}
                          </div>
                          <div className="whitespace-pre-wrap break-words">{m.content}</div>
                        </div>
                      );
                    })}
                    {!msgs.length && <Empty>{d.lead.status === "IN_SEQUENCE" ? "No emails yet. Send the first sequence step above." : d.lead.status === "NURTURE" ? "Nurture leads aren't contacted one-to-one." : "No messages yet."}</Empty>}
                  </div>
                  {d.lead.status !== "UNSUBSCRIBED" && (d.lead.phone || d.conversations.length > 0) && (
                    <form className="space-y-3 border-t border-line px-6 py-4" onSubmit={(ev) => { ev.preventDefault(); reply(text); }}>
                      <p className="text-[13px] text-body">Reply as {first(d.lead.fullName)}, as Twilio or the email provider would deliver it:</p>
                      <div className="flex flex-wrap gap-1.5">
                        {CHIPS.map(([c]) => <button type="button" key={c} disabled={busy} onClick={() => reply(c)} className="rounded-full border border-line bg-white px-3 py-1.5 text-[13px] hover:border-ink disabled:opacity-50">{c}</button>)}
                      </div>
                      <div className="flex gap-2">
                        <input value={text} onChange={(ev) => setText(ev.target.value)} placeholder="Type a reply…" aria-label="Prospect reply" className="min-w-0 flex-1 rounded-md border border-line px-3 py-2.5 text-[16px]" />
                        <Btn type="submit" disabled={busy || !text.trim()}>Send</Btn>
                      </div>
                    </form>
                  )}
                </>
              ) : <div className="m-auto p-10 text-center text-body">{leads.length ? "Pick a lead." : <>No leads yet.<div className="mt-4"><Btn href="/leads/new">Add a lead</Btn></div></>}</div>}
            </section>

            {/* research */}
            <aside className="space-y-6 p-6 lg:border-l lg:border-line">
              {d ? (
                <>
                  <div>
                    <p className="text-[13px] font-medium text-mute">ICP score</p>
                    <p className="font-display text-[56px] font-semibold leading-none">{d.lead.icpScore ?? "–"}<span className="text-[20px] text-mute"> /100</span></p>
                    <div className="mt-2 h-2 rounded-full bg-surface"><div className="h-2 rounded-full bg-peach" style={{ width: `${d.lead.icpScore ?? 0}%` }} /></div>
                  </div>
                  {e && (
                    <>
                      <div><p className="text-[13px] font-medium text-mute">Company</p><p className="mt-1 text-[15px]">{e.industry ?? "Unknown industry"} · {e.employeeCount ? `${e.employeeCount} people` : "size unknown"}{e.fundingStage ? ` · ${e.fundingStage}` : ""}</p></div>
                      <div><p className="text-[13px] font-medium text-mute">Tech stack</p><div className="mt-2 flex flex-wrap gap-1.5">{e.techStack.length ? e.techStack.map((t) => <span key={t} className="rounded-full bg-lav px-2.5 py-0.5 text-[12px] text-lav-ink">{t}</span>) : <span className="text-[14px] text-body">None found</span>}</div></div>
                      <div><p className="text-[13px] font-medium text-mute">Recent news</p><p className="mt-1 whitespace-pre-wrap text-[14px] leading-relaxed text-body">{e.recentNewsSummary || "Nothing found"}</p></div>
                      <div><p className="text-[13px] font-medium text-mute">Likely pain points</p><ul className="mt-1 list-disc space-y-1 pl-5 text-[14px] text-body">{e.painPoints.map((p) => <li key={p}>{p}</li>)}</ul></div>
                    </>
                  )}
                  {d.bookings.length > 0 && <div><p className="text-[13px] font-medium text-mute">Bookings</p>{d.bookings.map((b) => <div key={b.id} className="mt-2 rounded-xl border border-line p-3 text-[14px]"><b>{when(b.startTime)}</b> · {b.status.toLowerCase()}{b.meetingUrl && <a href={b.meetingUrl} className="mt-1 block truncate text-lav-ink underline">{b.meetingUrl}</a>}</div>)}</div>}
                  <div><p className="text-[13px] font-medium text-mute">CRM</p><p className="mt-1 text-[14px] text-body">HubSpot contact {d.lead.hubspotContactId ?? "–"}{d.lead.hubspotDealId ? ` · deal ${d.lead.hubspotDealId}` : ""}</p></div>
                </>
              ) : <p className="text-body">Research appears here.</p>}
            </aside>
          </div>
        </div>
      </Band>

      <Band tone="surface">
        <div className="grid gap-10 lg:grid-cols-2">
          <div>
            <SectionHead eyebrow="Timeline" title={d ? `What happened with ${first(d.lead.fullName)}` : "Lead timeline"} sub="Every step the engine took for this lead, in order." />
            {timeline.length ? (
              <ol className="relative space-y-5 border-l-2 border-line pl-6">
                {timeline.map((t, i) => (
                  <li key={i} className="relative">
                    <span className="absolute -left-[33px] top-1 size-4 rounded-full border-4 border-surface bg-peach" />
                    <p className="font-semibold">{t.t}</p>
                    <p className="text-[14px] text-body">{t.s} · {when(t.at)}</p>
                  </li>
                ))}
              </ol>
            ) : <Empty>Pick a lead to see its timeline.</Empty>}
          </div>
          <div>
            <SectionHead eyebrow="Try it" title="What each reply does" sub="Play the prospect with the buttons in the conversation." />
            <div className="divide-y divide-line rounded-[20px] border border-line bg-white">
              {CHIPS.map(([c, r]) => (
                <div key={c} className="grid gap-1 px-5 py-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4">
                  <span className="font-medium">“{c}”</span><span className="text-[14px] text-body">{r}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Band>

      <Band>
        <SectionHead eyebrow="Lead stages" title="What each status means" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {STAGES.map(([s, d2]) => (
            <Card key={s}>
              <StatusPill status={s} />
              <p className="mt-3 text-[15px] leading-relaxed text-body">{d2}</p>
              <p className="mt-3 text-[13px] text-mute">{leads.filter((l) => l.status === s).length} lead(s) · {STATUS_LABEL[s]}</p>
            </Card>
          ))}
        </div>
      </Band>

      <Band tone="surface">
        <SectionHead center eyebrow="FAQ" title="About conversations" />
        <div className="mx-auto max-w-3xl">
          <Faq items={[
            ["Why did the agent offer slots instead of booking?", "It books directly only when the prospect names an exact time that's free. A range like \"Thursday afternoon\" gets three real options from Cal.com, an hour apart, in the prospect's timezone. Replying with a number books that slot."],
            ["Why is a WhatsApp first message different?", "WhatsApp only allows approved templates for business-initiated messages. The opener uses your template; replies inside the 24-hour window are free text."],
            ["Can I take over a conversation?", "Yes. Any review-queue decision leaves the thread with you unless you tick \"hand back to the AI\". New messages on a human-owned thread are saved and you're pinged in Slack."],
          ]} />
        </div>
      </Band>

      <CtaBand title="Ready for the next one?" sub="Add a lead and it will appear here within seconds, already researched and scored.">
        <Btn href="/leads/new">Add a lead</Btn>
      </CtaBand>
      <Toast toast={toast} />
    </>
  );
}

export default function PipelinePage() {
  return <Suspense><Pipeline /></Suspense>;
}
