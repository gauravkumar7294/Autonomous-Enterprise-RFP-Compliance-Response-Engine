"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { TicketComposer } from "./TicketComposer";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/inbox", label: "Inbox" },
  { href: "/agents", label: "Agents" },
  { href: "/incidents", label: "Incidents" },
  { href: "/knowledge", label: "Knowledge" },
  { href: "/audit", label: "Audit" },
  { href: "/policy", label: "Policy" },
];

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <span aria-hidden className="relative grid size-8 place-items-center rounded-[10px] bg-navy">
        <svg viewBox="0 0 24 24" className="size-5" fill="none">
          <defs>
            <linearGradient id="spark" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#F4BF96" />
              <stop offset="0.55" stopColor="#E0457B" />
              <stop offset="1" stopColor="#9B51E0" />
            </linearGradient>
          </defs>
          <path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z" fill="url(#spark)" />
          <circle cx="18.5" cy="18.5" r="2" fill="#F4BF96" />
        </svg>
      </span>
      <span className="font-display text-[19px] font-bold tracking-tight text-navy">
        support<span className="text-gradient">copilot</span>
      </span>
    </span>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [operator, setOperator] = useState<string | null>(null);
  const [online, setOnline] = useState<{ n: number; model: string } | null>(null);
  const [composing, setComposing] = useState(false);

  useEffect(() => {
    api.me().then((r) => setOperator(r.operator)).catch(() => setOperator(null));
    api
      .agents()
      .then((r) => {
        const diag = r.agents.find((a) => a.id === "diagnostic");
        setOnline({ n: r.agents.filter((a) => a.enabled).length, model: diag?.model ?? "" });
      })
      .catch(() => setOnline(null));
  }, [path]);

  return (
    <>
      <div className="flex h-9 shrink-0 items-center justify-center gap-2 bg-[#0b0b0c] text-[13px] text-white/85">
        <span className={`size-1.5 rounded-full ${online ? "animate-pulse-dot bg-peach" : "bg-white/30"}`} aria-hidden />
        {online ? (
          <>
            <span>
              {online.n} agents online · diagnosing with <span className="font-medium text-white">{online.model}</span>
            </span>
            <Link href="/agents" className="font-semibold text-peach hover:underline">
              Meet the fleet →
            </Link>
          </>
        ) : (
          <span>API offline: start the backend to bring the agents online</span>
        )}
      </div>
      <header className="sticky top-0 z-30 flex h-[68px] shrink-0 items-center gap-8 border-b border-line bg-white/90 px-6 backdrop-blur">
        <Link href="/" aria-label="Support Copilot home">
          <Logo />
        </Link>
        <nav className="flex flex-1 items-center justify-center gap-1 text-[15px]">
          {NAV.map((l) => {
            const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-lg px-3 py-1.5 transition-colors ${active ? "bg-sunken font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>
        <div className="flex items-center gap-4">
          <span className="hidden text-sm text-muted xl:inline">{operator ? `Signed in as ${operator}` : ""}</span>
          <button
            onClick={() => setComposing(true)}
            className="inline-flex items-center gap-2 rounded-md bg-peach px-4 py-2.5 text-[15px] font-medium text-black transition-colors hover:bg-peach-strong"
          >
            Simulate ticket <span aria-hidden>→</span>
          </button>
        </div>
      </header>
      <main className="min-h-0 flex-1">{children}</main>
      {composing && <TicketComposer onClose={() => setComposing(false)} onCreated={() => undefined} />}
    </>
  );
}
