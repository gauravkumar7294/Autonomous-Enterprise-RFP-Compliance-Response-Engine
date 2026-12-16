"use client";
import { useState } from "react";
import { inputCls } from "../Dropzone";
import { IconCheck, IconCheckCircle, IconCopy, IconPlus, IconTrash } from "../icons";
import { Button, Card, CardHeader, cx, Pill, SectionTitle } from "../ui";
import type { TrustAdmin, TrustProfile } from "@/lib/api";

function CopyBox({ label, value, multiline }: { label: string; value: string; multiline?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-xs font-medium text-slate-600">{label}</span>
        <button
          type="button"
          onClick={() => void navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1400); })}
          className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline"
        >
          {done ? <><IconCheck width={12} height={12} /> Copied</> : <><IconCopy width={12} height={12} /> Copy</>}
        </button>
      </div>
      <pre className={cx("overflow-x-auto rounded-xl border border-hairline bg-paper px-3 py-2 text-[11px] leading-relaxed text-ink-2", multiline ? "whitespace-pre-wrap" : "whitespace-nowrap")}>{value}</pre>
    </div>
  );
}

/** Engagement, readiness and share kit: shown above the content editor. */
export function TrustInsights({ data }: { data: TrustAdmin }) {
  const reqs = data.requests;
  const approved = reqs.filter((r) => r.status === "APPROVED").length;
  const denied = reqs.filter((r) => r.status === "DENIED").length;
  const decided = approved + denied;
  const maxDl = Math.max(1, ...data.downloads.map((d) => d.downloads));
  const companies = [...new Set(reqs.map((r) => r.company))];
  const p = data.profile;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const url = `${origin}/trust-center`;

  const readiness = [
    { ok: p.published, label: "Page is published" },
    { ok: p.certifications.length >= 3, label: "At least three certifications listed" },
    { ok: data.documents.some((d) => d.category === "Compliance reports"), label: "A compliance report is available" },
    { ok: p.subprocessors.length > 0, label: "Subprocessors listed" },
    { ok: p.faqs.length >= 3, label: "At least three FAQ answers" },
    { ok: p.updates.length > 0, label: "A security update posted" },
    { ok: p.disclosure.trim().length > 0, label: "Vulnerability disclosure policy" },
    { ok: !!p.contact_email, label: "Security contact email" },
  ];
  const score = Math.round((readiness.filter((r) => r.ok).length / readiness.length) * 100);

  return (
    <>
      <section className="space-y-4">
        <SectionTitle title="Engagement" description="How buyers use your Trust Center, last 90 days." />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            { l: "Access requests", v: reqs.length, t: "bg-sky" },
            { l: "Approval rate", v: decided ? `${Math.round((approved / decided) * 100)}%` : "—", t: "bg-mint" },
            { l: "Document downloads", v: data.stats.downloads, t: "bg-lilac" },
            { l: "Companies", v: companies.length, t: "bg-peach" },
          ].map((s) => (
            <div key={s.l} className={cx("rounded-[20px] border border-white/80 p-5", s.t)}>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-2/70">{s.l}</p>
              <p className="font-display mt-2 text-[30px] font-semibold leading-none">{s.v}</p>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_1fr]">
          <Card className="overflow-hidden">
            <CardHeader title="Most downloaded documents" subtitle="What buyers read before they buy" />
            <ul className="space-y-3 px-6 py-5">
              {data.downloads.length === 0 && <li className="py-6 text-center text-sm text-slate-500">No documents published yet.</li>}
              {data.downloads.map((d) => (
                <li key={d.id} className="grid grid-cols-[1fr_1.2fr_40px] items-center gap-3 text-sm">
                  <span className="truncate text-ink">{d.title}</span>
                  <div className="h-2.5 rounded-full bg-paper-2"><div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.max(2, (d.downloads / maxDl) * 100)}%` }} /></div>
                  <span className="text-right font-semibold tabular-nums">{d.downloads}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="overflow-hidden">
            <CardHeader title="Who's evaluating you" subtitle="Companies that requested access" />
            <ul className="divide-y divide-hairline">
              {companies.length === 0 && <li className="px-6 py-6 text-center text-sm text-slate-500">No requests yet.</li>}
              {companies.slice(0, 8).map((c) => {
                const r = reqs.find((x) => x.company === c)!;
                return (
                  <li key={c} className="flex items-center gap-3 px-6 py-2.5">
                    <span className="grid h-8 w-8 place-items-center rounded-lg bg-paper-2 text-xs font-semibold text-ink-2">{c.slice(0, 2).toUpperCase()}</span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{c}</span>
                    <Pill tone={r.status === "APPROVED" ? "good" : r.status === "DENIED" ? "crit" : "warn"}>{r.status.toLowerCase()}</Pill>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader title="Page readiness" subtitle="What buyers expect to find on a trust page" action={<Pill tone={score === 100 ? "good" : score >= 60 ? "brand" : "warn"}>{score}%</Pill>} />
          <div className="px-6 pt-4"><div className="h-1.5 rounded-full bg-paper-2"><div className="h-full rounded-full bg-ink" style={{ width: `${score}%` }} /></div></div>
          <ul className="grid grid-cols-1 gap-x-6 px-6 py-4 sm:grid-cols-2">
            {readiness.map((r) => (
              <li key={r.label} className={cx("flex items-center gap-2 py-1.5 text-sm", r.ok ? "text-ink" : "text-slate-400")}>
                {r.ok ? <IconCheckCircle className="shrink-0 text-emerald-600" /> : <span className="h-4 w-4 shrink-0 rounded-full border-2 border-slate-300" />} {r.label}
              </li>
            ))}
          </ul>
        </Card>
        <Card className="overflow-hidden">
          <CardHeader title="Share kit" subtitle="Put your Trust Center in front of buyers early" />
          <div className="space-y-4 px-6 py-5">
            <CopyBox label="Public link" value={url} />
            <CopyBox label="Email signature line" value={`Security & compliance: ${url}`} />
            <CopyBox
              label="Website badge (HTML)"
              value={`<a href="${url}" target="_blank" rel="noopener">${p.company_name} Trust Center</a>`}
            />
            <CopyBox
              multiline
              label="Reply to a questionnaire request"
              value={`Thanks for sending this over. Most of what you need is on our Trust Center (${url}), including our ${p.certifications.slice(0, 2).map((c) => c.name).join(" and ") || "certifications"}. Request access there for NDA documents and we'll approve it within one business day.`}
            />
          </div>
        </Card>
      </section>
    </>
  );
}

/** Editors for the profile fields not covered by the base page. Rendered inside the page's fieldset. */
export function TrustContentEditors({ profile, setProfile, admin }: { profile: TrustProfile; setProfile: (p: TrustProfile) => void; admin: boolean }) {
  const set = <K extends keyof TrustProfile>(k: K, v: TrustProfile[K]) => setProfile({ ...profile, [k]: v });
  return (
    <>
      <Card>
        <CardHeader
          title="Security controls"
          subtitle="Grouped by area, shown as numbered cards"
          action={admin && <Button size="sm" variant="ghost" onClick={() => set("controls", [...profile.controls, { area: "", items: [""] }])}><IconPlus /> Area</Button>}
        />
        <ul className="divide-y divide-hairline">
          {profile.controls.map((c, i) => (
            <li key={i} className="space-y-1.5 px-6 py-3">
              <div className="flex gap-2">
                <input className={cx(inputCls, "h-8 font-medium")} placeholder="Area, e.g. Data security" value={c.area} onChange={(e) => set("controls", profile.controls.map((x, j) => (j === i ? { ...x, area: e.target.value } : x)))} />
                <Button size="sm" variant="danger" onClick={() => set("controls", profile.controls.filter((_, j) => j !== i))} aria-label="Remove area"><IconTrash /></Button>
              </div>
              <textarea
                rows={Math.max(2, c.items.length)}
                className={cx(inputCls, "h-auto py-1.5 text-xs")}
                placeholder="One control per line"
                value={c.items.join("\n")}
                onChange={(e) => set("controls", profile.controls.map((x, j) => (j === i ? { ...x, items: e.target.value.split("\n") } : x)))}
              />
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader
          title="Security updates"
          subtitle="Dated notices shown on the public page, newest first"
          action={admin && <Button size="sm" variant="ghost" onClick={() => set("updates", [{ date: new Date().toISOString().slice(0, 10), title: "", body: "" }, ...profile.updates])}><IconPlus /> Post</Button>}
        />
        <ul className="divide-y divide-hairline">
          {profile.updates.length === 0 && <li className="px-6 py-6 text-center text-sm text-slate-500">No updates yet.</li>}
          {profile.updates.map((u, i) => (
            <li key={i} className="flex gap-2 px-6 py-3">
              <div className="flex-1 space-y-1.5">
                <div className="grid grid-cols-[140px_1fr] gap-2">
                  <input type="date" className={cx(inputCls, "h-8 text-xs")} value={u.date} onChange={(e) => set("updates", profile.updates.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} />
                  <input className={cx(inputCls, "h-8 font-medium")} placeholder="Title" value={u.title} onChange={(e) => set("updates", profile.updates.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
                </div>
                <textarea rows={2} className={cx(inputCls, "h-auto py-1.5 text-xs")} placeholder="Details" value={u.body} onChange={(e) => set("updates", profile.updates.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
              </div>
              <Button size="sm" variant="danger" onClick={() => set("updates", profile.updates.filter((_, j) => j !== i))} aria-label="Remove"><IconTrash /></Button>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader
          title="Highlights"
          subtitle="Headline numbers under the hero (up to 8)"
          action={admin && profile.highlights.length < 8 && <Button size="sm" variant="ghost" onClick={() => set("highlights", [...profile.highlights, { value: "", label: "" }])}><IconPlus /> Add</Button>}
        />
        <ul className="divide-y divide-hairline">
          {profile.highlights.map((h, i) => (
            <li key={i} className="grid grid-cols-[110px_1fr_auto] items-center gap-2 px-6 py-2.5">
              <input className={cx(inputCls, "h-8 font-semibold")} placeholder="99.9%" value={h.value} maxLength={20} onChange={(e) => set("highlights", profile.highlights.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              <input className={cx(inputCls, "h-8 text-xs")} placeholder="Label" value={h.label} onChange={(e) => set("highlights", profile.highlights.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <Button size="sm" variant="danger" onClick={() => set("highlights", profile.highlights.filter((_, j) => j !== i))} aria-label="Remove"><IconTrash /></Button>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader title="Vulnerability disclosure" subtitle="How researchers should report issues" />
        <div className="px-6 py-5">
          <textarea rows={7} className={cx(inputCls, "h-auto py-2 text-sm")} value={profile.disclosure} onChange={(e) => set("disclosure", e.target.value)} placeholder="Where to report, response times, safe-harbour terms…" />
        </div>
      </Card>
    </>
  );
}
