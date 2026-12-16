"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AuthLayout } from "@/components/AuthLayout";
import { inputCls } from "@/components/Dropzone";
import { IconChevronLeft, IconSparkles } from "@/components/icons";
import { Button, cx } from "@/components/ui";
import { postJson } from "@/lib/api";

interface ForgotResult {
  channel: string;
  destination: string | null;
  expires_in_minutes: number;
  resend_after_seconds: number;
  dev_code?: string;
}

const LENGTH = 6;
const CHANNEL_LABEL: Record<string, string> = { email: "email", sms: "text message", whatsapp: "WhatsApp message" };

/** Six single-digit boxes with paste, backspace and arrow-key support. */
function OtpInput({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length: LENGTH }, (_, i) => value[i] ?? "");

  function setAt(i: number, d: string) {
    const arr = digits.slice();
    arr[i] = d;
    onChange(arr.join("").slice(0, LENGTH));
  }

  return (
    <div className="flex justify-between gap-2" onPaste={(e) => {
      const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, LENGTH);
      if (!pasted) return;
      e.preventDefault();
      onChange(pasted);
      refs.current[Math.min(pasted.length, LENGTH - 1)]?.focus();
    }}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={d}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          maxLength={1}
          aria-label={`Digit ${i + 1}`}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "").slice(-1);
            setAt(i, v);
            if (v && i < LENGTH - 1) refs.current[i + 1]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digits[i] && i > 0) {
              setAt(i - 1, "");
              refs.current[i - 1]?.focus();
            } else if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus();
            else if (e.key === "ArrowRight" && i < LENGTH - 1) refs.current[i + 1]?.focus();
          }}
          className={cx(
            "h-12 w-full rounded-xl border text-center text-lg font-semibold tabular-nums shadow-sm transition-colors focus:outline-none focus:ring-4",
            d ? "border-brand-300 bg-brand-50/40 text-slate-900" : "border-slate-200 bg-white",
            "focus:border-brand-400 focus:ring-brand-100 disabled:opacity-50",
          )}
        />
      ))}
    </div>
  );
}

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<ForgotResult | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const r = await postJson<ForgotResult>("/auth/forgot-password", { email });
      setSent(r);
      setCode("");
      setCooldown(r.resend_after_seconds);
      setStep("code");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function reset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("confirm")) return setError("Passwords don't match");
    if (code.length !== LENGTH) return setError(`Enter the ${LENGTH}-digit code`);
    setBusy(true);
    setError(null);
    try {
      await postJson("/auth/reset-password", { email, code, password: f.get("password") });
      router.replace("/login?reset=1");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const via = CHANNEL_LABEL[sent?.channel ?? "email"] ?? sent?.channel;

  return (
    <AuthLayout>
      <Link href="/login" className="mb-6 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800">
        <IconChevronLeft width={14} height={14} /> Back to sign in
      </Link>

      {step === "email" ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
          <p className="mt-1 text-sm text-slate-500">Enter your work email and we&apos;ll send you a {LENGTH}-digit verification code.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendCode();
            }}
            className="mt-6 space-y-4"
          >
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Work email</span>
              <input type="email" required autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
            </label>
            {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
            <Button type="submit" variant="primary" disabled={busy} className="h-10 w-full">
              {busy ? "Sending…" : "Send code"}
            </Button>
          </form>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Check your {via}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {sent?.destination ? (
              <>
                We sent a {LENGTH}-digit code to <span className="font-medium text-slate-800">{sent.destination}</span>.
              </>
            ) : (
              <>If an account exists for <span className="font-medium text-slate-800">{email}</span>, we sent it a {LENGTH}-digit code.</>
            )}{" "}
            It expires in {sent?.expires_in_minutes ?? 10} minutes.
          </p>

          {sent?.dev_code && (
            <div className="mt-5 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-3 text-xs text-amber-900">
              <IconSparkles className="shrink-0 text-amber-600" />
              <span className="flex-1">
                <span className="font-semibold">Development mode:</span> no message was sent. Your code is{" "}
                <button type="button" onClick={() => setCode(sent.dev_code!)} className="rounded bg-white px-1.5 py-0.5 font-mono font-semibold tracking-widest ring-1 ring-amber-200 hover:ring-amber-400" title="Click to fill">
                  {sent.dev_code}
                </button>
              </span>
            </div>
          )}

          <form onSubmit={reset} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Verification code</span>
              <OtpInput value={code} onChange={setCode} disabled={busy} />
            </div>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">New password</span>
              <input name="password" type="password" required minLength={10} autoComplete="new-password" className={inputCls} />
              <span className="text-[11px] text-slate-500">At least 10 characters, with letters and numbers.</span>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Confirm new password</span>
              <input name="confirm" type="password" required minLength={10} autoComplete="new-password" className={inputCls} />
            </label>
            {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
            <Button type="submit" variant="primary" disabled={busy || code.length !== LENGTH} className="h-10 w-full">
              {busy ? "Updating…" : "Reset password"}
            </Button>
          </form>

          <div className="mt-5 flex items-center justify-between text-xs">
            <button type="button" onClick={() => { setStep("email"); setError(null); }} className="font-medium text-slate-500 hover:text-slate-800">
              Use a different email
            </button>
            <button type="button" onClick={() => void sendCode()} disabled={cooldown > 0 || busy} className="font-medium text-brand-600 hover:underline disabled:cursor-not-allowed disabled:text-slate-400 disabled:no-underline">
              {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
            </button>
          </div>
        </>
      )}
    </AuthLayout>
  );
}
