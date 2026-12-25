"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/* Small shared primitives: icons, eyebrow labels, card headings, a segmented control with a sliding
 * indicator, and skeleton placeholders. Styling lives in globals.css (.card, .seg, .btn …). */

export function ArrowRight({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={`btn-arrow h-3.5 w-3.5 ${className}`}>
      <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ChevronLeft({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={`h-3.5 w-3.5 ${className}`}>
      <path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SearchIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={`h-4 w-4 ${className}`}>
      <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function UploadIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className={className}>
      <path d="M12 15V4m0 0-4 4m4-4 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function DocIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={className}>
      <path d="M9.4 1.5H4.2a1.2 1.2 0 0 0-1.2 1.2v10.6a1.2 1.2 0 0 0 1.2 1.2h7.6a1.2 1.2 0 0 0 1.2-1.2V5.1L9.4 1.5Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M9.2 1.6v3.1a.6.6 0 0 0 .6.6H13" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

const TONES = {
  brand: { chip: "bg-brand text-deep", text: "text-brand-ink" },
  info: { chip: "bg-info text-white", text: "text-info" },
  deep: { chip: "bg-deep text-white", text: "text-deep" },
} as const;

/** "01 · LABEL" — the numbered eyebrow that introduces a section. */
export function Eyebrow({ index, tone = "brand", children }: { index?: string; tone?: keyof typeof TONES; children: React.ReactNode }) {
  const t = TONES[tone];
  return (
    <span className={`eyebrow ${t.text}`}>
      {index && <span className={`grid h-5 min-w-5 place-items-center rounded-md px-1 text-[10px] font-bold tracking-normal ${t.chip}`}>{index}</span>}
      {children}
    </span>
  );
}

/** Card header: eyebrow + title on the left, anything on the right. */
export function CardHeading({
  index,
  tone,
  eyebrow,
  title,
  subtitle,
  right,
}: {
  index?: string;
  tone?: keyof typeof TONES;
  eyebrow?: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-5 pb-3 pt-5">
      <div className="min-w-0">
        {eyebrow && (
          <Eyebrow index={index} tone={tone}>
            {eyebrow}
          </Eyebrow>
        )}
        <h2 className={`${eyebrow ? "mt-2" : ""} text-[17px] font-semibold text-ink`}>{title}</h2>
        {subtitle && <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

export type SegOption<T extends string> = { key: T; label: React.ReactNode; disabled?: boolean; badge?: React.ReactNode };

/** Tabs with a white pill that glides to the active option. */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: SegOption<T>[]; value: T; onChange: (v: T) => void; label?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState<{ left: number; width: number } | null>(null);
  const [ready, setReady] = useState(false);

  const measure = useCallback(() => {
    const el = wrap.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(value)}"]`);
    if (el) setInd({ left: el.offsetLeft, width: el.offsetWidth });
  }, [value]);

  useLayoutEffect(measure, [measure, options.length]);

  useEffect(() => {
    // Enable the glide only after the first placement, so the pill doesn't slide in from 0 on load.
    const t = requestAnimationFrame(() => setReady(true));
    const ro = new ResizeObserver(measure);
    if (wrap.current) ro.observe(wrap.current);
    document.fonts?.ready.then(measure).catch(() => {});
    return () => {
      cancelAnimationFrame(t);
      ro.disconnect();
    };
  }, [measure]);

  return (
    <div ref={wrap} role="tablist" aria-label={label} className="seg">
      {ind && <span className="seg-indicator" style={{ transform: `translateX(${ind.left}px)`, width: ind.width, transitionDuration: ready ? undefined : "0s" }} />}
      {options.map((o) => (
        <button
          key={o.key}
          data-key={o.key}
          role="tab"
          aria-selected={o.key === value}
          disabled={o.disabled}
          onClick={() => onChange(o.key)}
          className={`seg-item ${o.key === value ? "is-active" : ""}`}
        >
          {o.label}
          {o.badge}
        </button>
      ))}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}

/** Placeholder rows for a table while its first page loads. */
export function SkeletonRows({ rows = 5, cols }: { rows?: number; cols: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r}>
          {Array.from({ length: cols }, (_, c) => (
            <td key={c} className={`py-4 ${c === 0 ? "pl-5 pr-2" : c === cols - 1 ? "pl-2 pr-5" : "px-2"}`}>
              <Skeleton className={`h-3.5 ${c === 0 ? "w-24" : c % 3 === 0 ? "w-28" : "w-16"} ${c >= cols - 4 && c !== 0 ? "ml-auto" : ""}`} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** Centered empty / error state inside a card. */
export function EmptyState({ title, body, tone = "muted" }: { title: string; body?: React.ReactNode; tone?: "muted" | "crit" }) {
  return (
    <div className="grid place-items-center px-6 py-14 text-center">
      <div className={`grid h-11 w-11 place-items-center rounded-2xl ${tone === "crit" ? "bg-crit-soft text-crit" : "bg-brand-soft text-brand-ink"}`}>
        <DocIcon className="h-5 w-5" />
      </div>
      <p className="mt-3 font-display text-[15px] font-semibold text-ink">{title}</p>
      {body && <p className="mt-1 max-w-sm text-[13px] text-muted">{body}</p>}
    </div>
  );
}
