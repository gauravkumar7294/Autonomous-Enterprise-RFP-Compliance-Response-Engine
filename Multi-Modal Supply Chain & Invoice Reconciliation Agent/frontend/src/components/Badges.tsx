import type { Resolution, RunStatus, Severity } from "@/lib/api";

const RUN: Record<RunStatus, string> = {
  MATCHED: "bg-good-soft text-good ring-good/15",
  EXCEPTION: "bg-warn-soft text-warn ring-warn/20",
  RESOLVED: "bg-chip text-ink-2 ring-line",
};

const RESOLUTION: Record<Exclude<Resolution, null>, string> = {
  AUTO_APPROVED: "Auto-approved",
  APPROVED_FULL: "Approved in full",
  APPROVED_SHORT_PAY: "Short-paid",
  REJECTED: "Rejected",
};

export function RunStatusBadge({ status, resolution }: { status: RunStatus; resolution?: Resolution }) {
  const label = status === "EXCEPTION" ? "Needs review" : resolution ? RESOLUTION[resolution] : status === "MATCHED" ? "Matched" : "Resolved";
  const tone = resolution === "REJECTED" ? "bg-crit-soft text-crit ring-crit/15" : RUN[status];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium ring-1 ring-inset ${tone}`}>
      <span className={status === "EXCEPTION" ? "live-dot" : "h-1.5 w-1.5 rounded-full bg-current"} />
      {label}
    </span>
  );
}

const SEV: Record<Severity, string> = {
  BLOCKING: "bg-crit-soft text-crit ring-crit/15",
  WARNING: "bg-warn-soft text-warn ring-warn/20",
  INFO: "bg-chip text-muted ring-line",
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={`inline-flex rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] ring-1 ring-inset ${SEV[severity]}`}>
      {severity === "BLOCKING" ? "Blocking" : severity === "WARNING" ? "Warning" : "Info"}
    </span>
  );
}

export function DocStatusBadge({ status }: { status: string }) {
  const tone =
    status === "EXTRACTED"
      ? "bg-good-soft text-good ring-good/15"
      : status === "NEEDS_TRIAGE" || status === "FAILED"
        ? "bg-crit-soft text-crit ring-crit/15"
        : "bg-info-soft text-info ring-info/20";
  const working = !(status === "EXTRACTED" || status === "NEEDS_TRIAGE" || status === "FAILED");
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium ring-1 ring-inset ${tone}`}>
      <span className={working ? "live-dot" : "h-1.5 w-1.5 rounded-full bg-current"} />
      {status.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
    </span>
  );
}
