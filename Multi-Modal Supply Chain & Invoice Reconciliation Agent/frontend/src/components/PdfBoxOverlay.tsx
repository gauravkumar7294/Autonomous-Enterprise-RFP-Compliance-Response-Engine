"use client";

import { useEffect, useRef, useState } from "react";
import { apiUrl, type DocumentDetail } from "@/lib/api";
import { fieldAt, keyMatches } from "@/lib/format";

/**
 * Renders a document's page images with every grounded field drawn as a box. Boxes are stored
 * normalised (0..1 of the page), so they are positioned in percentages and stay aligned at any
 * zoom. Fields named in `highlight` are emphasised and the first one is scrolled into view.
 */
export function PdfBoxOverlay({
  doc,
  highlight,
  showAll,
  onHoverField,
}: {
  doc: DocumentDetail;
  highlight: string[];
  showAll: boolean;
  onHoverField?: (field: string | null) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const boxes = Object.entries(doc.bounding_boxes ?? {});
  const data = doc.raw_extraction?.data;
  const handwriting = data?.handwriting ?? [];

  useEffect(() => {
    if (!highlight.length) return;
    const el = container.current?.querySelector<HTMLElement>("[data-hl='1']");
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlight]);

  return (
    <div ref={container} className="space-y-4">
      {doc.pages.map((p) => {
        const pageBoxes = boxes.filter(([, b]) => b.page === p.page);
        return (
          <div key={p.page} className="relative overflow-hidden rounded-xl border border-line bg-white shadow-[0_1px_2px_rgb(4_37_47/0.04),0_20px_40px_-30px_rgb(4_37_47/0.35)]">
            <PageImage src={apiUrl(p.imageUrl)} alt={`${doc.doc_type} page ${p.page}`} width={p.width} height={p.height} />
            {pageBoxes.map(([key, b]) => {
              const hl = highlight.some((f) => keyMatches(key, f));
              if (!hl && !showAll) return null;
              const node = data ? fieldAt(data, key) : null;
              const lowConf = node?.confidence !== undefined && node.confidence < 0.85;
              const [x, y, w, h] = b.box;
              return (
                <div
                  key={key}
                  data-hl={hl ? "1" : undefined}
                  onMouseEnter={() => onHoverField?.(key)}
                  onMouseLeave={() => onHoverField?.(null)}
                  title={`${key}: ${node?.value ?? "—"}${node?.confidence !== undefined ? ` · confidence ${(node.confidence * 100).toFixed(0)}%` : ""} · ${b.source.replace("_", " ")}`}
                  className={`absolute rounded-[3px] transition-[background-color,box-shadow] duration-300 ease-out ${
                    hl
                      ? "z-10 bg-crit/15 ring-2 ring-crit shadow-[0_0_0_6px_rgb(210_58_82/0.12)]"
                      : lowConf
                        ? "bg-warn/10 ring-1 ring-warn/70 hover:bg-warn/20"
                        : b.source === "vlm"
                          ? "bg-info/5 ring-1 ring-dashed ring-info/50 hover:bg-info/15"
                          : "bg-info/5 ring-1 ring-info/40 hover:bg-info/15"
                  }`}
                  style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${Math.max(w * 100, 0.4)}%`, height: `${Math.max(h * 100, 0.4)}%` }}
                />
              );
            })}
            {/* Handwriting the VLM transcribed: marked with a pen-blue outline and its reading. */}
            {showAll &&
              handwriting
                .filter((hw) => hw.page === p.page && hw.box && hw.box.length === 4)
                .map((hw, i) => {
                  const [x, y, w, h] = hw.box as [number, number, number, number];
                  // Handwriting boxes are stored normalised by grounding when they fit 0..1, else pixels.
                  const n = x <= 1 && y <= 1 && w <= 1 && h <= 1 ? [x, y, w, h] : [x / p.width, y / p.height, w / p.width, h / p.height];
                  return (
                    <div
                      key={`hw-${i}`}
                      title={`Handwriting (${hw.kind.toLowerCase().replace(/_/g, " ")}): “${hw.text}” → ${hw.interpretation}`}
                      className="absolute rounded-sm border-2 border-dashed border-sky-600/80 bg-sky-500/5"
                      style={{ left: `${n[0]! * 100}%`, top: `${n[1]! * 100}%`, width: `${n[2]! * 100}%`, height: `${n[3]! * 100}%` }}
                    />
                  );
                })}
            <span className="absolute right-2.5 top-2.5 rounded-full bg-deep/80 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur">
              Page {p.page}/{doc.pages.length}
              {!p.hasTextLayer ? " · scanned" : ""}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Page image that fades in once decoded, over a shimmer placeholder of the right aspect ratio. */
function PageImage({ src, alt, width, height }: { src: string; alt: string; width: number; height: number }) {
  const [loaded, setLoaded] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  // A cached image can finish before React attaches onLoad: check once on mount.
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth > 0) setLoaded(true);
  }, [src]);
  return (
    <div className={loaded ? "" : "skeleton rounded-none"} style={loaded ? undefined : { aspectRatio: `${width} / ${height}` }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- API-served PNG with its own cache headers */}
      <img
        ref={img}
        src={src}
        alt={alt}
        width={width}
        height={height}
        onLoad={() => setLoaded(true)}
        className={`block h-auto w-full select-none transition-opacity duration-500 ease-out ${loaded ? "opacity-100" : "absolute inset-0 opacity-0"}`}
        draggable={false}
      />
    </div>
  );
}
