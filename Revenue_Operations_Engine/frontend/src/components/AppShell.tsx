"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { usePoll } from "@/lib/api";
import type { Health, HitlTask } from "@/lib/types";
import { Btn, cx } from "./ui";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/pipeline", label: "Pipeline" },
  { href: "/review", label: "Review queue" },
  { href: "/activity", label: "Activity" },
];

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5 font-display text-[19px] font-bold tracking-tight">
      <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="9" fill="#10302a" />
        <path d="M9 21.5 14 15l3.5 3.5L23 11" stroke="#f2c46d" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="23" cy="11" r="2.2" fill="#f2c46d" />
      </svg>
      RevOps Engine
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const health = usePoll<Health>("healthz", 8000);
  const tasks = usePoll<{ tasks: HitlTask[] }>("hitl/tasks?status=PENDING", 5000);
  const pending = tasks.data?.tasks.length ?? 0;
  const up = !!health.data && !health.error;

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-8">
          <Logo />
          <nav className="order-3 flex w-full gap-1 overflow-x-auto md:order-none md:w-auto" aria-label="Main">
            {NAV.map((n) => {
              const on = n.href === "/" ? path === "/" : path.startsWith(n.href);
              return (
                <Link key={n.href} href={n.href} className={cx("flex flex-none items-center gap-2 rounded-md px-3 py-2 text-[15px] font-medium", on ? "bg-surface text-ink" : "text-body hover:text-ink")}>
                  {n.label}
                  {n.href === "/review" && pending > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-hot px-1.5 text-[11px] font-bold text-white">{pending}</span>}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden items-center gap-2 text-[13px] text-body sm:flex">
              <span className={cx("size-2 rounded-full", up ? "bg-good" : "bg-hot")} />
              {up ? `Engine live · ${health.data!.llm === "heuristic" ? "offline AI" : health.data!.llm}` : "Engine offline"}
            </span>
            <Btn href="/leads/new">Add lead</Btn>
          </div>
        </div>
      </header>
      {!up && health.error && (
        <div className="border-b border-hot/30 bg-[#fde8e8] px-4 py-2 text-center text-[14px] text-hot">
          Can't reach the engine ({health.error}). Start it on port 8000, or set ENGINE_URL for this app.
        </div>
      )}
      <main>{children}</main>
      <footer className="border-t border-line bg-white px-4 py-12 sm:px-8">
        <div className="mx-auto grid max-w-[1240px] gap-8 md:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]">
          <div>
            <Logo />
            <p className="mt-3 max-w-sm text-[14px] text-body">AI agents that research every lead, write the first message, handle the reply and book the meeting, with a human in the loop for anything risky.</p>
          </div>
          {[
            ["Workspace", [["Overview", "/"], ["Pipeline", "/pipeline"], ["Review queue", "/review"], ["Activity", "/activity"]]],
            ["Leads", [["Add a lead", "/leads/new"], ["Import a CSV", "/leads/new#batch"], ["Hot leads", "/pipeline?tier=TIER_1_HOT"]]],
            ["Engine", [["Health check", "/api/engine/healthz"], ["n8n editor", "http://localhost:5678"]]],
          ].map(([h, links]) => (
            <div key={h as string}>
              <h4 className="text-[14px] font-semibold">{h as string}</h4>
              <ul className="mt-3 space-y-2 text-[14px] text-body">
                {(links as string[][]).map(([l, href]) => <li key={l}><a className="hover:text-ink" href={href}>{l}</a></li>)}
              </ul>
            </div>
          ))}
        </div>
        <div className="mx-auto mt-10 max-w-[1240px] border-t border-line pt-6 text-[13px] text-mute">RevOps Engine console · data shown is from the engine you're connected to.</div>
      </footer>
    </>
  );
}
