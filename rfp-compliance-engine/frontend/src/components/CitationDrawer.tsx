"use client";
import { useEffect, useState } from "react";
import { api, type ChunkDetail, type Citation } from "@/lib/api";
import { IconBook, IconClock, IconQuote, IconX } from "./icons";
import { Skeleton } from "./ui";

/** Shows the exact knowledge-base chunk behind a citation, with the quoted span highlighted. */
export function CitationDrawer({ citation, onClose }: { citation: Citation | null; onClose: () => void }) {
  const [chunk, setChunk] = useState<ChunkDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setChunk(null);
    setError(null);
    if (!citation) return;
    api<ChunkDetail>(`/chunks/${citation.chunk_id}`).then(setChunk, (e: Error) => setError(e.message));
  }, [citation]);

  useEffect(() => {
    if (!citation) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [citation, onClose]);

  if (!citation) return null;

  const highlight = (text: string) => {
    const idx = text.toLowerCase().indexOf(citation.quote.toLowerCase().slice(0, 60));
    if (idx < 0) return text;
    const end = idx + citation.quote.length;
    return (
      <>
        {text.slice(0, idx)}
        <mark className="rounded bg-amber-100 px-0.5 text-slate-900 ring-1 ring-amber-200">{text.slice(idx, end)}</mark>
        {text.slice(end)}
      </>
    );
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/30 backdrop-blur-[2px] animate-fade-in" onClick={onClose}>
      <aside className="flex h-full w-full max-w-xl flex-col bg-white shadow-pop animate-slide-in" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Source passage">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
          <div className="flex gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
              <IconBook />
            </span>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Cited source</p>
              <h2 className="text-base font-semibold leading-snug">{citation.document}</h2>
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                {citation.section && <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">§ {citation.section}</span>}
                {citation.page && <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">Page {citation.page}</span>}
                {chunk && <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">v{chunk.version}</span>}
              </div>
            </div>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
            <IconX />
          </button>
        </div>

        <div className="scroll-thin flex-1 space-y-6 overflow-y-auto px-6 py-6">
          <div>
            <p className="mb-2 text-xs font-semibold text-slate-700">Quoted in the answer</p>
            <blockquote className="flex gap-2 rounded-xl border border-brand-100 bg-brand-50/50 px-4 py-3 text-sm leading-relaxed text-slate-800">
              <IconQuote className="mt-0.5 shrink-0 text-brand-400" />
              {citation.quote}
            </blockquote>
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold text-slate-700">Full retrieved passage</p>
            {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
            {!chunk && !error && (
              <div className="space-y-2">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-11/12" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            )}
            {chunk && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <p className="whitespace-pre-wrap text-sm leading-7 text-slate-700">{highlight(chunk.content)}</p>
              </div>
            )}
          </div>
        </div>

        {chunk && (
          <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-3 text-xs text-slate-500">
            <IconClock width={13} height={13} />
            {chunk.expires_at ? `Document valid until ${chunk.expires_at.slice(0, 10)}` : "Document has no expiry date"}
          </div>
        )}
      </aside>
    </div>
  );
}
