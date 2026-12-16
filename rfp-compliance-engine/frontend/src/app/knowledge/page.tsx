"use client";
import { useCallback, useMemo, useState } from "react";
import { Dropzone, inputCls, Modal } from "@/components/Dropzone";
import { IconAlert, IconBook, IconCheckCircle, IconClock, IconFile, IconPlus, IconSearch, IconShield, IconSparkles, IconTrash } from "@/components/icons";
import { Button, Card, cx, EmptyState, PageHeader, Skeleton, StatCard } from "@/components/ui";
import { KnowledgeExtra } from "@/components/sections/Extra";
import { KnowledgeMore } from "@/components/sections/KnowledgeMore";
import { api, postJson, type DocAutoTag, type KnowledgeDoc } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { usePoll } from "@/lib/usePoll";

const DOC_TYPES = ["SOC2", "ISO27001", "POLICY", "ARCHITECTURE", "PAST_RFP", "DPA", "OTHER"];
const TYPE_LABEL: Record<string, string> = { SOC2: "SOC 2", ISO27001: "ISO 27001", POLICY: "Policy", ARCHITECTURE: "Architecture", PAST_RFP: "Past RFP", DPA: "DPA", OTHER: "Other" };
const TYPE_STYLE: Record<string, string> = {
  SOC2: "bg-brand-50 text-brand-700 ring-brand-100",
  ISO27001: "bg-sky-50 text-sky-700 ring-sky-100",
  POLICY: "bg-teal-50 text-teal-700 ring-teal-100",
  ARCHITECTURE: "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-100",
  PAST_RFP: "bg-orange-50 text-orange-700 ring-orange-100",
  DPA: "bg-violet-50 text-violet-700 ring-violet-100",
  OTHER: "bg-slate-100 text-slate-600 ring-slate-200",
};
const SOON_DAYS = 45;

function freshness(d: KnowledgeDoc): { label: string; cls: string; icon: React.ReactNode; key: "expired" | "soon" | "ok" | "none" } {
  if (d.expired) return { key: "expired", label: "Expired · excluded", cls: "text-rose-700 bg-rose-50 ring-rose-200", icon: <IconAlert width={12} height={12} /> };
  if (!d.expires_at) return { key: "none", label: "No expiry", cls: "text-slate-600 bg-slate-50 ring-slate-200", icon: <IconCheckCircle width={12} height={12} /> };
  const days = Math.ceil((new Date(d.expires_at).getTime() - Date.now()) / 864e5);
  if (days <= SOON_DAYS) return { key: "soon", label: `Expires in ${days}d`, cls: "text-amber-800 bg-amber-50 ring-amber-200", icon: <IconClock width={12} height={12} /> };
  return { key: "ok", label: "Current", cls: "text-emerald-700 bg-emerald-50 ring-emerald-200", icon: <IconCheckCircle width={12} height={12} /> };
}

