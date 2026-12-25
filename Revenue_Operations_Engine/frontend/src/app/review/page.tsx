"use client";
import Link from "next/link";
import { useState } from "react";
import { post, usePoll } from "@/lib/api";
import { ago, when } from "@/lib/format";
import type { HitlTask, Lead, LeadDetail } from "@/lib/types";
import { Band, Btn, Card, CtaBand, Empty, Faq, PageHero, SectionHead, Stat, TierPill } from "@/components/ui";
import { Toast, useToast } from "@/components/Toast";

const RULES: Array<[string, string]> = [
  ["Custom or enterprise pricing", "\"Can you do volume pricing for 300 seats?\""],
  ["Discounts and negotiation", "\"Is there any discount if we sign this month?\""],
  ["Contracts and legal terms", "MSA, DPA, NDA, SLA, liability, indemnity"],
  ["Security reviews", "SOC 2, GDPR, HIPAA, security questionnaires, pen tests"],
  ["Frustrated or confused", "\"How did you get my number?\", \"What is this?\""],
  ["Low confidence", "The classifier is less than 80% sure what the prospect wants"],
  ["Output guard failed", "An AI draft mentioned a price, a discount or an unapproved link"],
];

function TaskCard({ task, lead, onDone, show }: { task: HitlTask; lead?: Lead; onDone: () => void; show: ReturnType<typeof useToast>["show"] }) {
  const [draft, setDraft] = useState(task.draftReply);
  const [resume, setResume] = useState(false);
  const [busy, setBusy] = useState(false);
  const detail = usePoll<LeadDetail>(`leads/${task.leadId}`, 15000);
  const conv = detail.data?.conversations.find((c) => c.id === task.conversationId);
  const lastProspect = conv ? [...conv.messages].reverse().find((m) => m.sender === "PROSPECT") : undefined;

  async function decide(decision: "APPROVE" | "REJECT") {
    setBusy(true);
    try {
      const r = await post("hitl/approve-reply", { taskId: task.id, decision, editedReply: draft.trim() !== task.draftReply ? draft.trim() : undefined, reviewer: "console", resumeAutomation: resume });
      show(r.status === "NOT_PENDING" ? "Already handled" : decision === "APPROVE" ? "Approved and sent" : "Rejected", decision === "APPROVE" ? (resume ? "The AI takes the conversation back from here." : "The thread stays with you.") : "Reply yourself from your inbox.");
      onDone();
    } catch (e) { show("Couldn't save the decision", (e as Error).message, true); } finally { setBusy(false); }
  }

  return (
    <Card className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[20px] font-semibold">{lead?.fullName ?? "Lead"}</h3><TierPill tier={lead?.tier ?? null} />
        </div>
        <p className="text-[14px] text-body">{lead ? `${lead.title ?? ""}${lead.title ? " · " : ""}${lead.companyName}` : ""}</p>
        <div className="mt-4 rounded-xl bg-[#fff4d6] px-4 py-3 text-[14px] text-[#7a5500]"><b>Paused because:</b> {task.reason}</div>
        <p className="mt-4 text-[13px] font-medium text-mute">Prospect wrote · {conv?.channel === "EMAIL" ? "Email" : "WhatsApp"}</p>
        <blockquote className="mt-1 rounded-xl bg-teal px-4 py-3 text-[15px] text-white">{lastProspect?.content ?? "…"}</blockquote>
        <p className="mt-3 text-[13px] text-mute">{task.intent} · confidence {task.confidence.toFixed(2)} · {ago(task.createdAt)}</p>
        {lead && <Link href={`/pipeline?lead=${lead.id}`} className="mt-3 inline-block text-[14px] font-medium underline">Open the full conversation</Link>}
      </div>
      <div className="flex flex-col">
        <label htmlFor={`d-${task.id}`} className="text-[13px] font-medium text-mute">Drafted reply · edit before sending</label>
        <textarea id={`d-${task.id}`} value={draft} onChange={(e) => setDraft(e.target.value)} rows={6} className="mt-1 w-full flex-1 rounded-xl border border-line p-3 text-[16px] leading-relaxed" />
        <label className="mt-3 flex items-center gap-2 text-[14px]"><input type="checkbox" checked={resume} onChange={(e) => setResume(e.target.checked)} className="size-4 accent-[#10302a]" /> Hand the conversation back to the AI afterwards</label>
        <div className="mt-4 flex flex-wrap gap-2">
          <Btn onClick={() => decide("APPROVE")} disabled={busy || !draft.trim()}>Approve &amp; send</Btn>
          <Btn kind="danger" onClick={() => decide("REJECT")} disabled={busy}>Reject · I'll reply myself</Btn>
        </div>
      </div>
    </Card>
  );
}

