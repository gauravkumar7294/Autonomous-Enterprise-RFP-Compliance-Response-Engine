"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { AuthLayout } from "@/components/AuthLayout";
import { inputCls } from "@/components/Dropzone";
import { IconSparkles } from "@/components/icons";
import { Avatar, Button, cx } from "@/components/ui";
import { api, isDemo, onDemoChange } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "@/lib/demoAccounts";

/** Show the demo-account picker in demo mode, or on a real backend seeded with `npm run seed:users`. */
const SHOW_DEMO_LOGINS = process.env.NEXT_PUBLIC_SHOW_DEMO_LOGINS === "1";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") || "/";
  const { user, login, setup } = useAuth();
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ needsSetup: boolean }>("/auth/setup-status").then((r) => setNeedsSetup(r.needsSetup), () => setNeedsSetup(false));
    setDemo(isDemo());
    return onDemoChange(setDemo);
  }, []);

  useEffect(() => {
    if (user) router.replace(next.startsWith("/") && !next.startsWith("//") ? next : "/");
  }, [user, next, router]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      if (needsSetup) await setup(String(f.get("name")), String(f.get("email")), String(f.get("password")));
      else await login(String(f.get("email")), String(f.get("password")));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function fill(email: string) {
    if (emailRef.current) emailRef.current.value = email;
    if (passwordRef.current) passwordRef.current.value = DEMO_PASSWORD;
    setError(null);
  }

  const showDemo = (demo || SHOW_DEMO_LOGINS) && !needsSetup;
  const resetDone = params.get("reset") === "1";

  return (
    <AuthLayout>
      <h1 className="text-2xl font-semibold tracking-tight">{needsSetup ? "Create your admin account" : "Sign in"}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {needsSetup ? "This is a new workspace. The first account becomes the administrator." : "Welcome back. Sign in to your workspace."}
      </p>

      {resetDone && <p className="mt-5 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Password updated. Sign in with your new password.</p>}

      {showDemo && (
        <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
            <IconSparkles width={13} height={13} className="text-amber-600" /> Demo accounts · password <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px] ring-1 ring-amber-200">{DEMO_PASSWORD}</code>
          </p>
          <div className="mt-2.5 grid gap-1.5">
            {DEMO_ACCOUNTS.map((a) => (
              <button key={a.email} type="button" onClick={() => fill(a.email)} className="flex items-center gap-2.5 rounded-lg bg-white px-2.5 py-2 text-left ring-1 ring-amber-100 transition-colors hover:ring-amber-300">
                <Avatar name={a.name} size={24} />
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-700">{a.email}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">{a.role}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-amber-800/80">Click an account to fill the form. Each role sees different controls.</p>
        </div>
      )}

      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        {needsSetup && (
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Full name</span>
            <input name="name" required autoComplete="name" className={inputCls} />
          </label>
        )}
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-slate-700">Work email</span>
          <input ref={emailRef} name="email" type="email" required autoComplete="email" className={inputCls} />
        </label>
        <label className="block space-y-1.5">
          <span className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-700">Password</span>
            {!needsSetup && (
              <Link href="/forgot-password" className="text-xs font-medium text-brand-600 hover:text-brand-700 hover:underline">
                Forgot password?
              </Link>
            )}
          </span>
          <input
            ref={passwordRef}
            name="password"
            type="password"
            required
            minLength={needsSetup ? 10 : 1}
            autoComplete={needsSetup ? "new-password" : "current-password"}
            className={inputCls}
          />
          {needsSetup && <span className="text-[11px] text-slate-500">At least 10 characters, with letters and numbers.</span>}
        </label>
        {error && <p className={cx("rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700")}>{error}</p>}
        <Button type="submit" variant="primary" disabled={busy || needsSetup === null} className="h-10 w-full">
          {busy ? "Please wait…" : needsSetup ? "Create account" : "Sign in"}
        </Button>
      </form>
    </AuthLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
