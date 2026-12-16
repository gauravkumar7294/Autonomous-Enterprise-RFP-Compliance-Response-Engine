import type { ButtonHTMLAttributes, ReactNode } from "react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-[20px] border border-hairline bg-white shadow-card", className)}>{children}</div>;
}

export function CardHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-hairline/80 px-6 py-4">
      <div>
        <h2 className="font-display text-[15px] font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

type Variant = "primary" | "secondary" | "ghost" | "success" | "danger" | "accent";
const VARIANTS: Record<Variant, string> = {
  primary: "rounded-full bg-ink text-white shadow-sm hover:bg-ink-2 disabled:bg-slate-400",
  accent: "rounded-full bg-brand-600 text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700 disabled:bg-brand-300",
  secondary: "rounded-full border border-hairline bg-white text-ink shadow-sm hover:border-slate-300 hover:bg-paper",
  ghost: "rounded-full text-slate-600 hover:bg-paper-2 hover:text-ink",
  success: "rounded-full bg-emerald-700 text-white shadow-sm hover:bg-emerald-800 disabled:bg-emerald-300",
  danger: "rounded-full text-slate-500 hover:bg-rose-50 hover:text-rose-600",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" }) {
  return (
    <button
      {...props}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        size === "sm" ? "h-8 px-3 text-xs" : "h-10 px-4 text-sm",
        VARIANTS[variant],
        className,
      )}
    />
  );
}

/** Uppercase label with a square bullet. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-2", className)}>
      <span className="h-2 w-2 bg-brand-600" />
      {children}
    </span>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2">{eyebrow}</div>}
        <h1 className="font-display text-[32px] font-semibold leading-tight text-ink">{title}</h1>
        {description && <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-slate-600">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const TILE = {
  slate: { tile: "bg-white", icon: "bg-paper-2 text-ink-2" },
  brand: { tile: "bg-sky", icon: "bg-white text-brand-700" },
  good: { tile: "bg-mint", icon: "bg-white text-emerald-700" },
  warn: { tile: "bg-peach", icon: "bg-white text-orange-700" },
  lilac: { tile: "bg-lilac", icon: "bg-white text-violet-700" },
} as const;

export function StatCard({ label, value, hint, icon, tone = "slate" }: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode; tone?: keyof typeof TILE }) {
  const t = TILE[tone];
  return (
    <div className={cx("relative overflow-hidden rounded-[20px] border border-hairline p-5", t.tile)}>
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-2/80">{label}</p>
        {icon && <span className={cx("grid h-9 w-9 place-items-center rounded-full shadow-sm", t.icon)}>{icon}</span>}
      </div>
      <p className="font-display mt-4 text-[34px] font-semibold leading-none tabular-nums text-ink">{value}</p>
      {hint && <p className="mt-2 text-xs text-ink-2/70">{hint}</p>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} />;
}

export function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 grid h-12 w-12 place-items-center rounded-full bg-paper-2 text-ink-2">{icon}</div>
      <p className="text-sm font-medium text-slate-900">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-slate-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/**
 * Segmented progress meter. Segments carry status colors with a 2px surface gap,
 * and a legend sits beside it so identity never relies on color alone.
 */
export function SegmentBar({ segments, total, className }: { segments: { label: string; value: number; className: string }[]; total: number; className?: string }) {
  return (
    <div className={cx("flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-paper-2", className)} role="img" aria-label={segments.map((s) => `${s.label}: ${s.value}`).join(", ")}>
      {total > 0 &&
        segments
          .filter((s) => s.value > 0)
          .map((s) => (
            <div key={s.label} title={`${s.label}: ${s.value} of ${total}`} className={cx("h-full first:rounded-l-full last:rounded-r-full transition-all duration-500", s.className)} style={{ width: `${(s.value / total) * 100}%` }} />
          ))}
    </div>
  );
}

export function Avatar({ name, size = 24 }: { name: string; size?: number }) {
  const initials = name
    .split(/[\s.@]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
  const palette = ["bg-sky text-brand-800", "bg-mint text-emerald-800", "bg-lilac text-violet-800", "bg-peach text-orange-800", "bg-paper-2 text-ink-2"];
  const idx = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length;
  return (
    <span className={cx("inline-grid shrink-0 place-items-center rounded-full font-semibold", palette[idx])} style={{ width: size, height: size, fontSize: size * 0.4 }} title={name}>
      {initials}
    </span>
  );
}

export function relativeTime(iso: string) {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  const abs = Math.abs(diff);
  const fmt = (n: number, u: string) => `${n} ${u}${n === 1 ? "" : "s"}`;
  const out =
    abs < 60 ? "just now"
    : abs < 3600 ? fmt(Math.round(abs / 60), "min")
    : abs < 86400 ? fmt(Math.round(abs / 3600), "hour")
    : fmt(Math.round(abs / 86400), "day");
  if (out === "just now") return out;
  return diff >= 0 ? `${out} ago` : `in ${out}`;
}

/** Light, warm banner for the top of long pages. */
export function Hero({ eyebrow, title, description, actions, children }: { eyebrow?: ReactNode; title: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section className="bg-wash relative overflow-hidden rounded-[28px] border border-hairline px-6 py-9 sm:px-10 sm:py-12">
      <div className="bg-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(70%_80%_at_80%_10%,black,transparent)]" />
      <div className="relative flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-2xl">
          {eyebrow && <div className="mb-4"><Eyebrow>{eyebrow}</Eyebrow></div>}
          <h1 className="font-display text-[34px] font-semibold leading-[1.08] text-ink sm:text-[44px]">{title}</h1>
          {description && <p className="mt-4 text-[16px] leading-relaxed text-ink-2/80">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children && <div className="relative mt-9">{children}</div>}
    </section>
  );
}

/** Metric shown inside a Hero. */
export function HeroStat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/80 bg-white/70 p-4 shadow-sm backdrop-blur">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-2/70">{label}</p>
      <p className="font-display mt-2 text-[28px] font-semibold leading-none tabular-nums text-ink">{value}</p>
      {hint && <p className="mt-1.5 text-xs text-ink-2/60">{hint}</p>}
    </div>
  );
}

/** Heading that separates sections on long pages. */
export function SectionTitle({ title, description, action, id }: { title: ReactNode; description?: ReactNode; action?: ReactNode; id?: string }) {
  return (
    <div id={id} className="flex scroll-mt-24 flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="font-display text-[22px] font-semibold text-ink">{title}</h2>
        {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
      </div>
      {action}
    </div>
  );
}

/** A phrase circled with an outlined pill, for headlines. */
export function Circled({ children }: { children: ReactNode }) {
  return <span className="mx-1 inline-block rounded-full border-2 border-brand-600/70 px-3 leading-[1.15] text-brand-700">{children}</span>;
}

export function Pill({ children, tone = "slate", className }: { children: ReactNode; tone?: "slate" | "brand" | "good" | "warn" | "crit"; className?: string }) {
  const tones = {
    slate: "bg-slate-100 text-slate-700 ring-slate-200",
    brand: "bg-brand-50 text-brand-700 ring-brand-200",
    good: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    warn: "bg-amber-50 text-amber-800 ring-amber-200",
    crit: "bg-rose-50 text-rose-700 ring-rose-200",
  };
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", tones[tone], className)}>{children}</span>;
}

export const fmtMoney = (n: number | null | undefined) =>
  n == null ? "—" : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}k` : `$${n}`;
