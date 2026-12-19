"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { CopilotProvider, SparkIcon, useCopilot } from "./Copilot";
import { ArrowRight } from "./ui";

const NAV = [
  { href: "/", label: "Reconciliation queue" },
  { href: "/intake", label: "Document intake" },
];

/** Three overlapping leaves (PO, bill of lading, invoice) closing into one checked match. */
export function Mark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="#013C4A" />
      <circle cx="12.5" cy="13" r="6.5" fill="#03D4CC" opacity=".95" />
      <circle cx="19.5" cy="13" r="6.5" fill="#03D4CC" opacity=".55" />
      <circle cx="16" cy="19" r="6.5" fill="#fff" opacity=".22" />
      <path d="m12.6 18.6 2.5 2.5 4.6-5" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <CopilotProvider>
      <Shell>{children}</Shell>
    </CopilotProvider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const copilot = useCopilot();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      {/* Announcement bar */}
      <div className="bg-deep text-[13px] text-white/90">
        <div className="mx-auto flex h-10 max-w-[1440px] items-center justify-center gap-2 px-6">
          <span className="rounded-sm bg-brand px-1.5 py-px text-[10.5px] font-bold uppercase tracking-wider text-deep">New</span>
          <span className="hidden sm:inline">The AP Copilot explains every exception and drafts the decision for you.</span>
          <span className="sm:hidden">Meet the AP Copilot.</span>
          <button onClick={() => copilot.open()} className="font-semibold text-brand underline-offset-4 hover:underline">
            Try it
          </button>
        </div>
      </div>

      <header
        className={`sticky top-0 z-30 border-b bg-white/95 backdrop-blur-md transition-[border-color,box-shadow] duration-300 ${
          scrolled ? "border-line shadow-[0_10px_30px_-24px_rgb(1_60_74/0.4)]" : "border-transparent"
        }`}
      >
        <div className="mx-auto flex h-[72px] max-w-[1440px] items-center gap-10 px-6">
          <Link href="/" className="flex items-center gap-2.5" aria-label="Clearmatch home">
            <Mark />
            <span className="text-[19px] font-bold tracking-tight text-deep">
              clear<span className="text-brand-ink">match</span>
            </span>
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            {NAV.map((n) => {
              const active = n.href === "/" ? pathname === "/" || pathname.startsWith("/audit") : pathname.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative px-3 py-2 text-[14.5px] font-medium transition-colors duration-300 ${active ? "text-deep" : "text-ink-2 hover:text-deep"}`}
                >
                  {n.label}
                  <span
                    className={`absolute inset-x-3 -bottom-[17px] h-[3px] bg-brand transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      active ? "opacity-100" : "scale-x-0 opacity-0"
                    }`}
                  />
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <button onClick={() => copilot.open()} className="btn btn-outline hidden sm:inline-flex">
              <SparkIcon className="h-4 w-4" />
              Ask Copilot
            </button>
            <Link href="/intake" className="btn btn-primary">
              Upload documents
              <ArrowRight />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-6 pb-20 pt-10">{children}</main>

      <Footer />
    </div>
  );
}

function Footer() {
  return (
    <footer className="band-dark">
      <div className="mx-auto grid max-w-[1440px] gap-10 px-6 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-2.5">
            <Mark />
            <span className="text-[19px] font-bold tracking-tight">
              clear<span className="text-brand">match</span>
            </span>
          </div>
          <p className="mt-4 max-w-sm font-serif text-[22px] leading-snug text-white/95">
            Pay what was <span className="italic text-brand">ordered and received</span>. Nothing more.
          </p>
        </div>
        <FooterCol title="Workspace" links={[["Reconciliation queue", "/"], ["Document intake", "/intake"]]} />
        <FooterCol title="How it works" items={["Vision extraction", "Deterministic 3-way match", "Durable Temporal workflows", "Human-in-the-loop review"]} />
        <FooterCol title="Trust" items={["Append-only audit trail", "Evidence boxed on every page", "Decisions stay with analysts", "Encrypted at rest and in transit"]} />
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-6 py-5 text-[12.5px] text-white/55">
          <span>© {new Date().getFullYear()} Clearmatch. Invoice reconciliation for logistics teams.</span>
          <span>Every decision is recorded in an append-only audit trail.</span>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({ title, links, items }: { title: string; links?: Array<[string, string]>; items?: string[] }) {
  return (
    <div>
      <div className="eyebrow text-brand">{title}</div>
      <ul className="mt-4 space-y-2.5 text-[14px] text-white/75">
        {links?.map(([label, href]) => (
          <li key={href}>
            <Link href={href} className="transition-colors hover:text-white">
              {label}
            </Link>
          </li>
        ))}
        {items?.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}
