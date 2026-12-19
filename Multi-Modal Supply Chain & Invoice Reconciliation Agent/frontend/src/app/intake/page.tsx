"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DocStatusBadge } from "@/components/Badges";
import { ArrowRight, EmptyState, Eyebrow, Segmented, SkeletonRows, UploadIcon } from "@/components/ui";
import { api, apiUrl, type DocumentSummary, type IngestResult } from "@/lib/api";
import { when } from "@/lib/format";

const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties;

const CHANNELS = [
  { index: "01", title: "E-mail", body: "SendGrid and Postmark inbound webhooks: attachments become documents." },
  { index: "02", title: "S3 drop", body: "Files landing in the intake bucket start the same workflow." },
  { index: "03", title: "Upload", body: "Drag files here. Same pipeline, same checks, same audit trail." },
];

/**
 * Manual intake: the same entry point as the e-mail webhooks and S3 drops. Each file starts a
 * durable intake workflow (render -> classify -> extract -> route to its PO's reconciliation).
 */
export default function IntakePage() {
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [results, setResults] = useState<IngestResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"ALL" | "NEEDS_TRIAGE">("ALL");
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setDocs((await api.documents({ status: filter === "ALL" ? undefined : filter, limit: 100 })).items);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [filter]);

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setError(null);
    try {
      const { results } = await api.upload(files);
      setResults((prev) => [...results, ...prev].slice(0, 20));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-10">
      <section className="mx-auto max-w-3xl pt-4 text-center">
        <span className="enter inline-block">
          <Eyebrow index="02">Document intake</Eyebrow>
        </span>
        <h1 className="enter mt-5 text-[44px] leading-[1.05] text-deep sm:text-[58px]" style={stagger(1)}>
          Drop the paperwork. The agent <span className="accent-word">sorts it</span>.
        </h1>
        <p className="enter mx-auto mt-4 max-w-2xl text-[16px] leading-relaxed text-ink-2" style={stagger(2)}>
          Each file is rendered, classified as an invoice, bill of lading or PO copy, read field by field, and routed to its purchase order&apos;s reconciliation.
        </p>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            upload(Array.from(e.dataTransfer.files));
          }}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
          role="button"
          tabIndex={0}
          className={`card enter group relative grid min-h-[260px] cursor-pointer place-items-center overflow-hidden px-6 py-12 text-center transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            drag ? "scale-[1.01] border-brand-strong shadow-[0_30px_60px_-30px_rgb(229_112_58/0.55)]" : "hover:shadow-[var(--shadow-lift)]"
          }`}
          style={stagger(3)}
        >
          <div
            className={`pointer-events-none absolute inset-0 bg-[radial-gradient(40rem_20rem_at_50%_120%,rgb(244_191_150/0.35),transparent_70%),radial-gradient(30rem_16rem_at_100%_0%,rgb(196_170_245/0.25),transparent_70%)] transition-opacity duration-500 ${
              drag ? "opacity-100" : "opacity-60 group-hover:opacity-100"
            }`}
          />
          <div className={`pointer-events-none absolute inset-3 rounded-[14px] border-2 border-dashed transition-colors duration-500 ${drag ? "border-brand-strong" : "border-line-strong group-hover:border-brand"}`} />
          <input
            ref={input}
            type="file"
            multiple
            accept="application/pdf,image/png,image/jpeg,image/tiff"
            className="hidden"
            onChange={(e) => {
              upload(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <div className="relative">
            <div
              className={`mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-white text-brand-ink shadow-[0_10px_30px_-12px_rgb(229_112_58/0.6)] ring-1 ring-line transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                drag ? "-translate-y-1 scale-110" : "group-hover:-translate-y-0.5"
              }`}
            >
              {busy ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand border-t-brand-ink" /> : <UploadIcon className="h-6 w-6" />}
            </div>
            <div className="mt-5 font-display text-[19px] font-semibold text-ink">{busy ? "Uploading…" : drag ? "Release to upload" : "Drop PDFs or scans here"}</div>
            <div className="mt-1 text-[13.5px] text-muted">Invoices, bills of lading or PO copies · PDF, PNG, JPEG, TIFF</div>
            <span className="btn btn-dark mt-6">
              Choose files <ArrowRight />
            </span>
          </div>
        </div>

        {/* Channels + recent uploads */}
        <div className="space-y-4">
          {CHANNELS.map((c, i) => (
            <div key={c.index} className="card card-hover enter flex gap-4 p-5" style={stagger(4 + i)}>
              <span className="grid h-6 min-w-6 place-items-center rounded-md bg-brand-soft px-1 text-[10.5px] font-bold text-brand-ink">{c.index}</span>
              <div>
                <div className="font-display text-[15px] font-semibold text-ink">{c.title}</div>
                <p className="mt-0.5 text-[13px] text-muted">{c.body}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {error && <p className="animate-fade-in rounded-xl border border-crit/15 bg-crit-soft px-4 py-3 text-sm text-crit">{error}</p>}

      {results.length > 0 && (
        <section className="card animate-fade-up overflow-hidden">
          <div className="border-b border-line px-5 py-3">
            <span className="eyebrow text-info">Just uploaded</span>
          </div>
          <ul className="divide-y divide-line-soft">
            {results.map((r, i) => (
              <li key={`${r.filename}-${i}`} className="enter flex items-center gap-3 px-5 py-2.5 text-sm" style={stagger(Math.min(i, 8))}>
                <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] ${r.error ? "bg-crit-soft text-crit" : "bg-good-soft text-good"}`}>{r.error ? "✕" : "✓"}</span>
                <span className="font-medium text-ink">{r.filename}</span>
                <span className="truncate text-muted">
                  {r.error ?? `accepted · intake workflow ${r.workflowId}`}
                  {r.duplicateOf?.length ? ` · identical file already received ${r.duplicateOf.length}×` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card enter overflow-hidden" style={stagger(7)}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[17px] font-semibold text-ink">Recent documents</h2>
            <p className="text-[13px] text-muted">Refreshes every few seconds while files are processed.</p>
          </div>
          <Segmented
            label="Filter documents"
            value={filter}
            onChange={setFilter}
            options={[
              { key: "ALL", label: "All" },
              { key: "NEEDS_TRIAGE", label: "Needs triage" },
            ]}
          />
        </div>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[880px] text-sm">
            <thead className="border-b border-line bg-surface">
              <tr>
                <th className="th pl-5 pr-2">File</th>
                <th className="th px-2">Type</th>
                <th className="th px-2">PO</th>
                <th className="th px-2">Status</th>
                <th className="th px-2">Extractor</th>
                <th className="th px-2">Source</th>
                <th className="th pl-2 pr-5 text-right">Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {docs === null && <SkeletonRows cols={7} />}
              {docs?.map((d, idx) => (
                <tr key={d.id} className="row enter align-top" style={stagger(Math.min(idx, 12))}>
                  <td className="max-w-[280px] py-3 pl-5 pr-2">
                    <a href={apiUrl(`/api/v1/documents/${d.id}/file`)} target="_blank" rel="noreferrer" className="block truncate font-medium text-ink transition-colors hover:text-brand-ink">
                      {d.original_filename}
                    </a>
                    {d.error && <div className="mt-0.5 text-[12px] text-crit">{d.error}</div>}
                  </td>
                  <td className="px-2 py-3">
                    {d.doc_type === "UNKNOWN" ? <span className="text-muted">Unknown</span> : <span className="font-medium text-ink">{d.doc_type}</span>}
                    {d.classification && (
                      <div className="text-[11.5px] text-muted">
                        {d.classification.method} · {(d.classification.confidence * 100).toFixed(0)}%
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-3 font-mono text-[12.5px]">{d.po_number ?? "—"}</td>
                  <td className="px-2 py-3">
                    <DocStatusBadge status={d.status} />
                    {d.handwriting_detected && <div className="mt-1 text-[11.5px] font-medium text-sky-700">Handwriting</div>}
                  </td>
                  <td className="px-2 py-3 text-[12.5px] text-ink-2">
                    {d.extractor ?? "—"}
                    {d.extraction_confidence && <div className="text-muted">{(Number(d.extraction_confidence) * 100).toFixed(0)}% confidence</div>}
                  </td>
                  <td className="px-2 py-3">
                    <span className="rounded-md bg-chip px-2 py-0.5 text-[12px] text-ink-2">{d.source}</span>
                  </td>
                  <td className="whitespace-nowrap py-3 pl-2 pr-5 text-right text-[12.5px] text-muted">{when(d.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {docs?.length === 0 && (
            <EmptyState
              title={filter === "NEEDS_TRIAGE" ? "Nothing needs triage" : "No documents yet"}
              body={filter === "NEEDS_TRIAGE" ? "Every document was classified and matched to a PO." : "Drop an invoice and its bill of lading above to get started."}
            />
          )}
        </div>
      </section>
    </div>
  );
}
