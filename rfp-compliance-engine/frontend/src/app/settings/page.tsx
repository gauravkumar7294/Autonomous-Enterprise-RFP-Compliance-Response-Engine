"use client";
import { useEffect, useMemo, useState } from "react";
import { inputCls, Modal } from "@/components/Dropzone";
import { IconBolt, IconCheckCircle, IconClock, IconGauge, IconPlus, IconRefresh, IconSparkles, IconUsers, IconGlobe, IconLock } from "@/components/icons";
import { Avatar, Button, Card, CardHeader, cx, PageHeader, Skeleton, StatCard, relativeTime } from "@/components/ui";
import { api, isDemo, postJson, type AiStatus, type AiUsage, type AutomationSettings, type Role, type UserRow } from "@/lib/api";
import { AutomationPipeline } from "@/components/sections/Extra";
import { AuditTab, IntegrationsTab } from "@/components/sections/SettingsMore";
import { useAuth } from "@/lib/auth";
import { LOGIN_REQUIRED } from "@/lib/authMode";

type Tab = "automation" | "integrations" | "team" | "ai" | "audit" | "account";

// ---------------------------------------------------------------- automation

const AUTOMATIONS: { key: keyof AutomationSettings & string; title: string; body: string }[] = [
  { key: "auto_redraft_on_kb_update", title: "Re-draft when the knowledge base changes", body: "When a new document finishes indexing, every answer still waiting on a reviewer is re-drafted against the new evidence." },
  { key: "auto_tag_documents", title: "Auto-summarize uploaded documents", body: "The AI reads each new document, writes a summary and suggests its type, version and validity dates." },
  { key: "auto_insights", title: "Generate insights when drafting finishes", body: "An executive summary, deal risks and knowledge gaps are written for every questionnaire automatically." },
  { key: "auto_capture_library", title: "Save approved answers to the library", body: "Every answer a reviewer approves or edits is saved to the answer library with an owner and a review date, so it can be reused." },
  { key: "auto_export_on_complete", title: "Export the workbook when review is complete", body: "Writes the completed .xlsx into the client's original template as soon as no answers await review." },
];

function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cx("relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50", on ? "bg-brand-600" : "bg-slate-300")}
    >
      <span className={cx("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", on ? "left-[22px]" : "left-0.5")} />
    </button>
  );
}

