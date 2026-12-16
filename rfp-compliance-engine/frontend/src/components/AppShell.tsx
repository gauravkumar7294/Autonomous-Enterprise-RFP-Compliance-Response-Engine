"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, demoChosen, isDemo, onDemoChange, setDemoChoice } from "@/lib/api";
import { PUBLIC_PATHS, STANDALONE_PATHS, useAuth } from "@/lib/auth";
import { LOGIN_REQUIRED } from "@/lib/authMode";
import { Copilot } from "./Copilot";
import { IconBook, IconChart, IconExternal, IconGlobe, IconGrid, IconLibrary, IconSettings, IconShield, IconSparkles } from "./icons";
import { Avatar, cx, Skeleton } from "./ui";

type NavItem = { href: string; label: string; icon: typeof IconGrid; match: (p: string) => boolean; badge?: "trust" };
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Respond",
    items: [
      { href: "/", label: "Questionnaires", icon: IconGrid, match: (p) => p === "/" || p.startsWith("/rfps") },
      { href: "/library", label: "Answer library", icon: IconLibrary, match: (p) => p.startsWith("/library") },
      { href: "/knowledge", label: "Knowledge base", icon: IconBook, match: (p) => p.startsWith("/knowledge") },
    ],
  },
  {
    label: "Trust",
    items: [{ href: "/trust", label: "Trust Center", icon: IconGlobe, match: (p) => p === "/trust", badge: "trust" }],
  },
  {
    label: "Insights",
    items: [
      { href: "/analytics", label: "Analytics", icon: IconChart, match: (p) => p.startsWith("/analytics") },
      { href: "/settings", label: "Settings", icon: IconSettings, match: (p) => p.startsWith("/settings") },
    ],
  },
];
const NAV = NAV_GROUPS.flatMap((g) => g.items);

const ROLE_LABEL = { ADMIN: "Admin", REVIEWER: "Reviewer", VIEWER: "Viewer" } as const;

