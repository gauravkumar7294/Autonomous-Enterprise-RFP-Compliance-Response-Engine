"use client";
import { useEffect, useMemo, useState } from "react";
import { api, type Analytics, type KnowledgeDoc } from "@/lib/api";
import { IconAlert, IconCheckCircle, IconPlus } from "../icons";
import { Button, Card, CardHeader, cx, Pill, SectionTitle } from "../ui";

const DAY = 864e5;
/** Documents buyers' questionnaires most often need. Matched by type or by words in the title. */
const RECOMMENDED: { label: string; why: string; test: (d: KnowledgeDoc) => boolean }[] = [
  { label: "SOC 2 Type II report", why: "Answers most control questions directly", test: (d) => d.doc_type === "SOC2" },
  { label: "ISO 27001 certificate", why: "Proof of a certified ISMS", test: (d) => d.doc_type === "ISO27001" },
  { label: "Information security policy", why: "Governance and policy questions", test: (d) => /security policy|infosec/i.test(d.title) },
  { label: "Penetration test summary", why: "Testing and vulnerability questions", test: (d) => /pen(etration)?[ -]?test/i.test(d.title) },
  { label: "Business continuity / DR plan", why: "RTO, RPO and resilience questions", test: (d) => /continuity|disaster|\bdr\b|bcp/i.test(d.title) },
  { label: "Incident response plan", why: "Breach notification and IR questions", test: (d) => /incident/i.test(d.title) },
  { label: "Data processing addendum", why: "Privacy and GDPR questions", test: (d) => d.doc_type === "DPA" || /data processing|dpa/i.test(d.title) },
  { label: "Subprocessor list", why: "Third-party and vendor questions", test: (d) => /sub-?processor/i.test(d.title) },
  { label: "Architecture overview", why: "Hosting, tenancy and data-flow questions", test: (d) => d.doc_type === "ARCHITECTURE" },
  { label: "A past completed RFP", why: "Reuses wording buyers already accepted", test: (d) => d.doc_type === "PAST_RFP" },
];