function AutomationTab({ isAdmin }: { isAdmin: boolean }) {
  const [s, setS] = useState<AutomationSettings | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api<AutomationSettings>("/settings").then(setS, () => setS(null));
  }, []);

  async function patch(p: Partial<AutomationSettings>) {
    if (!s) return;
    setS({ ...s, ...p });
    const next = await api<AutomationSettings>("/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) });
    setS(next);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  if (!s) return <Skeleton className="h-64 w-full" />;
  return (
    <Card>
      <CardHeader
        title="AI automation"
        subtitle={isAdmin ? "Choose what runs on its own. Every automated action is written to the audit log." : "Only admins can change automation settings."}
        action={saved && <span className="flex items-center gap-1 text-xs font-medium text-emerald-600"><IconCheckCircle width={14} height={14} /> Saved</span>}
      />
      <ul className="divide-y divide-slate-100">
        {AUTOMATIONS.map((a) => (
          <li key={a.key} className="flex items-start gap-4 px-5 py-4">
            <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600">
              <IconBolt />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900">{a.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{a.body}</p>
            </div>
            <Toggle on={Boolean(s[a.key])} disabled={!isAdmin} onChange={(v) => void patch({ [a.key]: v })} />
          </li>
        ))}
        <li className="flex items-start gap-4 px-5 py-4">
          <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-600">
            <IconClock />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900">Expiry watchdog</p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500">Runs daily at 08:00 and alerts the review channel about documents expiring soon. Set 0 to turn it off.</p>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input
              type="number"
              min={0}
              max={365}
              disabled={!isAdmin}
              defaultValue={s.expiry_alert_days}
              onBlur={(e) => Number(e.target.value) !== s.expiry_alert_days && void patch({ expiry_alert_days: Math.max(0, Math.min(365, Number(e.target.value) || 0)) })}
              className={cx(inputCls, "h-8 w-20 text-right")}
            />
            days
          </label>
        </li>
        <li className="flex items-center gap-4 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900">Library review interval</p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500">Library answers are flagged for re-review this many days after they were last confirmed.</p>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input
              type="number"
              min={30}
              max={730}
              disabled={!isAdmin}
              defaultValue={s.library_review_days}
              onBlur={(e) => Number(e.target.value) !== s.library_review_days && void patch({ library_review_days: Math.max(30, Math.min(730, Number(e.target.value) || 180)) })}
              className={cx(inputCls, "h-8 w-20 text-right")}
            />
            days
          </label>
        </li>
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------- team

const ROLES: { id: Role; label: string; body: string }[] = [
  { id: "ADMIN", label: "Admin", body: "Everything, including users, knowledge base and automation" },
  { id: "REVIEWER", label: "Reviewer", body: "Upload questionnaires, approve and edit answers, use AI tools" },
  { id: "VIEWER", label: "Viewer", body: "Read-only access and the Copilot" },
];

function TeamTab({ me }: { me: string }) {
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = () => api<UserRow[]>("/users").then(setUsers, (e: Error) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);

  async function update(u: UserRow, patch: Partial<Pick<UserRow, "role" | "active">>) {
    setError(null);
    try {
      await api(`/users/${u.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Drop empty optional fields (phone) so the API doesn't validate "".
    const f = Object.fromEntries([...new FormData(e.currentTarget)].filter(([, v]) => v !== ""));
    setError(null);
    try {
      await postJson("/users", f);
      setOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="Team & roles"
        subtitle="Role changes and deactivation sign the user out everywhere immediately."
        action={
          <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
            <IconPlus /> Add user
          </Button>
        }
      />
      {error && <p className="mx-5 mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-left text-[11px] font-medium uppercase tracking-wider text-slate-500">
            <th className="px-5 py-2.5 font-medium">User</th>
            <th className="px-3 py-2.5 font-medium">Role</th>
            <th className="px-3 py-2.5 font-medium">Last sign-in</th>
            <th className="px-5 py-2.5 text-right font-medium">Access</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {!users && (
            <tr>
              <td colSpan={4} className="px-5 py-4">
                <Skeleton className="h-5 w-full" />
              </td>
            </tr>
          )}
          {users?.map((u) => (
            <tr key={u.id} className={cx(!u.active && "opacity-50")}>
              <td className="px-5 py-3">
                <div className="flex items-center gap-3">
                  <Avatar name={u.name} size={30} />
                  <div className="leading-tight">
                    <p className="font-medium text-slate-900">
                      {u.name} {u.email === me && <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">You</span>}
                    </p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </div>
                </div>
              </td>
              <td className="px-3 py-3">
                <select value={u.role} onChange={(e) => void update(u, { role: e.target.value as Role })} className={cx(inputCls, "h-8 w-32 text-xs")} disabled={u.email === me}>
                  {ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </td>
              <td className="px-3 py-3 text-xs text-slate-500">{u.last_login_at ? relativeTime(u.last_login_at) : "Never"}</td>
              <td className="px-5 py-3 text-right">
                {u.email !== me && (
                  <Button size="sm" variant={u.active ? "ghost" : "secondary"} onClick={() => void update(u, { active: !u.active })}>
                    {u.active ? "Deactivate" : "Reactivate"}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid gap-3 border-t border-slate-100 bg-slate-50/50 p-5 sm:grid-cols-3">
        {ROLES.map((r) => (
          <div key={r.id}>
            <p className="text-xs font-semibold text-slate-700">{r.label}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{r.body}</p>
          </div>
        ))}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Add a user" description="Share the temporary password with them securely. They can change it after signing in.">
        <form onSubmit={invite} className="space-y-4 px-6 py-5">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Full name</span>
            <input name="name" required className={inputCls} />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Work email</span>
            <input name="email" type="email" required className={inputCls} />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">
              Mobile number <span className="font-normal text-slate-400">· optional, for SMS reset codes</span>
            </span>
            <input name="phone" type="tel" placeholder="+14155550123" pattern="\+[1-9][0-9]{6,14}" title="International format, e.g. +14155550123" className={inputCls} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Role</span>
              <select name="role" defaultValue="REVIEWER" className={inputCls}>
                {ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Temporary password</span>
              <input name="password" type="text" required minLength={10} className={inputCls} />
            </label>
          </div>
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <Button type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Add user
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

// ---------------------------------------------------------------- AI & usage

const FEATURE_LABEL: Record<string, string> = {
  draft: "Answer drafting",
  verify: "Grounding verifier",
  triage: "Row triage",
  copilot: "Copilot",
  rewrite: "AI rewrite",
  insights: "Insights",
  autotag: "Document auto-tag",
};

/** Single-series bar chart of daily AI calls with a per-bar hover tooltip. */
function DailyBars({ daily }: { daily: AiUsage["daily"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...daily.map((d) => d.calls));
  const h = 140;
  const ticks = [0, Math.round(max / 2), max];
  return (
    <div className="relative">
      <div className="flex">
        <div className="relative mr-2 w-8 text-right text-[10px] tabular-nums text-slate-400" style={{ height: h }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: h - (t / max) * h }}>
              {t}
            </span>
          ))}
        </div>
        <div className="relative flex-1" style={{ height: h }}>
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 border-t border-dashed border-slate-100" style={{ top: h - (t / max) * h }} />
          ))}
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {daily.map((d, i) => (
              <div key={d.day} className="relative flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <div className={cx("w-full rounded-t-[4px] transition-colors", hover === i ? "bg-brand-600" : "bg-brand-400")} style={{ height: `${Math.max(2, (d.calls / max) * 100)}%` }} />
                {hover === i && (
                  <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] text-white shadow-pop">
                    <p className="font-medium">{new Date(d.day).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</p>
                    <p className="text-slate-300">
                      {d.calls} calls · {(d.tokens / 1000).toFixed(0)}k tokens
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="ml-10 mt-1.5 flex justify-between text-[10px] text-slate-400">
        <span>{daily[0] && new Date(daily[0].day).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

function AiTab({ isAdmin }: { isAdmin: boolean }) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [usage, setUsage] = useState<AiUsage | null>(null);
  useEffect(() => {
    api<AiStatus>("/ai/status").then(setStatus, () => setStatus(null));
    if (isAdmin) api<AiUsage>("/ai/usage").then(setUsage, () => setUsage(null));
  }, [isAdmin]);

  const totals = useMemo(() => {
    const rows = usage?.by_feature ?? [];
    return {
      calls: rows.reduce((a, r) => a + r.calls, 0),
      tokens: rows.reduce((a, r) => a + r.input_tokens + r.output_tokens, 0),
      failures: rows.reduce((a, r) => a + r.failures, 0),
    };
  }, [usage]);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="AI provider" subtitle="Set with LLM_PROVIDER and API keys in the server environment. Embeddings and reranking are configured separately." />
        {!status ? (
          <div className="p-5">
            <Skeleton className="h-16 w-full" />
          </div>
        ) : (
          <dl className="grid gap-px bg-slate-100 sm:grid-cols-3">
            {[
              ["Status", status.enabled ? "Connected" : "Not configured"],
              ["Provider", status.provider === "anthropic" ? "Anthropic Claude" : "OpenAI"],
              ["Reasoning model", status.chat_model],
              ["Fast model", status.fast_model],
              ["Embeddings", status.embedding_model],
              ["Auto-approve threshold", `${Math.round(status.confidence_threshold * 100)}% confidence`],
            ].map(([k, v]) => (
              <div key={k} className="bg-white px-5 py-3.5">
                <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">{k}</dt>
                <dd className={cx("mt-1 text-sm font-medium", k === "Status" && (status.enabled ? "text-emerald-700" : "text-rose-600"))}>
                  {k === "Status" && <span className={cx("mr-1.5 inline-block h-2 w-2 rounded-full", status.enabled ? "bg-emerald-500" : "bg-rose-500")} />}
                  <span className={k.includes("model") || k === "Embeddings" ? "font-mono text-xs" : ""}>{v}</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Card>

      {isAdmin && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="AI calls · 30 days" value={usage ? totals.calls.toLocaleString() : "—"} icon={<IconSparkles />} tone="brand" />
            <StatCard label="Tokens · 30 days" value={usage ? `${(totals.tokens / 1e6).toFixed(2)}M` : "—"} icon={<IconGauge />} />
            <StatCard
              label="Failed calls"
              value={usage ? totals.failures : "—"}
              hint={usage && totals.calls ? `${((totals.failures / totals.calls) * 100).toFixed(1)}% · refusals or unparseable output` : undefined}
              icon={<IconRefresh />}
              tone="warn"
            />
          </div>
          <Card>
            <CardHeader title="Daily AI calls" subtitle="Last 30 days, all features" />
            <div className="p-5">{usage ? <DailyBars daily={usage.daily} /> : <Skeleton className="h-36 w-full" />}</div>
            <div className="overflow-x-auto border-t border-slate-100">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    <th className="px-5 py-2.5 font-medium">Feature</th>
                    <th className="px-3 py-2.5 font-medium">Model</th>
                    <th className="px-3 py-2.5 text-right font-medium">Calls</th>
                    <th className="px-3 py-2.5 text-right font-medium">Input tokens</th>
                    <th className="px-5 py-2.5 text-right font-medium">Output tokens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usage?.by_feature.map((r) => (
                    <tr key={`${r.feature}-${r.model}`}>
                      <td className="px-5 py-2.5 font-medium text-slate-800">{FEATURE_LABEL[r.feature] ?? r.feature}</td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-500">{r.model}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.calls.toLocaleString()}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{r.input_tokens.toLocaleString()}</td>
                      <td className="px-5 py-2.5 text-right tabular-nums text-slate-600">{r.output_tokens.toLocaleString()}</td>
                    </tr>
                  ))}
                  {usage && usage.by_feature.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-6 text-center text-xs text-slate-500">
                        No AI calls in the last 30 days.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- account

function AccountTab() {
  const { user } = useAuth();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function change(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    if (f.get("next") !== f.get("confirm")) return setMsg({ ok: false, text: "New passwords don't match" });
    try {
      const r = await postJson<{ token: string }>("/auth/change-password", { current: f.get("current"), next: f.get("next") });
      if (r?.token) (await import("@/lib/api")).setToken(r.token);
      form.reset();
      setMsg({ ok: true, text: "Password changed. Other sessions were signed out." });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  }
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Profile" />
        <div className="flex items-center gap-4 p-5">
          <Avatar name={user?.name ?? "?"} size={48} />
          <div>
            <p className="font-medium">{user?.name}</p>
            <p className="text-sm text-slate-500">{user?.email}</p>
            <p className="mt-1 text-xs text-slate-500">Role: {user?.role.toLowerCase()}</p>
          </div>
        </div>
      </Card>
      <Card>
        <CardHeader title="Change password" subtitle={isDemo() ? "Not available in demo mode." : "At least 10 characters, with letters and numbers."} />
        <form onSubmit={change} className="space-y-3 p-5">
          <input name="current" type="password" required placeholder="Current password" autoComplete="current-password" className={inputCls} disabled={isDemo()} />
          <input name="next" type="password" required minLength={10} placeholder="New password" autoComplete="new-password" className={inputCls} disabled={isDemo()} />
          <input name="confirm" type="password" required minLength={10} placeholder="Confirm new password" autoComplete="new-password" className={inputCls} disabled={isDemo()} />
          {msg && <p className={cx("rounded-lg px-3 py-2 text-sm", msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700")}>{msg.text}</p>}
          <Button type="submit" variant="primary" disabled={isDemo()}>
            Update password
          </Button>
        </form>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- page

export default function SettingsPage() {
  const { user, can } = useAuth();
  const isAdmin = can("ADMIN");
  const tabs: { id: Tab; label: string; icon: React.ReactNode; show: boolean }[] = [
    { id: "automation", label: "Automation", icon: <IconBolt width={14} height={14} />, show: true },
    { id: "integrations", label: "Integrations", icon: <IconGlobe width={14} height={14} />, show: true },
    { id: "team", label: "Team & roles", icon: <IconUsers width={14} height={14} />, show: isAdmin && LOGIN_REQUIRED },
    { id: "ai", label: "AI & usage", icon: <IconSparkles width={14} height={14} />, show: true },
    { id: "audit", label: "Audit log", icon: <IconLock width={14} height={14} />, show: isAdmin },
    { id: "account", label: "Account", icon: <IconCheckCircle width={14} height={14} />, show: LOGIN_REQUIRED },
  ];
  const [tab, setTab] = useState<Tab>("automation");
  // Deep link: /settings?tab=team|ai|account
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    const match = tabs.find((x) => x.id === t && x.show);
    if (match) setTab(match.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const select = (t: Tab) => {
    setTab(t);
    window.history.replaceState(null, "", t === "automation" ? "/settings" : `/settings?tab=${t}`);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader title="Settings" description="Automation, team access, and AI configuration for this workspace." />
      <div className="inline-flex flex-wrap gap-1 rounded-full border border-hairline bg-white p-1">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              onClick={() => select(t.id)}
              className={cx(
                "flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
                tab === t.id ? "bg-ink text-white" : "text-slate-500 hover:bg-paper hover:text-ink",
              )}
            >
              {t.icon} {t.label}
            </button>
          ))}
      </div>
      {tab === "automation" && (
        <div className="space-y-6">
          <AutomationTab isAdmin={isAdmin} />
          <AutomationPipeline />
        </div>
      )}
      {tab === "team" && isAdmin && LOGIN_REQUIRED && <TeamTab me={user?.email ?? ""} />}
      {tab === "ai" && <AiTab isAdmin={isAdmin} />}
      {tab === "account" && LOGIN_REQUIRED && <AccountTab />}
      {tab === "integrations" && <IntegrationsTab />}
      {tab === "audit" && isAdmin && <AuditTab />}
    </div>
  );
}
