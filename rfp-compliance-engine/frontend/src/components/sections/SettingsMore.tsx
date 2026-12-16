"use client";
import { useEffect, useMemo, useState } from "react";
import { api, type Integrations } from "@/lib/api";
import type { ActivityItem } from "@/lib/mockData";
import { inputCls } from "../Dropzone";
import { IconDownload, IconSearch } from "../icons";
import { Button, Card, CardHeader, cx, Pill, Skeleton, relativeTime } from "../ui";

type Tile = { name: string; what: string; on: boolean; detail: string; env: string[]; tone: string };

export function IntegrationsTab() {
  const [i, setI] = useState<Integrations | null>(null);
  useEffect(() => void api<Integrations>("/integrations").then(setI, () => {}), []);
  if (!i) return <Skeleton className="h-64 rounded-[20px]" />;

  const tiles: Tile[] = [
    { name: i.llm.provider === "anthropic" ? "Anthropic" : "OpenAI", what: "Drafting, verification, insights, Copilot and Go/No-Go", on: i.llm.enabled, detail: i.llm.enabled ? `Provider: ${i.llm.provider}` : "No API key set for the selected provider", env: ["LLM_PROVIDER", i.llm.provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"], tone: "bg-lilac" },
    { name: "Embeddings", what: "Vector search over your knowledge base", on: i.embeddings.enabled, detail: i.embeddings.enabled ? "OpenAI embeddings" : "Needs OPENAI_API_KEY; keyword search only until then", env: ["OPENAI_API_KEY", "OPENAI_EMBEDDING_MODEL"], tone: "bg-sky" },
    { name: "Slack", what: "Routes low-confidence answers to experts and posts assignments", on: i.slack.enabled, detail: i.slack.enabled ? `Posting to ${i.slack.channel}` : "Not connected", env: ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET", "SLACK_REVIEW_CHANNEL"], tone: "bg-mint" },
    { name: "Twilio", what: "One-time sign-in and password-reset codes by SMS", on: i.otp.provider === "twilio", detail: i.otp.provider === "twilio" ? "Sending codes by SMS" : "Codes are printed to the server log", env: ["OTP_PROVIDER=twilio", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VERIFY_SERVICE_SID"], tone: "bg-peach" },
    { name: "Sign-in", what: "Require login and enforce viewer, reviewer and admin roles", on: i.auth.enabled, detail: i.auth.enabled ? "Login required" : "Open access: everyone acts as an admin", env: ["AUTH_ENABLED=true", "JWT_SECRET"], tone: "bg-paper-2" },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {tiles.map((t) => (
          <Card key={t.name} className="flex flex-col overflow-hidden">
            <div className={cx("flex items-center justify-between px-6 py-4", t.tone)}>
              <p className="font-display text-lg font-semibold">{t.name}</p>
              <Pill tone={t.on ? "good" : "slate"}>{t.on ? "Connected" : "Off"}</Pill>
            </div>
            <div className="flex flex-1 flex-col gap-3 px-6 py-5">
              <p className="text-sm text-ink">{t.what}</p>
              <p className="text-xs text-slate-500">{t.detail}</p>
              <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
                {t.env.map((e) => <code key={e} className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] text-ink-2">{e}</code>)}
              </div>
            </div>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader title="How to connect" subtitle="Keys live in the server environment, never in the browser" />
        <ol className="list-decimal space-y-2 px-10 py-5 text-sm text-ink-2">
          <li>Open <code className="rounded bg-paper px-1">.env</code> in the project root.</li>
          <li>Set the variables shown on the integration&apos;s card.</li>
          <li>Restart the API and worker. The card turns to <b>Connected</b>.</li>
        </ol>
      </Card>
    </div>
  );
}

export function AuditTab() {
  const [rows, setRows] = useState<ActivityItem[] | null>(null);
  const [q, setQ] = useState("");
  const [who, setWho] = useState("ALL");
  useEffect(() => void api<ActivityItem[]>("/activity?limit=200").then(setRows, () => setRows([])), []);
  const actors = useMemo(() => [...new Set((rows ?? []).map((r) => r.actor))].sort(), [rows]);
  const shown = (rows ?? []).filter((r) => (who === "ALL" || r.actor === who) && (!q || `${r.actor} ${r.action} ${r.target}`.toLowerCase().includes(q.toLowerCase())));

  function exportCsv() {
    const esc = (v: string) => `"${v.replaceAll('"', '""')}"`;
    const lines = ["time,actor,action,target", ...shown.map((r) => [r.at, r.actor, r.action, r.target].map((x) => esc(String(x ?? ""))).join(","))];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `audit_log_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader title="Audit log" subtitle="Every action by people and agents. Kept for compliance; sign-ins are excluded." action={<Button size="sm" onClick={exportCsv} disabled={!shown.length}><IconDownload /> Export CSV</Button>} />
      <div className="flex flex-wrap gap-3 border-b border-hairline px-6 py-3">
        <div className="relative min-w-60 flex-1">
          <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" width={14} height={14} />
          <input className={cx(inputCls, "pl-9")} placeholder="Search actions…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className={cx(inputCls, "w-56")} value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="ALL">Everyone</option>
          {actors.map((a) => <option key={a}>{a}</option>)}
        </select>
      </div>
      {!rows ? (
        <div className="p-6"><Skeleton className="h-48" /></div>
      ) : (
        <table className="w-full text-sm">
          <thead className="bg-paper text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
            <tr><th className="px-6 py-2.5">When</th><th className="px-4 py-2.5">Actor</th><th className="px-4 py-2.5">Action</th><th className="px-6 py-2.5">Target</th></tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-6 py-2.5 text-xs text-slate-500" title={new Date(r.at).toLocaleString()}>{relativeTime(r.at)}</td>
                <td className="px-4 py-2.5 font-medium text-ink">{r.actor}</td>
                <td className="px-4 py-2.5 text-slate-600">{r.action}</td>
                <td className="max-w-80 truncate px-6 py-2.5 text-ink">{r.target}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={4} className="px-6 py-8 text-center text-slate-500">No matching entries.</td></tr>}
          </tbody>
        </table>
      )}
    </Card>
  );
}