export function KnowledgeMore({ docs, canAdd, onAdd }: { docs: KnowledgeDoc[] | null; canAdd: boolean; onAdd: () => void }) {
  const [a, setA] = useState<Analytics | null>(null);
  useEffect(() => void api<Analytics>("/analytics").then(setA, () => {}), []);
  const list = docs ?? [];

  const coverage = RECOMMENDED.map((r) => ({ ...r, doc: list.find((d) => !d.expired && r.test(d)) ?? null }));
  const covered = coverage.filter((c) => c.doc).length;

  const domains = useMemo(() => {
    const m = new Map<string, { docs: number; chunks: number }>();
    list.forEach((d) => {
      const v = m.get(d.domain) ?? { docs: 0, chunks: 0 };
      m.set(d.domain, { docs: v.docs + 1, chunks: v.chunks + d.chunk_count });
    });
    return [...m.entries()].sort((x, y) => y[1].chunks - x[1].chunks);
  }, [list]);
  const cMax = Math.max(1, ...domains.map(([, v]) => v.chunks));

  // Expiry over the next 12 months, by month.
  const months = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 12 }, (_, i) => {
      const start = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const end = new Date(now.getFullYear(), now.getMonth() + i + 1, 1);
      const due = list.filter((d) => d.expires_at && new Date(d.expires_at) >= start && new Date(d.expires_at) < end);
      return { label: start.toLocaleDateString(undefined, { month: "short" }), year: start.getFullYear(), due };
    });
  }, [list]);
  const expired = list.filter((d) => d.expired);
  const noExpiry = list.filter((d) => !d.expires_at && ["SOC2", "ISO27001"].includes(d.doc_type));
  const gaps = (a?.categories ?? []).filter((c) => c.total && c.auto / c.total < 0.5);

  return (
    <>
      <section className="space-y-4">
        <SectionTitle
          title="Coverage checklist"
          description="The documents security questionnaires ask about most. Each one you add lifts automation for a whole family of questions."
          action={<Pill tone={covered === RECOMMENDED.length ? "good" : "brand"}>{covered} of {RECOMMENDED.length} covered</Pill>}
        />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {coverage.map((c) => (
            <div key={c.label} className={cx("flex items-center gap-4 rounded-[18px] border border-hairline p-4", c.doc ? "bg-white" : "bg-white/50")}>
              {c.doc ? <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-mint text-emerald-700"><IconCheckCircle /></span> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-peach text-orange-700"><IconAlert /></span>}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{c.label}</p>
                <p className="truncate text-xs text-slate-500">{c.doc ? c.doc.title : c.why}</p>
              </div>
              {!c.doc && canAdd && <Button size="sm" onClick={onAdd}><IconPlus /> Add</Button>}
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader title="Coverage by domain" subtitle="Indexed passages available to the drafting agent" />
          <ul className="space-y-3.5 px-6 py-5">
            {domains.map(([name, v]) => (
              <li key={name} className="grid grid-cols-[120px_1fr_90px] items-center gap-3 text-sm">
                <span className="truncate font-medium text-ink">{name}</span>
                <div className="h-2.5 rounded-full bg-paper-2"><div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.max(2, (v.chunks / cMax) * 100)}%` }} /></div>
                <span className="text-right tabular-nums text-slate-500"><b className="font-semibold text-ink">{v.chunks}</b> · {v.docs} doc{v.docs === 1 ? "" : "s"}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="Renewal calendar" subtitle="Documents expiring in the next 12 months" />
          <div className="grid grid-cols-6 gap-2 px-6 py-5 sm:grid-cols-12">
            {months.map((m) => (
              <div key={m.label + m.year} className={cx("flex flex-col items-center rounded-xl py-3", m.due.length ? "bg-peach" : "bg-paper")} title={m.due.map((d) => d.title).join("\n") || "Nothing expires"}>
                <span className="text-[11px] text-slate-500">{m.label}</span>
                <span className={cx("font-display mt-1 text-lg font-semibold", m.due.length ? "text-orange-800" : "text-slate-300")}>{m.due.length}</span>
              </div>
            ))}
          </div>
          <ul className="divide-y divide-hairline border-t border-hairline">
            {months.flatMap((m) => m.due).slice(0, 5).map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-6 py-2.5 text-sm">
                <span className="truncate text-ink">{d.title}</span>
                <span className="shrink-0 text-xs text-slate-500">{Math.round((new Date(d.expires_at!).getTime() - Date.now()) / DAY)} days</span>
              </li>
            ))}
            {months.every((m) => !m.due.length) && <li className="px-6 py-4 text-center text-sm text-slate-500">Nothing expires in the next 12 months.</li>}
          </ul>
        </Card>
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader title="Needs attention" subtitle="Sources that can't be cited, or may soon go stale" />
          <ul className="divide-y divide-hairline">
            {expired.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-6 py-3 text-sm">
                <Pill tone="crit">Expired</Pill><span className="min-w-0 flex-1 truncate text-ink">{d.title}</span>
                <span className="text-xs text-slate-500">upload the renewed version</span>
              </li>
            ))}
            {noExpiry.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-6 py-3 text-sm">
                <Pill tone="warn">No expiry</Pill><span className="min-w-0 flex-1 truncate text-ink">{d.title}</span>
                <span className="text-xs text-slate-500">audit reports should expire</span>
              </li>
            ))}
            {list.filter((d) => d.status === "FAILED").map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-6 py-3 text-sm">
                <Pill tone="crit">Failed</Pill><span className="min-w-0 flex-1 truncate text-ink">{d.title}</span>
                <span className="truncate text-xs text-slate-500">{d.error}</span>
              </li>
            ))}
            {!expired.length && !noExpiry.length && !list.some((d) => d.status === "FAILED") && (
              <li className="flex items-center justify-center gap-2 px-6 py-8 text-sm text-slate-600"><IconCheckCircle className="text-emerald-600" /> All sources are healthy.</li>
            )}
          </ul>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="Questions your sources can't answer yet" subtitle="Topics with low automation in recent questionnaires" />
          <ul className="divide-y divide-hairline">
            {a && gaps.length === 0 && <li className="px-6 py-8 text-center text-sm text-slate-500">No gaps found in recent questionnaires.</li>}
            {gaps.map((g) => (
              <li key={g.category} className="flex items-center gap-3 px-6 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">{g.category}</p>
                  <p className="text-xs text-slate-500">{g.total - g.auto} of {g.total} answers needed a person</p>
                </div>
                {canAdd && <Button size="sm" variant="ghost" onClick={onAdd}><IconPlus /> Add source</Button>}
              </li>
            ))}
          </ul>
        </Card>
      </section>
    </>
  );
}
