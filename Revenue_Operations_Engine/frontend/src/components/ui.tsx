import Link from "next/link";
import type { ReactNode } from "react";
import { STATUS_LABEL, TIER_LABEL } from "@/lib/format";
import type { LeadStatus, Tier } from "@/lib/types";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export function Band({ children, tone = "white", className, id }: { children: ReactNode; tone?: "white" | "wash" | "surface" | "teal" | "peach"; className?: string; id?: string }) {
  const bg = { white: "bg-white", wash: "wash", surface: "bg-surface", teal: "bg-teal text-white", peach: "bg-peach-soft" }[tone];
  return (
    <section id={id} className={cx(bg, "px-4 py-14 sm:px-8 md:py-20", className)}>
      <div className="mx-auto max-w-[1240px]">{children}</div>
    </section>
  );
}

export function Eyebrow({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return <span className={cx("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[13px] font-medium", dark ? "border-white/20 text-white/80" : "border-line bg-white text-body")}>{children}</span>;
}

export function SectionHead({ eyebrow, title, sub, dark, center }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; dark?: boolean; center?: boolean }) {
  return (
    <div className={cx("mb-10 max-w-3xl", center && "mx-auto text-center")}>
      {eyebrow && <Eyebrow dark={dark}>{eyebrow}</Eyebrow>}
      <h2 className={cx("mt-4 text-[32px] font-semibold leading-[1.08] md:text-[44px]", dark ? "text-white" : "text-ink")}>{title}</h2>
      {sub && <p className={cx("mt-4 text-[17px] leading-relaxed", dark ? "text-white/70" : "text-body")}>{sub}</p>}
    </div>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-[20px] border border-line bg-white p-6 shadow-card", className)}>{children}</div>;
}

export function Btn({ children, href, onClick, kind = "primary", type = "button", disabled, className }: {
  children: ReactNode; href?: string; onClick?: () => void; kind?: "primary" | "ghost" | "dark" | "danger"; type?: "button" | "submit"; disabled?: boolean; className?: string;
}) {
  const cls = cx(
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-5 text-[15px] font-semibold transition-colors disabled:opacity-50",
    kind === "primary" && "bg-peach text-black hover:bg-[#e9b34f]",
    kind === "ghost" && "border border-line bg-white text-ink hover:border-ink",
    kind === "dark" && "bg-teal text-white hover:bg-teal-2",
    kind === "danger" && "border border-hot/40 bg-white text-hot hover:bg-hot/5",
    className,
  );
  if (href) return <Link href={href} className={cls}>{children}</Link>;
  return <button type={type} onClick={onClick} disabled={disabled} className={cls}>{children}</button>;
}

export function TierPill({ tier }: { tier: Tier | null }) {
  if (!tier) return null;
  const c = { TIER_1_HOT: "bg-[#fde8e8] text-hot", TIER_2_WARM: "bg-peach-soft text-warm", TIER_3_NURTURE: "bg-surface text-mute border border-line" }[tier];
  return <span className={cx("inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-semibold", c)}>{TIER_LABEL[tier]}</span>;
}

export function StatusPill({ status }: { status: LeadStatus }) {
  const c: Partial<Record<LeadStatus, string>> = {
    MEETING_BOOKED: "bg-[#e6f4ea] text-good", NEEDS_HUMAN_REVIEW: "bg-[#fff4d6] text-[#9a6b00]", UNSUBSCRIBED: "bg-[#fde8e8] text-hot",
    IN_SEQUENCE: "bg-lav text-lav-ink", CONTACTED: "bg-lav text-lav-ink", ENGAGED: "bg-[#e3eee8] text-teal-2",
  };
  return <span className={cx("inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-medium", c[status] ?? "bg-surface text-body border border-line")}>{STATUS_LABEL[status]}</span>;
}

export function Stat({ value, label, note, dark }: { value: ReactNode; label: string; note?: string; dark?: boolean }) {
  return (
    <div>
      <div className={cx("font-display text-[44px] font-semibold leading-none tracking-tight md:text-[56px]", dark ? "text-white" : "text-ink")}>{value}</div>
      <div className={cx("mt-2 text-[15px] font-medium", dark ? "text-white/90" : "text-ink")}>{label}</div>
      {note && <div className={cx("mt-1 text-[13px]", dark ? "text-white/60" : "text-mute")}>{note}</div>}
    </div>
  );
}

export function Faq({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <div className="divide-y divide-line rounded-[20px] border border-line bg-white">
      {items.map(([q, a]) => (
        <details key={q} className="group px-6 py-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold">
            {q}<span className="grid size-8 flex-none place-items-center rounded-full border border-line text-lg transition-transform group-open:rotate-45">+</span>
          </summary>
          <div className="mt-3 max-w-3xl text-[15px] leading-relaxed text-body">{a}</div>
        </details>
      ))}
    </div>
  );
}

export function PageHero({ eyebrow, title, sub, children, aside }: { eyebrow: string; title: ReactNode; sub: ReactNode; children?: ReactNode; aside?: ReactNode }) {
  return (
    <Band tone="wash" className="pt-12 md:pt-16">
      <div className={cx("grid items-center gap-10", !!aside && "lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]")}>
        <div>
          <Eyebrow>{eyebrow}</Eyebrow>
          <h1 className="mt-5 text-[40px] font-semibold leading-[1.04] md:text-[60px]">{title}</h1>
          <p className="mt-5 max-w-2xl text-[18px] leading-relaxed text-body">{sub}</p>
          {children && <div className="mt-8 flex flex-wrap gap-3">{children}</div>}
        </div>
        {aside}
      </div>
    </Band>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-[20px] border border-dashed border-line bg-surface px-6 py-12 text-center text-body">{children}</div>;
}

export function CtaBand({ title, sub, children }: { title: ReactNode; sub: ReactNode; children: ReactNode }) {
  return (
    <Band tone="teal" className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute -right-32 -top-32 size-[420px] rounded-full bg-peach/20 blur-3xl" />
      <div className="relative grid items-center gap-8 md:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <h2 className="text-[32px] font-semibold leading-tight text-white md:text-[44px]">{title}</h2>
          <p className="mt-3 max-w-2xl text-[17px] text-white/70">{sub}</p>
        </div>
        <div className="flex flex-wrap gap-3">{children}</div>
      </div>
    </Band>
  );
}