function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  if (!user) return null;
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-paper-2">
        <Avatar name={user.name} size={30} />
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-medium text-ink">{user.name}</p>
          <p className="truncate text-[11px] text-slate-500">{ROLE_LABEL[user.role]}</p>
        </div>
      </button>
      {open && (
        <div className="absolute bottom-full left-0 mb-2 w-full rounded-xl border border-slate-200 bg-white p-1 shadow-pop animate-fade-in">
          <p className="truncate px-3 py-2 text-xs text-slate-500">{user.email}</p>
          <Link href="/settings" onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
            Settings
          </Link>
          {LOGIN_REQUIRED && (
            <button onClick={logout} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-rose-600 hover:bg-rose-50">
              Sign out
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { user, loading } = useAuth();
  const [demo, setDemo] = useState(false);
  const [copilot, setCopilot] = useState(false);
  const [pendingTrust, setPendingTrust] = useState(0);

  // Badge for buyers waiting on Trust Center access (admins act on these).
  useEffect(() => {
    if (!user || STANDALONE_PATHS.includes(path) || PUBLIC_PATHS.includes(path)) return;
    api<{ stats: { pending: number } }>("/trust/admin").then((r) => setPendingTrust(r.stats.pending), () => {});
  }, [user, path]);

  useEffect(() => {
    setDemo(isDemo());
    return onDemoChange(setDemo);
  }, []);

  // ⌘J / Ctrl+J opens the copilot anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setCopilot((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function reset() {
    const { resetDemo } = await import("@/lib/mockApi");
    resetDemo();
    window.location.reload();
  }

  if (STANDALONE_PATHS.includes(path)) return <>{children}</>;
  if (PUBLIC_PATHS.includes(path)) return LOGIN_REQUIRED ? <>{children}</> : null;
  if (loading || !user)
    return (
      <div className="grid min-h-screen place-items-center">
        <div className="flex items-center gap-3 text-sm text-slate-500">
          <span className="grid h-9 w-9 animate-pulse place-items-center rounded-lg bg-brand-600 text-white">
            <IconShield width={18} height={18} />
          </span>
          <Skeleton className="h-3 w-32" />
        </div>
      </div>
    );

  return (
    <div className="flex min-h-screen">
      {/* Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col overflow-hidden border-r border-hairline bg-[#fbf9f5] text-ink-2 lg:flex">
        <div className="relative flex h-16 items-center gap-2.5 px-5">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-ink text-white shadow-sm">
            <IconShield width={18} height={18} />
          </span>
          <div className="leading-tight">
            <p className="font-display text-[16px] font-bold text-ink">RFP Engine</p>
            <p className="text-[11px] text-slate-500">Response & Trust platform</p>
          </div>
        </div>

        <nav className="relative flex-1 space-y-5 overflow-y-auto px-3 py-4 scroll-thin">
          {NAV_GROUPS.map((g) => (
            <div key={g.label} className="space-y-0.5">
              <p className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-slate-400">{g.label}</p>
              {g.items.map(({ href, label, icon: Icon, match, badge }) => {
                const active = match(path);
                return (
                  <Link
                    key={href}
                    href={href}
                    className={cx(
                      "group relative flex items-center gap-2.5 rounded-full px-3 py-2 text-sm font-medium transition-all",
                      active ? "bg-ink text-white shadow-sm" : "text-ink-2/80 hover:bg-paper-2 hover:text-ink",
                    )}
                  >
                                        <Icon className={active ? "text-white" : "text-slate-400 group-hover:text-ink"} />
                    {label}
                    {badge === "trust" && pendingTrust > 0 && (
                      <span className="ml-auto rounded-full bg-peach px-1.5 text-[10.5px] font-semibold text-orange-800 ring-1 ring-orange-200">{pendingTrust}</span>
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
          <div className="space-y-0.5">
            <p className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-slate-400">AI</p>
            <button
              onClick={() => setCopilot(true)}
              className="flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-sm font-medium text-ink-2/80 transition-colors hover:bg-paper-2 hover:text-ink"
            >
              <IconSparkles className="text-rose-500" />
              Copilot
              <kbd className="ml-auto rounded border border-hairline bg-white px-1 text-[10px] font-medium text-slate-400">⌘J</kbd>
            </button>
            <a href="/trust-center" target="_blank" rel="noreferrer" className="flex items-center gap-2.5 rounded-full px-3 py-2 text-sm font-medium text-ink-2/80 transition-colors hover:bg-paper-2 hover:text-ink">
              <IconExternal className="text-slate-400" />
              Public Trust page
            </a>
          </div>
        </nav>

        <div className="bg-wash relative m-3 overflow-hidden rounded-2xl border border-hairline p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink">
            <IconSparkles className="text-rose-500" /> Grounded answers only
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-2/70">
            Every draft cites approved, unexpired sources. Rows below 75% confidence go to a human reviewer.
          </p>
        </div>

        <div className="relative border-t border-hairline p-2">
          <UserMenu />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        {/* Top bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center gap-4 border-b border-hairline bg-paper/75 px-4 backdrop-blur-xl sm:px-8">
          <Link href="/" className="flex items-center gap-2 lg:hidden">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-600 text-white">
              <IconShield width={15} height={15} />
            </span>
          </Link>
          <nav className="flex gap-1 overflow-x-auto lg:hidden">
            {NAV.map(({ href, label, match }) => (
              <Link key={href} href={href} className={cx("shrink-0 rounded-full px-2.5 py-1 text-xs font-medium", match(path) ? "bg-ink text-white" : "text-slate-600")}>
                {label}
              </Link>
            ))}
          </nav>
          <button
            onClick={() => setCopilot(true)}
            className="group hidden h-10 max-w-md flex-1 items-center gap-2 rounded-full border border-hairline bg-white px-4 text-left text-sm text-slate-400 shadow-sm transition-colors hover:border-slate-300 md:flex"
          >
            <IconSparkles className="text-rose-500" />
            <span className="flex-1">Ask the Copilot about your security posture…</span>
            <kbd className="rounded border border-slate-200 bg-white px-1.5 text-[10px] font-medium text-slate-400">⌘J</kbd>
          </button>
          <div className="ml-auto flex items-center gap-3">
            {!demo && (
              <button onClick={() => setDemoChoice(true)} className="hidden items-center gap-1.5 rounded-full border border-hairline bg-white px-3 py-1.5 text-xs font-medium text-ink-2 hover:border-ink sm:inline-flex">
                <IconSparkles width={12} height={12} className="text-rose-500" /> Load demo data
              </button>
            )}
            {demo && (
              <span className="hidden items-center gap-2 rounded-full border border-amber-200 bg-amber-50 py-1 pl-2.5 pr-1 text-xs font-medium text-amber-800 sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                {demoChosen() ? "Demo data" : "Demo data · API offline"}
                {demoChosen() && (
                  <button onClick={() => setDemoChoice(false)} className="rounded-full bg-white px-2 py-0.5 text-[11px] text-amber-700 ring-1 ring-amber-200 hover:bg-amber-100">
                    Use live data
                  </button>
                )}
                <button onClick={() => void reset()} className="rounded-full bg-white px-2 py-0.5 text-[11px] text-amber-700 ring-1 ring-amber-200 hover:bg-amber-100">
                  Reset
                </button>
              </span>
            )}
            <button
              onClick={() => setCopilot(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-sm font-medium text-white shadow-sm md:hidden"
            >
              <IconSparkles /> Ask AI
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-8 sm:px-8 lg:py-10">{children}</main>
      </div>

      <Copilot open={copilot} onClose={() => setCopilot(false)} />
    </div>
  );
}
