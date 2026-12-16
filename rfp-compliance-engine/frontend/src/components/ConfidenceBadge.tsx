import type { ReviewStatus } from "@/lib/api";
import { cx } from "./ui";

/** Confidence as a small meter + number. Tone follows the 0.75 SME threshold. */
export function ConfidenceBadge({ score, showBar = false }: { score: number | null; showBar?: boolean }) {
  if (score == null) return <span className="text-xs text-slate-400">—</span>;
  const pct = Math.round(score * 100);
  const tone = score >= 0.75 ? "text-emerald-700" : score >= 0.4 ? "text-amber-700" : "text-rose-700";
  const bar = score >= 0.75 ? "bg-emerald-500" : score >= 0.4 ? "bg-amber-500" : "bg-rose-500";
  return (
    <span className={cx("inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums", tone)} title={`Confidence ${pct}%`}>
      {showBar && (
        <span className="h-1.5 w-10 overflow-hidden rounded-full bg-slate-100">
          <span className={cx("block h-full rounded-full", bar)} style={{ width: `${pct}%` }} />
        </span>
      )}
      {pct}%
    </span>
  );
}

const STATUS_STYLES: Record<ReviewStatus, [string, string, string]> = {
  PENDING: ["Queued", "bg-slate-100 text-slate-600 ring-slate-200", "bg-slate-400"],
  DRAFTING: ["Drafting", "bg-sky-50 text-sky-700 ring-sky-200", "bg-sky-500 animate-pulse"],
  AUTO_APPROVED: ["Auto-approved", "bg-emerald-50 text-emerald-700 ring-emerald-200", "bg-emerald-500"],
  PENDING_SME: ["Needs review", "bg-amber-50 text-amber-800 ring-amber-200", "bg-amber-500"],
  APPROVED: ["Approved", "bg-emerald-50 text-emerald-800 ring-emerald-200", "bg-emerald-600"],
  EDITED: ["Edited", "bg-brand-50 text-brand-700 ring-brand-200", "bg-brand-500"],
  FAILED: ["Failed", "bg-rose-50 text-rose-700 ring-rose-200", "bg-rose-500"],
};

export function ReviewPill({ status }: { status: ReviewStatus }) {
  const [label, cls, dot] = STATUS_STYLES[status] ?? [status, "bg-slate-100 ring-slate-200", "bg-slate-400"];
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", cls)}>
      <span className={cx("h-1.5 w-1.5 rounded-full", dot)} />
      {label}
    </span>
  );
}

const PROJECT_STYLES: Record<string, [string, string, string]> = {
  PARSING: ["Parsing", "bg-sky-50 text-sky-700 ring-sky-200", "bg-sky-500 animate-pulse"],
  DRAFTING: ["Drafting", "bg-sky-50 text-sky-700 ring-sky-200", "bg-sky-500 animate-pulse"],
  EXPORTING: ["Exporting", "bg-sky-50 text-sky-700 ring-sky-200", "bg-sky-500 animate-pulse"],
  IN_REVIEW: ["In review", "bg-amber-50 text-amber-800 ring-amber-200", "bg-amber-500"],
  COMPLETED: ["Completed", "bg-emerald-50 text-emerald-700 ring-emerald-200", "bg-emerald-500"],
  FAILED: ["Failed", "bg-rose-50 text-rose-700 ring-rose-200", "bg-rose-500"],
};

export function ProjectStatus({ status }: { status: string }) {
  const [label, cls, dot] = PROJECT_STYLES[status] ?? [status.replace("_", " "), "bg-slate-100 text-slate-600 ring-slate-200", "bg-slate-400"];
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", cls)}>
      <span className={cx("h-1.5 w-1.5 rounded-full", dot)} />
      {label}
    </span>
  );
}
