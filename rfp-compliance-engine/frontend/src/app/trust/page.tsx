"use client";
import { useCallback, useEffect, useState } from "react";
import { inputCls } from "@/components/Dropzone";
import { IconCheck, IconCheckCircle, IconCopy, IconExternal, IconEye, IconFile, IconGlobe, IconInbox, IconLock, IconPlus, IconTrash, IconX } from "@/components/icons";
import { Avatar, Button, Card, CardHeader, cx, EmptyState, Hero, HeroStat, Pill, SectionTitle, Skeleton, relativeTime } from "@/components/ui";
import { api, postJson, sendJson, type CertStatus, type KnowledgeDoc, type TrustAdmin, type TrustProfile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { TrustAdminExtra } from "@/components/sections/Extra";
import { TrustContentEditors, TrustInsights } from "@/components/sections/TrustAdminMore";

export default function TrustAdminPage() {
  const { can } = useAuth();
  const admin = can("ADMIN");
  const [data, setData] = useState<TrustAdmin | null>(null);
  const [docs, setDocs] = useState<KnowledgeDoc[]>([]);
  const [shared, setShared] = useState<{ id: string; link: string; email: string } | null>(null);
  const [profile, setProfile] = useState<TrustProfile | null>(null);
  const [saving, setSaving] = useState<"idle" | "busy" | "saved">("idle");

  const load = useCallback(async () => {
    const d = await api<TrustAdmin>("/trust/admin");
    setData(d);
    setProfile((p) => p ?? d.profile);
  }, []);
  useEffect(() => {
    void load();
    api<KnowledgeDoc[]>("/knowledge").then(setDocs, () => {});
  }, [load]);

  async function decide(id: string, approve: boolean) {
    const res = await postJson<{ token: string | null; email: string }>(`/trust/requests/${id}/${approve ? "approve" : "deny"}`, {});
    if (res.token) setShared({ id, email: res.email, link: `${window.location.origin}/trust-center?token=${res.token}` });
    await load();
  }
  async function setAccess(docId: string, access: "PUBLIC" | "NDA") {
    await postJson("/trust/documents", { doc_id: docId, access });
    await load();
  }
  async function unpublish(id: string) {
    await sendJson("DELETE", `/trust/documents/${id}`);
    await load();
  }
  async function saveProfile(patch?: Partial<TrustProfile>) {
    if (!profile) return;
    const merged = { ...profile, ...patch };
    const next = {
      ...merged,
      controls: merged.controls.map((c) => ({ ...c, items: c.items.map((x) => x.trim()).filter(Boolean) })).filter((c) => c.area.trim()),
      highlights: merged.highlights.filter((h) => h.value.trim() && h.label.trim()),
      updates: merged.updates.filter((u) => u.title.trim()),
    };
    setProfile(next);
    setSaving("busy");
    const { updated_at: _ignored, ...body } = next;
    await sendJson("PUT", "/trust/profile", body);
    await load();
    setSaving("saved");
    setTimeout(() => setSaving("idle"), 1500);
  }

  const published = new Set(data?.documents.map((d) => d.doc_id));
  const unpublished = docs.filter((d) => !published.has(d.id) && !d.expired && d.status !== "FAILED");
  const pending = data?.requests.filter((r) => r.status === "PENDING") ?? [];
  const decided = data?.requests.filter((r) => r.status !== "PENDING") ?? [];

  return (
    <div className="space-y-10 animate-fade-in">
      <Hero
        eyebrow="Trust Center"
        title={<>Answer security reviews <span className="text-glow">before they start</span></>}
        description="A public page with your certifications, controls and documents. Buyers download public files instantly and request NDA-gated reports, so fewer questionnaires reach your team."
        actions={
          <>
            <a href="/trust-center" target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-ink px-4 text-sm font-medium text-white hover:bg-ink-2">
              <IconEye /> View public page
            </a>
            {admin && profile && (
              <button
                onClick={() => void saveProfile({ published: !profile.published })}
                className={cx("inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium ring-1", profile.published ? "bg-mint text-emerald-800 ring-emerald-200" : "bg-white text-ink ring-hairline")}
              >
                <span className={cx("h-2 w-2 rounded-full", profile.published ? "bg-emerald-600" : "bg-slate-400")} />
                {profile.published ? "Published" : "Unpublished"}
              </button>
            )}
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <HeroStat label="Pending requests" value={data?.stats.pending ?? "—"} hint="Waiting on approval" />
          <HeroStat label="Approved buyers" value={data?.stats.approved ?? "—"} hint="With active access" />
          <HeroStat label="Downloads · 30 days" value={data?.stats.downloads ?? "—"} hint="Every one is logged" />
          <HeroStat label="Published documents" value={data?.documents.length ?? "—"} hint={`${data?.documents.filter((d) => d.access === "NDA").length ?? 0} behind NDA`} />
        </div>
      </Hero>

      {/* Access requests */}
      <section className="space-y-4">
        <SectionTitle title="Access requests" description="Approve a request to issue a private, 30-day download link for NDA documents." />
        {shared && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 animate-fade-in">
            <IconCheckCircle className="text-emerald-600" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold text-emerald-900">Access approved for {shared.email}</p>
              <p className="truncate font-mono text-xs text-emerald-800/80">{shared.link}</p>
            </div>
            <Button size="sm" onClick={() => void navigator.clipboard?.writeText(shared.link)}>
              <IconCopy /> Copy link
            </Button>
            <button onClick={() => setShared(null)} className="text-emerald-700 hover:text-emerald-900" aria-label="Dismiss">
              <IconX />
            </button>
          </div>
        )}
        <Card className="overflow-hidden">
          {!data ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : pending.length === 0 ? (
            <EmptyState icon={<IconInbox />} title="No pending requests" description="New requests from the public Trust Center show up here." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {pending.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-4 px-6 py-4">
                  <Avatar name={r.name} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900">
                      {r.name} <span className="font-normal text-slate-500">· {r.company}</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {r.email} · {relativeTime(r.created_at)} {r.nda_accepted && <Pill tone="good" className="ml-1">NDA accepted</Pill>}
                    </p>
                    {r.reason && <p className="mt-1 text-sm text-slate-600">“{r.reason}”</p>}
                  </div>
                  {admin && (
                    <div className="flex gap-2">
                      <Button size="sm" variant="ghost" onClick={() => void decide(r.id, false)}>Deny</Button>
                      <Button size="sm" variant="success" onClick={() => void decide(r.id, true)}>
                        <IconCheck /> Approve
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {decided.length > 0 && (
            <details className="border-t border-slate-100">
              <summary className="cursor-pointer px-6 py-3 text-xs font-medium text-slate-500 hover:text-slate-800">History · {decided.length}</summary>
              <ul className="divide-y divide-slate-100 bg-slate-50/50">
                {decided.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 px-6 py-2.5 text-sm">
                    <Pill tone={r.status === "APPROVED" ? "good" : "slate"}>{r.status === "APPROVED" ? "Approved" : "Denied"}</Pill>
                    <span className="text-slate-700">{r.name}</span>
                    <span className="text-slate-400">{r.company}</span>
                    <span className="ml-auto text-xs text-slate-500">
                      {r.decided_by} · {r.decided_at ? relativeTime(r.decided_at) : ""}
                      {r.status === "APPROVED" && r.expires_at && ` · expires ${relativeTime(r.expires_at)}`}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>
      </section>

      {/* Documents */}
      <section className="space-y-4">
        <SectionTitle title="Published documents" description="Documents come from your knowledge base. Expired documents are hidden from the public page automatically." />
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-paper text-left text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-6 py-3">Document</th>
                <th className="hidden px-6 py-3 md:table-cell">Category</th>
                <th className="px-6 py-3">Access</th>
                <th className="px-6 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data?.documents.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50/50">
                  <td className="px-6 py-3.5">
                    <div className="flex items-center gap-3">
                      <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-50 text-brand-600"><IconFile /></span>
                      <div>
                        <p className="font-medium text-slate-900">{d.title}</p>
                        {d.expired ? <p className="text-xs text-rose-600">Expired · hidden from public page</p> : d.description && <p className="line-clamp-1 text-xs text-slate-500">{d.description}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="hidden px-6 py-3.5 text-slate-600 md:table-cell">{d.category}</td>
                  <td className="px-6 py-3.5">
                    <div className="inline-flex rounded-full bg-paper-2 p-0.5 text-xs font-medium">
                      {(["PUBLIC", "NDA"] as const).map((a) => (
                        <button key={a} disabled={!admin} onClick={() => void setAccess(d.doc_id, a)} className={cx("flex items-center gap-1 rounded-full px-2.5 py-1 transition", d.access === a ? "bg-ink text-white shadow-sm" : "text-slate-500 hover:text-slate-800")}>
                          {a === "NDA" ? <IconLock width={12} height={12} /> : <IconGlobe width={12} height={12} />}
                          {a === "PUBLIC" ? "Public" : "NDA"}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="px-6 py-3.5 text-right">
                    {admin && (
                      <Button size="sm" variant="danger" onClick={() => void unpublish(d.id)} aria-label="Unpublish">
                        <IconTrash />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {admin && unpublished.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 bg-slate-50/60 px-6 py-3">
              <span className="text-xs font-medium text-slate-500">Publish from knowledge base</span>
              <select
                className={cx(inputCls, "h-8 w-auto min-w-64 text-xs")}
                value=""
                onChange={(e) => e.target.value && void setAccess(e.target.value, "NDA")}
                aria-label="Publish a knowledge document"
              >
                <option value="">Choose a document…</option>
                {unpublished.map((d) => (
                  <option key={d.id} value={d.id}>{d.title}</option>
                ))}
              </select>
              <span className="text-xs text-slate-400">New documents start behind NDA.</span>
            </div>
          )}
        </Card>
      </section>

      {data && <TrustInsights data={data} />}

      {data && <TrustAdminExtra data={data} />}

      {/* Profile editor */}
      {profile && (
        <section className="space-y-4">
          <SectionTitle
            title="Page content"
            description="What buyers see on the public page."
            action={
              admin && (
                <Button variant="primary" onClick={() => void saveProfile()} disabled={saving === "busy"}>
                  {saving === "saved" ? <><IconCheck /> Saved</> : saving === "busy" ? "Saving…" : "Save changes"}
                </Button>
              )
            }
          />
          <fieldset disabled={!admin} className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader title="Company" subtitle="Hero section" />
              <div className="space-y-4 px-6 py-5">
                <Field label="Company name"><input className={inputCls} value={profile.company_name} onChange={(e) => setProfile({ ...profile, company_name: e.target.value })} /></Field>
                <Field label="Headline"><input className={inputCls} value={profile.tagline} onChange={(e) => setProfile({ ...profile, tagline: e.target.value })} /></Field>
                <Field label="Overview"><textarea rows={4} className={cx(inputCls, "h-auto py-2")} value={profile.overview} onChange={(e) => setProfile({ ...profile, overview: e.target.value })} /></Field>
                <Field label="Security contact email"><input className={inputCls} value={profile.contact_email} onChange={(e) => setProfile({ ...profile, contact_email: e.target.value })} /></Field>
              </div>
            </Card>

            <Card>
              <CardHeader
                title="Certifications"
                subtitle="Frameworks and attestations"
                action={admin && <Button size="sm" variant="ghost" onClick={() => setProfile({ ...profile, certifications: [...profile.certifications, { name: "", status: "IN_PROGRESS", detail: "" }] })}><IconPlus /> Add</Button>}
              />
              <ul className="divide-y divide-slate-100">
                {profile.certifications.map((c, i) => (
                  <li key={i} className="grid grid-cols-[1fr_130px_auto] items-center gap-2 px-6 py-2.5">
                    <div className="space-y-1.5">
                      <input className={cx(inputCls, "h-8")} placeholder="SOC 2 Type II" value={c.name} onChange={(e) => setProfile({ ...profile, certifications: profile.certifications.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                      <input className={cx(inputCls, "h-8 text-xs")} placeholder="Detail" value={c.detail} onChange={(e) => setProfile({ ...profile, certifications: profile.certifications.map((x, j) => (j === i ? { ...x, detail: e.target.value } : x)) })} />
                    </div>
                    <select className={cx(inputCls, "h-8 text-xs")} value={c.status} onChange={(e) => setProfile({ ...profile, certifications: profile.certifications.map((x, j) => (j === i ? { ...x, status: e.target.value as CertStatus } : x)) })}>
                      <option value="CERTIFIED">Certified</option>
                      <option value="COMPLIANT">Compliant</option>
                      <option value="IN_PROGRESS">In progress</option>
                    </select>
                    <Button size="sm" variant="danger" onClick={() => setProfile({ ...profile, certifications: profile.certifications.filter((_, j) => j !== i) })} aria-label="Remove"><IconTrash /></Button>
                  </li>
                ))}
              </ul>
            </Card>

            <Card>
              <CardHeader
                title="Subprocessors"
                subtitle={`${profile.subprocessors.length} listed`}
                action={admin && <Button size="sm" variant="ghost" onClick={() => setProfile({ ...profile, subprocessors: [...profile.subprocessors, { name: "", purpose: "", location: "" }] })}><IconPlus /> Add</Button>}
              />
              <ul className="divide-y divide-slate-100">
                {profile.subprocessors.map((s, i) => (
                  <li key={i} className="grid grid-cols-[1fr_1.3fr_1fr_auto] items-center gap-2 px-6 py-2.5">
                    {(["name", "purpose", "location"] as const).map((k) => (
                      <input key={k} className={cx(inputCls, "h-8 text-xs")} placeholder={k[0]!.toUpperCase() + k.slice(1)} value={s[k]} onChange={(e) => setProfile({ ...profile, subprocessors: profile.subprocessors.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)) })} />
                    ))}
                    <Button size="sm" variant="danger" onClick={() => setProfile({ ...profile, subprocessors: profile.subprocessors.filter((_, j) => j !== i) })} aria-label="Remove"><IconTrash /></Button>
                  </li>
                ))}
              </ul>
            </Card>

            <Card>
              <CardHeader
                title="FAQ"
                subtitle="Answers to common buyer questions"
                action={admin && <Button size="sm" variant="ghost" onClick={() => setProfile({ ...profile, faqs: [...profile.faqs, { q: "", a: "" }] })}><IconPlus /> Add</Button>}
              />
              <ul className="divide-y divide-slate-100">
                {profile.faqs.map((f, i) => (
                  <li key={i} className="flex gap-2 px-6 py-3">
                    <div className="flex-1 space-y-1.5">
                      <input className={cx(inputCls, "h-8 font-medium")} placeholder="Question" value={f.q} onChange={(e) => setProfile({ ...profile, faqs: profile.faqs.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)) })} />
                      <textarea rows={2} className={cx(inputCls, "h-auto py-1.5 text-xs")} placeholder="Answer" value={f.a} onChange={(e) => setProfile({ ...profile, faqs: profile.faqs.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)) })} />
                    </div>
                    <Button size="sm" variant="danger" onClick={() => setProfile({ ...profile, faqs: profile.faqs.filter((_, j) => j !== i) })} aria-label="Remove"><IconTrash /></Button>
                  </li>
                ))}
              </ul>
            </Card>
            <TrustContentEditors profile={profile} setProfile={setProfile} admin={admin} />
          </fieldset>
        </section>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}
