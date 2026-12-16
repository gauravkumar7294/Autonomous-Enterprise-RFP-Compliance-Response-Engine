import type { ReactNode } from "react";
import { IconCheckCircle, IconShield } from "./icons";

/** Split layout for sign-in, first-run setup and password reset. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-slate-950 via-brand-950 to-brand-800 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-brand-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-10 h-80 w-80 rounded-full bg-fuchsia-500/10 blur-3xl" />
        <div className="relative flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 ring-1 ring-white/20">
            <IconShield width={18} height={18} />
          </span>
          <span className="text-base font-semibold">RFP Engine</span>
        </div>
        <div className="relative max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">Answer security questionnaires in hours, not weeks.</h2>
          <p className="mt-3 text-sm leading-relaxed text-brand-100/80">
            AI drafts every answer from your approved evidence, cites the exact passage, and routes anything uncertain to the right expert.
          </p>
          <ul className="mt-8 space-y-3 text-sm text-brand-50/90">
            {["Grounded answers with verifiable citations", "Expired policies never cited", "Original Excel template preserved on export", "Copilot, rewrites, risk insights and auto-tagging"].map((t) => (
              <li key={t} className="flex items-center gap-2.5">
                <IconCheckCircle className="shrink-0 text-emerald-300" /> {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-brand-200/60">Your data stays in your workspace. Every AI action is logged.</p>
      </div>
      <div className="flex items-center justify-center bg-white px-6 py-12">
        <div className="w-full max-w-sm animate-fade-in">
          <div className="mb-8 lg:hidden">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-600 text-white">
              <IconShield />
            </span>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