export default function KnowledgePage() {
  const fetcher = useCallback(() => api<KnowledgeDoc[]>("/knowledge"), []);
  const processing = useCallback((d: KnowledgeDoc[] | null) => !d || d.some((x) => x.status === "PROCESSING"), []);
  const { data, error, refresh } = usePoll(fetcher, processing, 1500);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("ALL");
  const [aiFill, setAiFill] = useState(true);
  const [tagging, setTagging] = useState<string | null>(null);
  const { can } = useAuth();
  const isAdmin = can("ADMIN");

  async function autoTag(doc: KnowledgeDoc) {
    setTagging(doc.id);
    try {
      await postJson<DocAutoTag>(`/knowledge/${doc.id}/autotag`, { apply: false });
      await refresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setTagging(null);
    }
  }

  async function onUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setMsg(null);
    try {
      await api("/knowledge", { method: "POST", body: new FormData(form) });
      setOpen(false);
      await refresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function setExpiry(doc: KnowledgeDoc, value: string) {
    await api(`/knowledge/${doc.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expires_at: value || null }),
    });
    await refresh();
  }

  async function remove(doc: KnowledgeDoc) {
    if (!confirm(`Delete "${doc.title}" and all its chunks? This cannot be undone.`)) return;
    await api(`/knowledge/${doc.id}`, { method: "DELETE" });
    await refresh();
  }

  const stats = useMemo(() => {
    if (!data) return null;
    const f = data.map(freshness);
    return {
      total: data.length,
      chunks: data.reduce((a, d) => a + d.chunk_count, 0),
      soon: f.filter((x) => x.key === "soon").length,
      expired: f.filter((x) => x.key === "expired").length,
    };
  }, [data]);

  const rows = useMemo(() => {
    const q = query.toLowerCase();
    return (data ?? []).filter((d) => (type === "ALL" || d.doc_type === type) && (!q || `${d.title} ${d.filename} ${d.domain}`.toLowerCase().includes(q)));
  }, [data, query, type]);

  return (
    <div className="space-y-8 animate-fade-in">
      <PageHeader
        title="Knowledge base"
        description="Approved compliance sources. Expired documents stay for audit history but are never retrieved or cited."
        actions={
          isAdmin && (
            <Button variant="primary" onClick={() => setOpen(true)}>
              <IconPlus /> Add source
            </Button>
          )
        }
      />

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <IconAlert /> Cannot reach API: {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats ? (
          <>
            <StatCard label="Source documents" value={stats.total} hint="Across all compliance domains" icon={<IconBook />} tone="brand" />
            <StatCard label="Indexed passages" value={stats.chunks.toLocaleString()} hint="Searchable by vector and keyword" icon={<IconShield />} tone="good" />
            <StatCard label={`Expiring within ${SOON_DAYS} days`} value={stats.soon} hint="Renew before they drop out of retrieval" icon={<IconClock />} tone="warn" />
            <StatCard label="Expired" value={stats.expired} hint="Kept for audit · excluded from answers" icon={<IconAlert />} />
          </>
        ) : (
          Array.from({ length: 4 }, (_, i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="mt-4 h-7 w-16" />
            </Card>
          ))
        )}
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div className="flex flex-wrap gap-1.5">
            {["ALL", ...DOC_TYPES].map((t) => (
              <button
                key={t}
                onClick={() => setType(t)}
                className={cx(
                  "rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors",
                  type === t ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50",
                )}
              >
                {t === "ALL" ? "All types" : TYPE_LABEL[t]}
              </button>
            ))}
          </div>
          <div className="relative">
            <IconSearch width={14} height={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search documents…" className={cx(inputCls, "h-8 w-56 pl-8 text-xs")} />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-[11px] font-medium uppercase tracking-wider text-slate-500">
                <th className="px-5 py-2.5 font-medium">Document</th>
                <th className="px-3 py-2.5 font-medium">Type</th>
                <th className="px-3 py-2.5 font-medium">Domain</th>
                <th className="px-3 py-2.5 font-medium">Version</th>
                <th className="px-3 py-2.5 text-right font-medium">Passages</th>
                <th className="px-3 py-2.5 font-medium">Valid until</th>
                <th className="px-3 py-2.5 font-medium">Freshness</th>
                <th className="px-5 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!data &&
                Array.from({ length: 6 }, (_, i) => (
                  <tr key={i}>
                    <td colSpan={8} className="px-5 py-4">
                      <Skeleton className="h-5 w-full" />
                    </td>
                  </tr>
                ))}
              {data && rows.length === 0 && (
                <tr>
                  <td colSpan={8}>
                    <EmptyState icon={<IconBook />} title="No documents found" description="Upload a SOC 2 report, policy or past RFP to ground answers." />
                  </td>
                </tr>
              )}
              {rows.map((d) => {
                const f = freshness(d);
                const processingDoc = d.status === "PROCESSING";
                return (
                  <tr key={d.id} className={cx("group transition-colors hover:bg-slate-50/80", d.expired && "bg-slate-50/50")}>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <span className={cx("grid h-9 w-9 shrink-0 place-items-center rounded-lg ring-1 ring-inset", d.expired ? "bg-slate-100 text-slate-400 ring-slate-200" : "bg-white text-slate-500 ring-slate-200")}>
                          <IconFile />
                        </span>
                        <div className="min-w-0">
                          <p className={cx("font-medium", d.expired ? "text-slate-400 line-through decoration-slate-300" : "text-slate-900")}>{d.title}</p>
                          <p className="max-w-[260px] truncate text-xs text-slate-500">{d.filename}</p>
                          {d.summary && (
                            <p className="mt-1 line-clamp-2 max-w-[420px] text-[11px] leading-snug text-slate-500" title={d.summary}>
                              <IconSparkles width={11} height={11} className="mr-1 inline text-fuchsia-500" />
                              {d.summary}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3.5">
                      <span className={cx("rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset", TYPE_STYLE[d.doc_type] ?? TYPE_STYLE.OTHER)}>{TYPE_LABEL[d.doc_type] ?? d.doc_type}</span>
                    </td>
                    <td className="px-3 py-3.5 text-slate-600">{d.domain}</td>
                    <td className="px-3 py-3.5 font-mono text-xs text-slate-600">{d.version}</td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-slate-700">{processingDoc ? <Skeleton className="ml-auto h-4 w-8" /> : d.chunk_count}</td>
                    <td className="px-3 py-3.5">
                      <input
                        type="date"
                        key={d.expires_at ?? "none"}
                        defaultValue={d.expires_at?.slice(0, 10) ?? ""}
                        disabled={!isAdmin}
                        onBlur={(e) => e.target.value !== (d.expires_at?.slice(0, 10) ?? "") && void setExpiry(d, e.target.value)}
                        className="h-7 rounded-md border border-transparent bg-transparent px-1.5 text-xs text-slate-700 hover:border-slate-200 focus:border-brand-400 focus:bg-white focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-3.5">
                      {processingDoc ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 ring-1 ring-inset ring-sky-200">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" /> Indexing…
                        </span>
                      ) : d.status === "FAILED" ? (
                        <span className="text-xs text-rose-600">{d.error ?? "Failed"}</span>
                      ) : (
                        <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", f.cls)}>
                          {f.icon} {f.label}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {isAdmin && (
                        <div className="flex items-center justify-end gap-0.5">
                          {!processingDoc && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void autoTag(d)}
                              disabled={tagging === d.id}
                              title={d.summary ? "Re-summarize with AI" : "Summarize & tag with AI"}
                              className="text-fuchsia-600 opacity-0 hover:bg-fuchsia-50 hover:text-fuchsia-700 group-hover:opacity-100 focus:opacity-100"
                            >
                              <IconSparkles className={tagging === d.id ? "animate-pulse" : ""} />
                            </Button>
                          )}
                          <Button size="sm" variant="danger" onClick={() => void remove(d)} className="opacity-0 group-hover:opacity-100 focus:opacity-100" aria-label={`Delete ${d.title}`}>
                            <IconTrash />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <KnowledgeExtra docs={data} />

      <KnowledgeMore docs={data} canAdd={isAdmin} onAdd={() => setOpen(true)} />

      <Modal open={open} onClose={() => setOpen(false)} title="Add a source document" description="It will be parsed, chunked and embedded for retrieval.">
        <form onSubmit={onUpload} className="space-y-4 px-6 py-5">
          <Dropzone name="file" required accept=".pdf,.md,.markdown,.txt,.docx" hint="PDF, Markdown, TXT or DOCX" />
          <input type="hidden" name="auto_tag" value={aiFill ? "true" : "false"} />
          <button
            type="button"
            onClick={() => setAiFill((v) => !v)}
            className={cx(
              "flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors",
              aiFill ? "border-fuchsia-200 bg-fuchsia-50/60" : "border-slate-200 bg-white hover:bg-slate-50",
            )}
            aria-pressed={aiFill}
          >
            <span className={cx("grid h-8 w-8 shrink-0 place-items-center rounded-lg", aiFill ? "bg-gradient-to-br from-brand-500 to-fuchsia-500 text-white" : "bg-slate-100 text-slate-400")}>
              <IconSparkles />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-slate-800">Let AI fill in the details</span>
              <span className="block text-[11px] text-slate-500">Reads the document to set title, type, version, effective and expiry dates, and writes a summary.</span>
            </span>
            <span className={cx("relative h-5 w-9 shrink-0 rounded-full transition-colors", aiFill ? "bg-fuchsia-500" : "bg-slate-300")}>
              <span className={cx("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", aiFill ? "left-[18px]" : "left-0.5")} />
            </span>
          </button>
          {!aiFill && (
          <>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Title</span>
            <input name="title" placeholder="Defaults to the file name" className={inputCls} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Type</span>
              <select name="doc_type" className={inputCls}>
                {DOC_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Domain</span>
              <input name="domain" defaultValue="Security" className={inputCls} />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Effective from</span>
              <input name="effective_at" type="date" className={inputCls} />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Expires</span>
              <input name="expires_at" type="date" className={inputCls} />
            </label>
          </div>
          </>
          )}
          {msg && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{msg}</p>}
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <Button type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Uploading…" : "Upload & index"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