export default function Review() {
  const pending = usePoll<{ tasks: HitlTask[] }>("hitl/tasks?status=PENDING", 4000);
  const all = usePoll<{ tasks: HitlTask[] }>("hitl/tasks", 6000);
  const leadsQ = usePoll<{ leads: Lead[] }>("leads", 6000);
  const { toast, show } = useToast();
  const tasks = pending.data?.tasks ?? [];
  const done = (all.data?.tasks ?? []).filter((t) => t.status !== "PENDING");
  const leads = leadsQ.data?.leads ?? [];
  const refresh = () => { pending.reload(); all.reload(); leadsQ.reload(); };

  return (
    <>
      <PageHero eyebrow="Human in the loop" title={<>Replies that need <span className="accent-text">your judgement</span></>} sub="When a prospect asks for something the agent shouldn't promise, it pauses that conversation, drafts a reply and waits here (and in Slack). Approve it as written, edit it, or take over.">
        <Btn href="#queue">{tasks.length ? `Review ${tasks.length} waiting` : "Nothing waiting"}</Btn>
        <Btn href="/pipeline" kind="ghost">Back to pipeline</Btn>
      </PageHero>

      <Band>
        <div className="grid gap-10 sm:grid-cols-3">
          <Stat value={tasks.length} label="Waiting now" note="conversations paused" />
          <Stat value={done.filter((t) => t.status === "APPROVED").length} label="Approved" note="sent as a human" />
          <Stat value={done.filter((t) => t.status === "REJECTED").length} label="Rejected" note="rep replied personally" />
        </div>
      </Band>

      <Band tone="surface" id="queue">
        <SectionHead eyebrow="Queue" title="Waiting for a decision" sub="Oldest first. Nothing reaches the prospect until you approve." />
        <div className="space-y-5">
          {[...tasks].reverse().map((t) => <TaskCard key={t.id} task={t} lead={leads.find((l) => l.id === t.leadId)} onDone={refresh} show={show} />)}
          {!tasks.length && <Empty>All clear. Try replying “We need custom enterprise pricing and your MSA” as a prospect on the pipeline page.</Empty>}
        </div>
      </Band>

      <Band>
        <SectionHead eyebrow="Rules" title="Why a reply gets paused" sub="Fixed keyword rules run alongside the AI's own judgement, so a model that's confidently wrong still gets caught." />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {RULES.map(([t, ex]) => (
            <Card key={t}><h3 className="text-[18px] font-semibold">{t}</h3><p className="mt-2 text-[14px] text-body">{ex}</p></Card>
          ))}
        </div>
      </Band>

      <Band tone="surface">
        <SectionHead eyebrow="History" title="Decisions made" />
        {done.length ? (
          <div className="overflow-x-auto rounded-[20px] border border-line bg-white">
            <table className="w-full text-left text-[14px]">
              <thead><tr className="border-b border-line text-mute"><th className="px-5 py-3 font-medium">When</th><th className="px-5 py-3 font-medium">Lead</th><th className="px-5 py-3 font-medium">Reason</th><th className="px-5 py-3 font-medium">Decision</th></tr></thead>
              <tbody>
                {done.map((t) => (
                  <tr key={t.id} className="border-b border-line last:border-0">
                    <td className="whitespace-nowrap px-5 py-3">{when(t.createdAt)}</td>
                    <td className="px-5 py-3">{leads.find((l) => l.id === t.leadId)?.fullName ?? "–"}</td>
                    <td className="px-5 py-3 text-body">{t.reason}</td>
                    <td className="px-5 py-3"><span className={t.status === "APPROVED" ? "font-semibold text-good" : "font-semibold text-hot"}>{t.status === "APPROVED" ? "Approved" : "Rejected"}</span> · {t.resolvedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No decisions yet.</Empty>}
      </Band>

      <Band>
        <SectionHead center eyebrow="FAQ" title="About reviews" />
        <div className="mx-auto max-w-3xl">
          <Faq items={[
            ["Does approving in Slack and here do the same thing?", "Yes. Both call the same endpoint. Whichever happens first wins; a second click is ignored, so the prospect never gets two replies."],
            ["What happens to the conversation after I approve?", "It stays with you unless you tick \"hand back to the AI\". While a human owns it, new messages are saved and you're pinged, but the agent won't reply."],
            ["What does HubSpot show?", "The contact's revops_status is set to NEEDS_HUMAN_REVIEW while it waits, then HUMAN_OWNED or ENGAGED after your decision."],
          ]} />
        </div>
      </Band>

      <CtaBand title="Queue empty? Generate a test case" sub="Open a hot lead and send the enterprise-pricing reply. It lands here in seconds.">
        <Btn href="/pipeline?tier=TIER_1_HOT">Open hot leads</Btn>
      </CtaBand>
      <Toast toast={toast} />
    </>
  );
}
