"use client";
import Link from "next/link";
import { useState } from "react";
import { post } from "@/lib/api";
import { TIER_LABEL } from "@/lib/format";
import type { IngestResult } from "@/lib/types";
import { Band, Btn, Card, CtaBand, Faq, PageHero, SectionHead, TierPill } from "@/components/ui";

type Form = { fullName: string; email: string; phone: string; title: string; companyName: string; companyDomain: string; timezone: string };
const EMPTY: Form = { fullName: "", email: "", phone: "", title: "", companyName: "", companyDomain: "", timezone: "UTC" };
const PRESETS: Array<{ label: string; note: string; v: Form }> = [
  { label: "Hot", note: "VP of Sales at a funded SaaS company", v: { fullName: "Maya Chen", email: "maya@acmecloud.io", phone: "+447700900123", title: "VP of Sales", companyName: "AcmeCloud", companyDomain: "acmecloud.io", timezone: "Europe/London" } },
  { label: "Warm", note: "RevOps manager at a fintech, email only", v: { fullName: "Ravi Patel", email: "ravi@brightledger.com", phone: "", title: "Revenue Operations Manager", companyName: "BrightLedger", companyDomain: "brightledger.com", timezone: "Asia/Kolkata" } },
  { label: "Nurture", note: "Coordinator at a large government agency", v: { fullName: "Dana Brooks", email: "dana@cityparks.gov", phone: "+13125550100", title: "Program Coordinator", companyName: "City Parks Dept", companyDomain: "cityparks.gov", timezone: "America/Chicago" } },
];
const FIELDS: Array<[keyof Form, string, string, boolean]> = [
  ["fullName", "Full name", "text", true], ["email", "Work email", "email", true], ["phone", "Phone, with country code (for WhatsApp)", "tel", false],
  ["title", "Job title", "text", false], ["companyName", "Company", "text", true], ["companyDomain", "Company website domain", "text", false],
];
const RUBRIC: Array<[string, number, string]> = [
  ["Industry fit", 25, "B2B SaaS, fintech, e-commerce, IT services score highest"],
  ["Company size", 25, "50–1,000 employees is ideal"],
  ["Buyer seniority", 25, "VP / Head of Sales, RevOps, CRO, founders"],
  ["Tech stack", 15, "Uses a CRM (HubSpot, Salesforce, Pipedrive) and outbound tools"],
  ["Buying signals", 10, "Recent funding, sales hiring, launches, expansion"],
];
const NEXT: Record<string, string> = {
  WHATSAPP_SENT: "A personalised WhatsApp opener was sent and a high-priority deal created in HubSpot.",
  START_EMAIL_SEQUENCE: "Enrolled in the 3-step email sequence. n8n sends step 1 in their business hours.",
  NURTURE: "Tagged for nurture in HubSpot. No one-to-one outreach.",
  NONE: "Already in the pipeline, so nothing new was sent.",
};

function parseCsv(text: string) {
  const [head, ...rows] = text.trim().split(/\r?\n/).filter(Boolean);
  if (!head) return [];
  const cols = head.split(",").map((c) => c.trim());
  return rows.map((r) => {
    const cells = r.split(",").map((c) => c.trim());
    const o: Record<string, string> = {};
    cols.forEach((c, i) => { if (cells[i]) o[c] = cells[i]!; });
    o.source = "csv_batch";
    return o;
  });
}
const SAMPLE_CSV = "fullName,email,title,companyName,companyDomain,timezone\nLena Ortiz,lena@acmecloud.io,Head of Growth,AcmeCloud,acmecloud.io,America/Los_Angeles\nTom Ward,tom@brightledger.com,Sales Manager,BrightLedger,brightledger.com,Europe/London";

