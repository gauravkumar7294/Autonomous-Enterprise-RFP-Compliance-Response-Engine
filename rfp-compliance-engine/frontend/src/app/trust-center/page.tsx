"use client";
import { useEffect, useMemo, useState } from "react";
import { inputCls } from "@/components/Dropzone";
import { IconAlert, IconArrowRight, IconBadge, IconCheck, IconCheckCircle, IconChevronRight, IconClock, IconDownload, IconFile, IconGlobe, IconLock, IconServer, IconShield } from "@/components/icons";
import { cx } from "@/components/ui";
import { TrustAtAGlance } from "@/components/sections/Extra";
import { API, api, isDemo, postJson, type CertStatus, type PublicTrust } from "@/lib/api";

const CERT_STYLE: Record<CertStatus, { label: string; cls: string }> = {
  CERTIFIED: { label: "Certified", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  COMPLIANT: { label: "Compliant", cls: "bg-sky-50 text-sky-700 ring-sky-200" },
  IN_PROGRESS: { label: "In progress", cls: "bg-amber-50 text-amber-800 ring-amber-200" },
};

const SECTIONS = [
  ["compliance", "Compliance"],
  ["controls", "Controls"],
  ["documents", "Documents"],
  ["updates", "Updates"],
  ["subprocessors", "Subprocessors"],
  ["faq", "FAQ"],
] as const;

export default function PublicTrustCenter() {
  const [data, setData] = useState<PublicTrust | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [faq, setFaq] = useState<number | null>(0);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token"));
    api<PublicTrust>("/public/trust").then(setData, (e: Error) => setError(e.message));
  }, []);

  const groups = useMemo(() => {
    const m = new Map<string, PublicTrust["documents"]>();
    (data?.documents ?? []).forEach((d) => m.set(d.category, [...(m.get(d.category) ?? []), d]));
    return [...m.entries()];
  }, [data]);

  // Group subprocessors by each location they list ("United States, Ireland" → two entries).
  const residency = useMemo(() => {
    const m = new Map<string, string[]>();
    (data?.profile.subprocessors ?? []).forEach((sp) =>
      sp.location.split(/,|\/| and /).map((x) => x.trim()).filter(Boolean).forEach((loc) => m.set(loc, [...(m.get(loc) ?? []), sp.name])),
    );
    return [...m.entries()].sort((x, y) => y[1].length - x[1].length);
  }, [data]);

  async function download(doc: PublicTrust["documents"][number]) {
    if (doc.access === "NDA" && !token) {
      document.getElementById("request")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    if (isDemo()) {
      const blob = new Blob([`${doc.title}\n\nDemo document from the ${data?.profile.company_name} Trust Center.\n\n${doc.description}\n`], { type: "text/plain" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${doc.title.replace(/\W+/g, "_")}.txt`;
      a.click();
      return;
    }
    window.location.href = `${API}/public/trust/documents/${doc.id}/download${token ? `?token=${encodeURIComponent(token)}` : ""}`;
  }

  if (error)
    return (
      <div className="grid min-h-screen place-items-center bg-white px-6 text-center">
        <div>
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-500">
            <IconShield />
          </span>
          <p className="mt-4 text-lg font-semibold">Trust Center unavailable</p>
          <p className="mt-1 text-sm text-slate-500">{error}</p>
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="grid min-h-screen place-items-center bg-paper">
        <span className="grid h-11 w-11 animate-pulse place-items-center rounded-full bg-ink text-white">
          <IconShield />
        </span>
      </div>
    );

  const p = data.profile;
  const certified = p.certifications.filter((c) => c.status !== "IN_PROGRESS");
  const words = p.tagline.split(" ");
  const tiles = ["bg-mint", "bg-lilac", "bg-peach", "bg-sky"];

  return (
    <div className="min-h-screen bg-paper text-ink">
      {/* Announcement bar */}
      <div className="bg-ink text-white">
        <p className="mx-auto flex max-w-6xl items-center justify-center gap-3 px-6 py-2.5 text-[13px]">
          <span className="h-1.5 w-1.5 bg-brand-400" />
          Our latest SOC 2 Type II report is available.
          <a href="#request" className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-0.5 text-xs font-medium ring-1 ring-white/20 hover:bg-white/20">
            Request it <IconArrowRight width={12} height={12} />
          </a>
        </p>
      </div>

      {/* Nav */}
      <header className="sticky top-0 z-40 border-b border-hairline bg-paper/85 backdrop-blur-xl">
        <div className="mx-auto flex h-[72px] max-w-6xl items-center gap-6 px-6">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-ink text-white">
              <IconShield width={17} height={17} />
            </span>
            <span className="font-display text-[17px] font-bold">{p.company_name}</span>
            <span className="rounded-full border border-hairline bg-white px-2.5 py-0.5 text-[11px] font-medium text-ink-2">Trust Center</span>
          </div>
          <nav className="ml-auto hidden items-center gap-1 md:flex">
            {SECTIONS.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="rounded-full px-3.5 py-2 text-sm text-ink-2 transition hover:bg-paper-2 hover:text-ink">
                {label}
              </a>
            ))}
          </nav>
          <a href="#request" className="ml-auto inline-flex h-10 items-center gap-1.5 rounded-full bg-ink px-4 text-sm font-medium text-white shadow-sm hover:bg-ink-2 md:ml-2">
            Request access <IconArrowRight width={14} height={14} />
          </a>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-6xl px-6 pt-10">
        <div className="bg-wash relative overflow-hidden rounded-[32px] border border-hairline">
          <div className="bg-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(70%_70%_at_70%_20%,black,transparent)]" />
          <div className="relative grid gap-12 px-8 pb-16 pt-16 sm:px-14 lg:grid-cols-[1.3fr_1fr] lg:pt-20">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-white/80 px-3 py-1 text-xs font-medium text-emerald-800">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600" />
                </span>
                Continuously monitored · updated {p.updated_at ? new Date(p.updated_at).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }) : "recently"}
              </p>
              <h1 className="font-display mt-7 text-[44px] font-semibold leading-[1.04] sm:text-[64px]">
                {words.slice(0, -3).join(" ")} <span className="text-glow">{words.slice(-3).join(" ")}</span>
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink-2/80">{p.overview}</p>
              <div className="mt-9 flex flex-wrap gap-3">
                <a href="#documents" className="inline-flex h-12 items-center gap-2 rounded-full bg-ink px-6 text-sm font-semibold text-white shadow-sm hover:bg-ink-2">
                  <IconDownload /> Browse documents
                </a>
                <a href="#controls" className="inline-flex h-12 items-center gap-2 rounded-full border border-ink/15 bg-white px-6 text-sm font-semibold hover:border-ink/30">
                  See our controls <IconArrowRight />
                </a>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 self-center">
              {certified.slice(0, 4).map((c, i) => (
                <div key={c.name} className={cx("rounded-[22px] border border-white/80 p-5 shadow-sm", tiles[i % 4])}>
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-ink shadow-sm">
                    <IconBadge width={20} height={20} />
                  </span>
                  <p className="font-display mt-5 font-semibold">{c.name}</p>
                  <p className="mt-1 text-xs leading-relaxed text-ink-2/70">{c.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Stats strip */}
      <section className="mx-auto max-w-6xl px-6 pt-6">
        <div className="grid grid-cols-2 overflow-hidden rounded-[24px] border border-hairline bg-white sm:grid-cols-4">
          {[
            [String(p.certifications.length), "Frameworks"],
            [String(p.controls.reduce((a, c) => a + c.items.length, 0)), "Controls published"],
            [String(data.documents.length), "Documents"],
            [String(p.subprocessors.length), "Subprocessors"],
          ].map(([v, l], i) => (
            <div key={l} className={cx("px-7 py-7", i > 0 && "border-l border-hairline")}>
              <p className="font-display text-[40px] font-semibold leading-none tabular-nums">{v}</p>
              <p className="mt-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-2/60">{l}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Highlights */}
      {(p.highlights ?? []).length > 0 && (
        <section className="mx-auto max-w-6xl px-6 pt-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {p.highlights.map((h, i) => (
              <div key={h.label} className={cx("rounded-[24px] border border-white/80 px-7 py-7", tiles[i % 4])}>
                <p className="font-display text-[34px] font-semibold leading-none">{h.value}</p>
                <p className="mt-3 text-sm text-ink-2/75">{h.label}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Compliance */}
      <section id="compliance" className="scroll-mt-24 py-24">
        <div className="mx-auto max-w-6xl px-6">
          <SectionHead kicker="Compliance" title="Independently audited, continuously monitored" description="Our certifications and attestations, with their current status." />
          <div className="mt-12 grid overflow-hidden rounded-[24px] border border-hairline bg-white sm:grid-cols-2 lg:grid-cols-3">
            {p.certifications.map((c, i) => (
              <div key={c.name} className={cx("group relative p-7 transition hover:bg-paper", "border-hairline", i % 3 !== 0 && "lg:border-l", i >= 3 && "lg:border-t", i % 2 !== 0 && "sm:max-lg:border-l", i >= 2 && "sm:max-lg:border-t", i > 0 && "max-sm:border-t")}>
                <div className="flex items-start justify-between">
                  <span className={cx("grid h-11 w-11 place-items-center rounded-full", tiles[i % 4])}>
                    <IconBadge width={22} height={22} />
                  </span>
                  <span className={cx("rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", CERT_STYLE[c.status].cls)}>
                    {c.status === "IN_PROGRESS" ? <IconClock className="mr-1 inline" width={12} height={12} /> : <IconCheck className="mr-1 inline" width={12} height={12} />}
                    {CERT_STYLE[c.status].label}
                  </span>
                </div>
                <p className="font-display mt-6 text-xl font-semibold">{c.name}</p>
                <p className="mt-1.5 text-sm text-ink-2/70">{c.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Controls */}
      <section id="controls" className="scroll-mt-24 border-y border-hairline bg-[#f5f0e8] py-24">
        <div className="mx-auto max-w-6xl px-6">
          <SectionHead kicker="Security controls" title="How we protect your data" description="A summary of the controls in place across our platform and company." />
          <div className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {p.controls.map((c, i) => (
              <div key={c.area} className="rounded-[24px] border border-hairline bg-white p-7">
                <div className="flex items-center gap-3">
                  <span className="grid h-6 min-w-6 place-items-center rounded-md bg-ink px-1.5 text-[11px] font-semibold text-white">{String(i + 1).padStart(2, "0")}</span>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-2">{c.area}</p>
                  <span className="ml-auto text-ink-2/40">
                    {[<IconLock key="a" />, <IconShield key="b" />, <IconFile key="c" />, <IconServer key="d" />, <IconClock key="e" />, <IconGlobe key="f" />][i % 6]}
                  </span>
                </div>
                <ul className="mt-6 space-y-3">
                  {c.items.map((it) => (
                    <li key={it} className="flex items-start gap-2.5 text-[15px] text-ink-2">
                      <IconCheckCircle className="mt-0.5 shrink-0 text-emerald-600" width={17} height={17} />
                      {it}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Documents */}
      <section id="documents" className="scroll-mt-24 py-24">
        <div className="mx-auto max-w-6xl px-6">
          <SectionHead
            kicker="Documents"
            title="Reports, policies and agreements"
            description={token ? "Your access has been approved: every document below is available to download." : "Public documents download instantly. Documents marked NDA are shared once your access request is approved."}
          />
          <div className="mt-12 space-y-10">
            {groups.map(([cat, docs]) => (
              <div key={cat}>
                <p className="mb-4 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-2/60">{cat}</p>
                <div className="grid gap-3 md:grid-cols-2">
                  {docs.map((d) => {
                    const locked = d.access === "NDA" && !token;
                    return (
                      <button
                        key={d.id}
                        onClick={() => void download(d)}
                        className="group flex items-center gap-4 rounded-[22px] border border-hairline bg-white p-5 text-left transition hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-card"
                      >
                        <span className={cx("grid h-12 w-12 shrink-0 place-items-center rounded-2xl", locked ? "bg-paper-2 text-ink-2/60" : "bg-sky text-brand-700")}>
                          {locked ? <IconLock /> : <IconFile />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate font-semibold">{d.title}</span>
                            {d.access === "NDA" && <span className="rounded-full border border-hairline bg-paper px-2 py-0.5 text-[10.5px] font-semibold text-ink-2">NDA</span>}
                          </span>
                          <span className="mt-0.5 line-clamp-2 block text-sm text-ink-2/70">{d.description}</span>
                        </span>
                        <span className={cx("inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition", locked ? "text-ink-2 group-hover:bg-paper-2" : "bg-ink text-white")}>
                          {locked ? "Request" : "Download"}
                          {locked ? <IconChevronRight /> : <IconDownload />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Request access */}
      {/* Security updates */}
      {(p.updates ?? []).length > 0 && (
        <section id="updates" className="scroll-mt-24 border-t border-hairline bg-[#f5f0e8] py-24">
          <div className="mx-auto grid max-w-6xl gap-12 px-6 lg:grid-cols-[1fr_1.6fr]">
            <SectionHead kicker="Updates" title="Security news and notices" description="New reports, subprocessor changes and anything else customers should know, newest first." />
            <ol className="relative space-y-4 before:absolute before:bottom-4 before:left-[7px] before:top-4 before:w-px before:bg-hairline">
              {[...p.updates].sort((a, b) => b.date.localeCompare(a.date)).map((u) => (
                <li key={u.date + u.title} className="relative pl-9">
                  <span className="absolute left-0 top-6 h-[15px] w-[15px] rounded-full border-[3px] border-[#f5f0e8] bg-brand-600" />
                  <article className="rounded-[20px] border border-hairline bg-white p-6">
                    <time className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-2/60">
                      {new Date(u.date + "T00:00:00").toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}
                    </time>
                    <h3 className="font-display mt-2 text-lg font-semibold">{u.title}</h3>
                    <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2/75">{u.body}</p>
                  </article>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}

      {/* Data residency (derived from subprocessor locations) */}
      {residency.length > 0 && (
        <section className="py-24">
          <div className="mx-auto max-w-6xl px-6">
            <SectionHead kicker="Data residency" title="Where customer data is processed" description="Every location our subprocessors operate in, and who processes data there." />
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {residency.map(([loc, names], i) => (
                <div key={loc} className="rounded-[24px] border border-hairline bg-white p-7">
                  <span className={cx("grid h-11 w-11 place-items-center rounded-full", tiles[i % 4])}><IconGlobe width={20} height={20} /></span>
                  <p className="font-display mt-5 text-xl font-semibold">{loc}</p>
                  <p className="mt-1 text-sm text-ink-2/70">{names.length} subprocessor{names.length === 1 ? "" : "s"}</p>
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {names.map((n) => <span key={n} className="rounded-full bg-paper px-2.5 py-1 text-xs text-ink-2">{n}</span>)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      <section id="request" className="scroll-mt-24 px-6 pb-24">
        <div className="bg-wash relative mx-auto grid max-w-6xl gap-12 overflow-hidden rounded-[32px] border border-hairline px-8 py-16 sm:px-14 lg:grid-cols-2">
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-2">
              <span className="h-2 w-2 bg-brand-600" /> Request access
            </p>
            <h2 className="font-display mt-4 text-4xl font-semibold leading-tight sm:text-5xl">
              Get our full <span className="text-glow">security package</span>
            </h2>
            <p className="mt-5 text-lg text-ink-2/80">Accept our NDA and we&apos;ll send you a private download link for every document, including our SOC 2 Type II report.</p>
            <ul className="mt-8 space-y-3 text-[15px] text-ink-2">
              {["Reviewed by our security team, usually within one business day", "One link for every NDA document, valid for 30 days", "Every download is logged for your audit trail"].map((t) => (
                <li key={t} className="flex items-center gap-3">
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-white text-emerald-700 shadow-sm">
                    <IconCheck width={13} height={13} />
                  </span>
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <RequestForm />
        </div>
      </section>

      {/* Subprocessors */}
      <section id="subprocessors" className="scroll-mt-24 border-t border-hairline bg-white py-24">
        <div className="mx-auto max-w-6xl px-6">
          <SectionHead kicker="Subprocessors" title="Third parties that process customer data" description="We give customers 30 days' notice before adding a new subprocessor." />
          <div className="mt-12 overflow-hidden rounded-[24px] border border-hairline">
            <table className="w-full text-left text-[15px]">
              <thead className="bg-paper text-[11px] uppercase tracking-[0.14em] text-ink-2/60">
                <tr>
                  <th className="px-7 py-4 font-semibold">Subprocessor</th>
                  <th className="px-7 py-4 font-semibold">Purpose</th>
                  <th className="hidden px-7 py-4 font-semibold sm:table-cell">Location</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline bg-white">
                {p.subprocessors.map((s) => (
                  <tr key={s.name} className="hover:bg-paper/60">
                    <td className="px-7 py-4 font-semibold">{s.name}</td>
                    <td className="px-7 py-4 text-ink-2/80">{s.purpose}</td>
                    <td className="hidden px-7 py-4 text-ink-2/80 sm:table-cell">{s.location}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <TrustAtAGlance profile={p} docs={data.documents} onRequest={() => document.getElementById("request")?.scrollIntoView({ behavior: "smooth" })} />

      {/* FAQ */}
      <section id="faq" className="scroll-mt-24 border-t border-hairline py-24">
        <div className="mx-auto max-w-3xl px-6">
          <SectionHead kicker="FAQ" title="Common security questions" center />
          <div className="mt-12 divide-y divide-hairline overflow-hidden rounded-[24px] border border-hairline bg-white">
            {p.faqs.map((f, i) => (
              <div key={f.q}>
                <button onClick={() => setFaq(faq === i ? null : i)} className="flex w-full items-center justify-between gap-4 px-7 py-5 text-left" aria-expanded={faq === i}>
                  <span className="font-display text-[17px] font-semibold">{f.q}</span>
                  <span className={cx("grid h-8 w-8 shrink-0 place-items-center rounded-full border border-hairline transition", faq === i && "rotate-90 bg-ink text-white")}>
                    <IconChevronRight />
                  </span>
                </button>
                {faq === i && <p className="-mt-1 px-7 pb-6 text-[15px] leading-relaxed text-ink-2/80 animate-fade-in">{f.a}</p>}
              </div>
            ))}
          </div>
          {p.contact_email && (
            <p className="mt-8 text-center text-sm text-ink-2/70">
              Still have questions? Email{" "}
              <a href={`mailto:${p.contact_email}`} className="font-semibold text-ink underline decoration-brand-400 underline-offset-4">
                {p.contact_email}
              </a>
            </p>
          )}
        </div>
      </section>

      {/* Responsible disclosure */}
      {p.disclosure && (
        <section className="px-6 pb-24">
          <div className="mx-auto grid max-w-6xl gap-10 overflow-hidden rounded-[28px] bg-ink px-8 py-14 text-white sm:px-14 lg:grid-cols-[1fr_1.3fr]">
            <div>
              <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/60"><span className="h-2 w-2 bg-brand-400" /> Responsible disclosure</p>
              <h2 className="font-display mt-4 text-4xl font-semibold leading-tight">Found a vulnerability? <span className="text-glow">Tell us.</span></h2>
            </div>
            <div className="space-y-6">
              <p className="text-[15px] leading-relaxed text-white/75">{p.disclosure}</p>
              {p.contact_email && (
                <a href={`mailto:${p.contact_email}?subject=Security%20report`} className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-ink transition hover:bg-white/90">
                  Report to {p.contact_email} <IconArrowRight />
                </a>
              )}
            </div>
          </div>
        </section>
      )}

      <footer className="bg-ink text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-10 text-sm text-white/60">
          <span className="flex items-center gap-2 text-white">
            <IconShield /> © {new Date().getFullYear()} {p.company_name}
          </span>
          <span>Powered by RFP Engine</span>
        </div>
      </footer>
    </div>
  );
}

function SectionHead({ kicker, title, description, center }: { kicker: string; title: string; description?: string; center?: boolean }) {
  return (
    <div className={cx("max-w-2xl", center && "mx-auto text-center")}>
      <p className={cx("inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-2", center && "justify-center")}>
        <span className="h-2 w-2 bg-brand-600" /> {kicker}
      </p>
      <h2 className="font-display mt-4 text-4xl font-semibold leading-tight sm:text-[46px]">{title}</h2>
      {description && <p className="mt-4 text-lg text-ink-2/70">{description}</p>}
    </div>
  );
}

function RequestForm() {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setState("busy");
    setError(null);
    try {
      await postJson("/public/trust/requests", {
        name: f.get("name"),
        email: f.get("email"),
        company: f.get("company"),
        reason: f.get("reason") ?? "",
        nda_accepted: f.get("nda") === "on",
      });
      setState("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setState("idle");
    }
  }

  if (state === "done")
    return (
      <div className="grid place-items-center rounded-[28px] border border-hairline bg-white p-10 text-center shadow-card">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
          <IconCheckCircle width={28} height={28} />
        </span>
        <p className="mt-5 text-xl font-semibold">Request received</p>
        <p className="mt-2 max-w-sm text-slate-500">Our security team will review it shortly. You&apos;ll get a private download link by email once it&apos;s approved.</p>
      </div>
    );

  const field = cx(inputCls, "h-11 rounded-xl");
  return (
    <form onSubmit={submit} className="space-y-4 rounded-[28px] border border-hairline bg-white p-7 shadow-card sm:p-8">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium text-slate-700">Full name</span>
          <input name="name" required className={field} autoComplete="name" />
        </label>
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium text-slate-700">Company</span>
          <input name="company" required className={field} autoComplete="organization" />
        </label>
      </div>
      <label className="block text-sm">
        <span className="mb-1.5 block font-medium text-slate-700">Work email</span>
        <input name="email" type="email" required className={field} autoComplete="email" />
      </label>
      <label className="block text-sm">
        <span className="mb-1.5 block font-medium text-slate-700">What are you evaluating? <span className="font-normal text-slate-400">(optional)</span></span>
        <textarea name="reason" rows={3} className={cx(inputCls, "h-auto rounded-xl py-2.5")} />
      </label>
      <label className="flex items-start gap-3 rounded-2xl bg-paper p-3.5 text-sm text-ink-2 ring-1 ring-hairline">
        <input type="checkbox" name="nda" required className="mt-0.5 h-4 w-4 accent-ink" />
        <span>I agree to keep shared documents confidential under the mutual NDA, for evaluation purposes only.</span>
      </label>
      {error && (
        <p className="flex items-center gap-2 text-sm text-rose-600">
          <IconAlert /> {error}
        </p>
      )}
      <button disabled={state === "busy"} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink text-sm font-semibold text-white hover:bg-ink-2 disabled:opacity-60">
        {state === "busy" ? "Sending…" : "Request access"} <IconArrowRight />
      </button>
    </form>
  );
}
