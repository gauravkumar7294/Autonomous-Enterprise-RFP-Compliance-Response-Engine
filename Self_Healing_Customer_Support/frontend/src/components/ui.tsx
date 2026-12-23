import Link from "next/link";
import type { ReactNode } from "react";
import type { ApprovalStatus, Decision, Risk, Sentiment, TicketStatus } from "@/lib/api";
import { humanize } from "@/lib/format";

export type Tone = "neutral" | "good" | "warn" | "crit" | "info" | "accent" | "peach";

const TONE: Record<Tone, string> = {
  neutral: "bg-sunken text-ink-2 ring-line",
  good: "bg-good-soft text-good ring-good/20",
  warn: "bg-warn-soft text-warn ring-warn/20",
  crit: "bg-crit-soft text-crit ring-crit/20",
  info: "bg-info-soft text-info ring-info/20",
  accent: "bg-violet-soft text-violet-ink ring-violet/20",
  peach: "bg-peach-soft text-peach-ink ring-peach/40",
};

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONE[tone]}`}>
      {children}
    </span>
  );
}

/** "90% faster responses"-style pill: bold gradient figure + quiet label. */
export function StatPill({ value, label }: { value: ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1 text-[13px] shadow-card">
      <span className="text-gradient font-display font-bold">{value}</span>
      <span className="text-ink-2">{label}</span>
    </span>
  );
}

const AGENT_TONES = [
  "from-[#F7934C] to-[#E8703A]",
  "from-[#9B6BF0] to-[#7B4FD6]",
  "from-[#F06B95] to-[#E0457B]",
  "from-[#2BB59A] to-[#0E9277]",
  "from-[#4C8DF0] to-[#2563D9]",
  "from-[#F2B33D] to-[#D48A06]",
  "from-[#5A6B71] to-[#04252F]",
  "from-[#C266D9] to-[#9B3FB8]",
];
const AGENT_INK = ["text-[#C4561F]", "text-violet-ink", "text-[#B92D62]", "text-[#0B7A63]", "text-[#1D4FB8]", "text-[#9A6404]", "text-navy", "text-[#8A2FA6]"];

/** Numbered agent label: [01] TRIAGE AGENT */
export function AgentLabel({ number, name, size = "md" }: { number: string; name: string; size?: "sm" | "md" }) {
  const i = (Number(number) - 1) % AGENT_TONES.length;
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className={`grid place-items-center rounded-md bg-gradient-to-br font-semibold text-white ${AGENT_TONES[i]} ${size === "sm" ? "size-5 text-[10px]" : "size-7 text-xs"}`}
      >
        {number}
      </span>
      <span className={`font-semibold uppercase tracking-[0.12em] ${AGENT_INK[i]} ${size === "sm" ? "text-[10px]" : "text-xs"}`}>{name}</span>
    </span>
  );
}

const STATUS_TONE: Record<TicketStatus, Tone> = {
  OPEN: "neutral",
  DIAGNOSING: "info",
  DIAGNOSED: "neutral",
  AWAITING_APPROVAL: "warn",
  RESOLVED: "good",
  ESCALATED: "accent",
  FAILED: "crit",
};

export function StatusBadge({ status }: { status: TicketStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]}>
      {status === "DIAGNOSING" && <span className="size-1.5 animate-pulse-dot rounded-full bg-current" aria-hidden />}
      {humanize(status).toLowerCase()}
    </Badge>
  );
}

const APPROVAL_TONE: Record<ApprovalStatus, Tone> = {
  PENDING: "warn",
  APPROVED: "info",
  EXECUTED: "good",
  REJECTED: "neutral",
  FAILED: "crit",
  SUPERSEDED: "neutral",
};

export const ApprovalBadge = ({ status }: { status: ApprovalStatus }) => <Badge tone={APPROVAL_TONE[status]}>{status.toLowerCase()}</Badge>;

export const RiskBadge = ({ risk }: { risk: Risk }) => (
  <Badge tone={risk === "HIGH" ? "warn" : "good"} title={risk === "HIGH" ? "Writes to billing, CRM or credentials: a human must approve" : "May auto-execute"}>
    {risk} risk
  </Badge>
);

const PRIORITY_TONE: Record<string, Tone> = { P1: "crit", P2: "warn", P3: "info", P4: "neutral" };
export const PriorityBadge = ({ p }: { p: string }) => (
  <Badge tone={PRIORITY_TONE[p] ?? "neutral"} title="Priority set by the Triage Agent">
    {p}
  </Badge>
);

const SENTIMENT: Record<Sentiment, { icon: string; tone: Tone }> = {
  angry: { icon: "●", tone: "crit" },
  frustrated: { icon: "●", tone: "warn" },
  neutral: { icon: "●", tone: "neutral" },
  positive: { icon: "●", tone: "good" },
};
export const SentimentBadge = ({ s }: { s: Sentiment }) => (
  <Badge tone={SENTIMENT[s]?.tone ?? "neutral"} title="Sentiment from the Triage Agent">
    <span aria-hidden className="text-[8px]">
      {SENTIMENT[s]?.icon}
    </span>
    {s}
  </Badge>
);

export const ChurnBadge = ({ risk }: { risk: string }) =>
  risk === "low" ? null : (
    <Badge tone={risk === "high" ? "crit" : "warn"} title="Churn Risk Agent">
      churn {risk}
    </Badge>
  );

const DECISION: Record<Decision, { tone: Tone; label: string }> = {
  AUTO_EXECUTE: { tone: "good", label: "auto-executed" },
  AWAITING_APPROVAL: { tone: "warn", label: "needs approval" },
  BLOCKED: { tone: "crit", label: "blocked by guard" },
  NO_ACTION: { tone: "neutral", label: "no write" },
};

export const DecisionBadge = ({ decision }: { decision: Decision }) => <Badge tone={DECISION[decision].tone}>{DECISION[decision].label}</Badge>;

export function Card({
  title,
  actions,
  children,
  className = "",
  bodyClassName = "p-5",
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`rounded-[20px] border border-line bg-white shadow-card ${className}`}>
      {(title || actions) && (
        <header className="flex items-center gap-2 border-b border-line px-5 py-3">
          <h2 className="font-display text-[15px] font-semibold">{title}</h2>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">{actions}</div>
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

type Variant = "primary" | "secondary" | "danger" | "ghost" | "dark";
const VARIANT: Record<Variant, string> = {
  primary: "bg-peach text-black hover:bg-peach-strong disabled:bg-peach/50 disabled:text-black/50",
  secondary: "bg-white text-ink ring-1 ring-inset ring-ink hover:bg-sunken disabled:ring-line-strong disabled:text-muted",
  dark: "bg-navy text-white hover:bg-navy-2 disabled:bg-navy/50",
  danger: "bg-white text-crit ring-1 ring-inset ring-crit/30 hover:bg-crit-soft disabled:opacity-50",
  ghost: "text-ink-2 hover:bg-sunken disabled:text-muted",
};

export function Button({ children, variant = "secondary", className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed ${VARIANT[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function ButtonLink({ href, children, variant = "primary", className = "" }: { href: string; children: ReactNode; variant?: Variant; className?: string }) {
  return (
    <Link href={href} className={`inline-flex items-center justify-center gap-2 rounded-md px-5 py-3 text-[15px] font-medium transition-colors ${VARIANT[variant]} ${className}`}>
      {children}
    </Link>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="grid h-full place-items-center p-8 text-center text-sm text-muted">{children}</div>;
}

export function PageHeader({ eyebrow, title, accent, sub, children }: { eyebrow?: ReactNode; title: string; accent?: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end gap-6">
      <div className="min-w-0 flex-1">
        {eyebrow && <div className="mb-3">{eyebrow}</div>}
        <h1 className="font-display text-4xl font-medium leading-[1.05] tracking-tight text-ink md:text-[44px]">
          {title} {accent && <span className="text-gradient">{accent}</span>}
        </h1>
        {sub && <p className="mt-3 max-w-2xl text-[16px] leading-relaxed text-ink-2">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${checked ? "bg-navy" : "bg-line-strong"}`}
    >
      <span className={`absolute left-0 top-0.5 size-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-[22px]" : "translate-x-0.5"}`} />
    </button>
  );
}