export default function NewLead() {
  const [f, setF] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<IngestResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [csv, setCsv] = useState(SAMPLE_CSV);
  const [batch, setBatch] = useState<any[] | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null); setRes(null);
    const lead = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
    try { setRes(await post<IngestResult>("leads/ingest", { lead })); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function importCsv() {
    setBusy(true); setErr(null); setBatch(null);
    try { setBatch((await post<{ results: any[] }>("leads/batch", { leads: parseCsv(csv) })).results); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHero eyebrow="New lead" title={<>Drop in a lead, get a <span className="accent-text">first touch in seconds</span></>} sub="This is exactly what your website form sends through n8n. The engine dedupes it, researches the company, scores it and picks a channel before you've closed the tab." />

      <Band className="pt-0 md:pt-0 -mt-6">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <Card className="shadow-lift">
            <h2 className="text-[22px] font-semibold">Lead details</h2>
            <p className="mt-1 text-[14px] text-body">Start from a sample persona or type your own.</p>
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              {PRESETS.map((p) => (
                <button key={p.label} type="button" onClick={() => setF(p.v)} className="rounded-xl border border-line p-3 text-left hover:border-ink">
                  <span className="font-semibold">{p.label}</span><span className="block text-[13px] text-body">{p.note}</span>
                </button>
              ))}
            </div>
            <form onSubmit={submit} className="mt-6 grid gap-4 sm:grid-cols-2">
              {FIELDS.map(([k, label, type, req]) => (
                <label key={k} className="grid gap-1 text-[13px] font-medium text-body">{label}{req && " *"}
                  <input id={`f-${k}`} type={type} required={req} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className="rounded-md border border-line px-3 py-2.5 text-[16px] text-ink" />
                </label>
              ))}
              <label className="grid gap-1 text-[13px] font-medium text-body">Time zone
                <input id="f-timezone" list="tzs" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} className="rounded-md border border-line px-3 py-2.5 text-[16px] text-ink" />
                <datalist id="tzs">{["Europe/London", "America/New_York", "America/Chicago", "America/Los_Angeles", "Asia/Kolkata", "Asia/Singapore", "Europe/Berlin", "Australia/Sydney"].map((t) => <option key={t}>{t}</option>)}</datalist>
              </label>
              <div className="flex items-end gap-2 sm:col-span-2"><Btn type="submit" disabled={busy}>{busy ? "Researching…" : "Run it through the engine"}</Btn><Btn kind="ghost" onClick={() => { setF(EMPTY); setRes(null); }}>Clear</Btn></div>
            </form>
            {err && <p className="mt-4 whitespace-pre-wrap rounded-xl bg-[#fde8e8] px-4 py-3 text-[14px] text-hot">{err}</p>}
          </Card>

          <Card className={res ? "border-teal" : ""}>
            <h2 className="text-[22px] font-semibold">Result</h2>
            {res ? (
              <div className="mt-4">
                {res.duplicate ? <p className="text-[17px] font-semibold">Already in the pipeline</p> : (
                  <div className="flex items-end gap-3"><span className="font-display text-[64px] font-semibold leading-none">{res.score}</span><span className="pb-2 text-mute">/100</span><span className="pb-2"><TierPill tier={res.tier} /></span></div>
                )}
                <p className="mt-3 text-[15px] text-body">{NEXT[res.nextAction]}</p>
                {res.reasons && <ul className="mt-4 space-y-1.5 text-[14px] text-body">{res.reasons.map((r) => <li key={r} className="flex gap-2"><span className="text-lav-ink">●</span>{r}</li>)}</ul>}
                <div className="mt-5 flex flex-wrap gap-2"><Btn href={`/pipeline?lead=${res.leadId}`} kind="dark">Open conversation</Btn>{res.tier && <span className="self-center text-[13px] text-mute">Tier: {TIER_LABEL[res.tier]}</span>}</div>
              </div>
            ) : <p className="mt-3 text-body">The score, the reasons behind it and the chosen channel appear here.</p>}
          </Card>
        </div>
      </Band>

      <Band tone="surface">
        <SectionHead eyebrow="What happens next" title="Four steps, about two seconds" />
        <div className="grid gap-4 md:grid-cols-4">
          {[["Deduplicate", "Matched on email, then phone. Re-submitting the same lead never messages them twice."], ["Sync CRM", "Contact created or updated in HubSpot with name, title and company."], ["Research", "Apollo firmographics and Perplexity news, merged into pain points."], ["Score & route", "Rubric score 0–100; tier picks WhatsApp, email sequence or nurture."]].map(([t, d], i) => (
            <Card key={t}><span className="font-display text-[40px] font-bold text-lav-ink">{i + 1}</span><h3 className="mt-2 text-[18px] font-semibold">{t}</h3><p className="mt-2 text-[14px] leading-relaxed text-body">{d}</p></Card>
          ))}
        </div>
      </Band>

      <Band>
        <SectionHead eyebrow="Scoring" title="The ICP rubric" sub="Out of 100. 80 or more is Hot, 50–79 Warm, below 50 Nurture. Thresholds are set in the engine's .env." />
        <div className="space-y-4">
          {RUBRIC.map(([t, pts, d]) => (
            <div key={t} className="grid items-center gap-3 sm:grid-cols-[200px_minmax(0,1fr)_60px]">
              <div><p className="font-semibold">{t}</p><p className="text-[13px] text-body">{d}</p></div>
              <div className="h-4 rounded-full bg-surface"><div className="h-4 rounded-full bg-teal" style={{ width: `${(pts / 25) * 100}%` }} /></div>
              <span className="text-right font-display text-[22px] font-semibold">{pts}</span>
            </div>
          ))}
        </div>
      </Band>

      <Band tone="peach" id="batch">
        <SectionHead eyebrow="Bulk" title="Import a CSV of leads" sub="Paste rows with a header line. Columns: fullName, email, phone, title, companyName, companyDomain, timezone. Up to 500 at a time." />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Card>
            <label htmlFor="csv" className="text-[13px] font-medium text-body">CSV</label>
            <textarea id="csv" value={csv} onChange={(e) => setCsv(e.target.value)} rows={8} className="mt-1 w-full rounded-xl border border-line p-3 font-mono text-[14px]" />
            <div className="mt-3 flex gap-2"><Btn onClick={importCsv} disabled={busy}>Import {parseCsv(csv).length} lead(s)</Btn></div>
          </Card>
          <Card>
            <h3 className="text-[18px] font-semibold">Import results</h3>
            {batch ? (
              <ul className="mt-3 divide-y divide-line text-[14px]">
                {batch.map((r, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="truncate">{r.email}</span>
                    {r.ok ? <span className="flex items-center gap-2">{r.duplicate ? <span className="text-mute">duplicate</span> : <><b>{r.score}</b><TierPill tier={r.tier} /></>}<Link className="underline" href={`/pipeline?lead=${r.leadId}`}>open</Link></span> : <span className="text-hot">{r.error}</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="mt-3 text-body">Each row is scored and routed exactly like a single lead.</p>}
          </Card>
        </div>
      </Band>

      <Band>
        <SectionHead center eyebrow="FAQ" title="About adding leads" />
        <div className="mx-auto max-w-3xl">
          <Faq items={[
            ["Why does a hot lead without a phone get email?", "WhatsApp needs a phone number. Hot leads without one fall back to the email sequence automatically."],
            ["What timezone should I use?", "The lead's own (an IANA name such as Europe/London). It decides when emails go out and how requested meeting times are read."],
            ["Where do real leads come from?", "Your form posts to the n8n webhook /webhook/lead-intake, which calls the same endpoint this page uses."],
          ]} />
        </div>
      </Band>

      <CtaBand title="See it in the pipeline" sub="Every lead you add shows up with its research, score and conversation.">
        <Btn href="/pipeline">Open pipeline</Btn>
      </CtaBand>
    </>
  );
}
