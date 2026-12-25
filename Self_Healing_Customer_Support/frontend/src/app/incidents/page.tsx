"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Band, CtaBand, Faq, FeatureGrid, MetricTile, PageFooter, SectionHeader, Steps } from "@/components/sections";
import { AgentLabel, Badge, Card, Empty, PageHeader, StatPill, StatusBadge } from "@/components/ui";
import { api, type Cluster } from "@/lib/api";
import { ago, time } from "@/lib/format";
import { useLiveEvents } from "@/lib/live";

const WINDOWS = [
  { h: 24, label: "24 hours" },
  { h: 72, label: "3 days" },
  { h: 168, label: "7 days" },
];

const KIND_LABEL: Record<Cluster["kind"], string> = { incident: "Status-page incident", known_bug: "Known bug", category: "Same root-cause category" };

export default function IncidentsPage() {
  const [hours, setHours] = useState(72);
  const [data, setData] = useState<{ enabled: boolean; clusters: Cluster[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.incidents(hours));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [hours]);
  useLiveEvents(() => void load());
  useEffect(() => {
    void load();
  }, [load]);

  const clusters = data?.clusters ?? [];
  return (
    <div className="h-full overflow-y-auto">
      <div className="bg-wash">
      <div className="mx-auto max-w-5xl px-6 py-12">
        <PageHeader
          eyebrow={<AgentLabel number="08" name="Incident Radar" />}
          title="Spot incidents"
          accent="before they spread"
          sub="Tickets are grouped by the status-page incident, known bug or root-cause category the Diagnostic Agent found. Three or more within an hour raise a spike."
        >
          <div className="flex rounded-lg border border-line bg-white p-1 text-sm shadow-card">
            {WINDOWS.map((w) => (
              <button key={w.h} onClick={() => setHours(w.h)} className={`rounded-md px-3 py-1.5 ${hours === w.h ? "bg-navy text-white" : "text-ink-2 hover:bg-sunken"}`}>
                {w.label}
              </button>
            ))}
          </div>
        </PageHeader>
        {error && <p className="mb-4 text-sm text-crit">API unavailable: {error}</p>}
        {data?.enabled && (
          <div className="mb-8 grid grid-cols-2 gap-4 md:grid-cols-4">
            <MetricTile tone="peach" label="Active clusters" value={clusters.length} hint={`in the last ${WINDOWS.find((w) => w.h === hours)?.label}`} />
            <MetricTile tone="violet" label="Spikes" value={clusters.filter((c) => c.spike).length} hint="3+ tickets within 60 min" />
            <MetricTile label="Tickets affected" value={clusters.reduce((s, c) => s + c.tickets.length, 0)} />
            <MetricTile label="Customers affected" value={new Set(clusters.flatMap((c) => c.tickets.map((t) => t.requester_email))).size} hint={clusters.some((c) => c.severity === "critical" || c.severity === "high") ? "includes high-severity clusters" : undefined} />
          </div>
        )}
        {data && !data.enabled && (
          <Card>
            <p className="text-sm text-ink-2">
              Incident Radar is switched off. Turn it on in{" "}
              <Link className="font-medium text-violet-ink underline" href="/agents">
                Agents
              </Link>
              .
            </p>
          </Card>
        )}
        {data?.enabled && clusters.length === 0 && (
          <Card>
            <Empty>No clusters in this window. Send a few outage tickets from “Simulate ticket” to see one form.</Empty>
          </Card>
        )}
        <div className="space-y-5">
          {clusters.map((c) => (
            <Card
              key={c.signature}
              className={c.severity === "critical" ? "ring-2 ring-crit/20" : ""}
              title={
                <span className="flex items-center gap-2">
                  {c.title} <code className="text-xs font-normal text-muted">{c.ref}</code>
                </span>
              }
              actions={
                <>
                  {c.spike && <Badge tone="peach">⚡ spike</Badge>}
                  <Badge tone={c.severity === "critical" ? "crit" : c.severity === "high" ? "warn" : c.severity === "medium" ? "info" : "neutral"}>{c.severity}</Badge>
                </>
              }
            >
              <div className="mb-4 flex flex-wrap gap-2">
                <StatPill value={c.tickets.length} label="tickets" />
                <StatPill value={c.customers} label="customers" />
                <span className="self-center text-xs text-muted">
                  {KIND_LABEL[c.kind]} · first {time(c.first_seen)} · latest {ago(c.last_seen)}
                </span>
              </div>
              <Timeline cluster={c} hours={hours} />
              <ul className="divide-y divide-line rounded-xl border border-line">
                {c.tickets.map((t) => (
                  <li key={t.id}>
                    <Link href={`/inbox?t=${t.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-surface">
                      <StatusBadge status={t.status} />
                      <span className="truncate font-medium">{t.subject}</span>
                      <span className="ml-auto shrink-0 text-xs text-muted">
                        {t.requester_email} · {ago(t.created_at)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </div>
      </div>

      <Band>
        <SectionHeader eyebrow="Playbook" title="When the radar" accent="lights up" sub="A suggested response for any cluster marked high or critical. Every step uses tools that already exist in the console." />
        <Steps
          columns={4}
          steps={[
            { title: "Confirm the scope", body: "Open the cluster's tickets. The Diagnostic Agent's evidence shows the incident id, error counts and which customers were hit.", meta: "query_app_logs" },
            { title: "Escalate once", body: "Approve one Escalate to engineering for the cluster, with the incident id and ticket links, instead of one escalation per ticket.", meta: "escalate_to_engineering" },
            { title: "Credit by the SOP", body: "For status-page outages above the threshold, the agent proposes the SOP-REFUND-001 credit for each affected customer. The guard caps every amount.", meta: "SOP-REFUND-001" },
            { title: "Close the loop", body: "When the incident resolves, review the drafted replies (Reply QA checks each one) and tag the tickets for the postmortem.", meta: "tag_ticket · reply" },
          ]}
        />
      </Band>

      <Band tone="surface">
        <SectionHeader eyebrow="How it works" title="Deterministic," accent="no guesswork" sub="The radar runs plain code over the latest diagnostic run per ticket. Each ticket gets exactly one signature, in this order of preference:" />
        <FeatureGrid
          items={[
            { tag: "1 · Strongest", title: "Status-page incident", body: "The ticket's customer was affected by an incident that query_app_logs returned, e.g. INC-1201. Tickets about the same incident always cluster together." },
            { tag: "2 · Strong", title: "Known bug", body: "search_known_bugs matched with a score of at least 0.35. Different symptoms of one bug land in one cluster." },
            { tag: "3 · Fallback", title: "Root-cause category", body: "Otherwise the ticket's category, e.g. billing_sync or abuse_or_fraud. How-to, data requests and 'other' are left out because they rarely share a cause." },
          ]}
        />
        <div className="mt-6 grid gap-3 sm:grid-cols-4">
          {[
            ["critical", "crit", "An incident with a spike or 3+ customers"],
            ["high", "warn", "Any other spike, or 4+ customers"],
            ["medium", "info", "An incident or known bug, no spike"],
            ["low", "neutral", "A shared category, no spike"],
          ].map(([s, tone, d]) => (
            <div key={s} className="rounded-2xl border border-line bg-white p-4 text-sm">
              <Badge tone={tone as "crit"}>{s}</Badge>
              <p className="mt-2 text-xs text-ink-2">{d}</p>
            </div>
          ))}
        </div>
      </Band>

      <Band>
        <SectionHeader eyebrow="FAQ" title="About the" accent="radar" />
        <Faq
          items={[
            { q: "Does the radar send alerts?", a: "Not yet. It's computed on demand when this page or the dashboard loads, and refreshes on live events. A spike is the signal to wire into paging or chat later." },
            { q: "Why is a single ticket not shown?", a: "A cluster needs at least two tickets. One ticket is a ticket, two with the same cause is a pattern." },
            { q: "Can two clusters describe one problem?", a: "Yes, if some tickets were matched to the incident and others only to the category. The incident cluster is the more precise one; prefer it." },
            { q: "Is customer data exposed here?", a: "Only the requester email and subject, which operators already see in the inbox. Bodies stay redacted and in the ticket view." },
          ]}
        />
      </Band>

      <CtaBand title="Clusters start as" accent="single tickets" sub="Work them in the inbox. The radar groups them for you as soon as a second ticket shares the cause." primary={{ href: "/inbox", label: "Open the inbox" }} secondary={{ href: "/knowledge", label: "Browse known issues" }} />
      <PageFooter />
    </div>
  );
}

function Timeline({ cluster }: { cluster: Cluster; hours: number }) {
  // Zoom to the cluster's own span (at least the last hour), with a little room before the first ticket.
  const end = Date.now();
  const first = new Date(cluster.first_seen).getTime();
  const span = Math.max(3600_000, end - first);
  const start = end - span * 1.08;
  const mins = Math.round((end - start) / 60_000);
  const pos = (iso: string) => Math.min(100, Math.max(0, ((new Date(iso).getTime() - start) / (end - start)) * 100));
  return (
    <div className="mb-4">
      <div className="relative h-8 rounded-lg bg-surface ring-1 ring-inset ring-line" role="img" aria-label={`${cluster.tickets.length} tickets between ${time(cluster.first_seen)} and ${time(cluster.last_seen)}`}>
        <div className="absolute inset-y-2 rounded bg-peach/40" style={{ left: `${pos(cluster.first_seen)}%`, width: `${Math.max(0.6, pos(cluster.last_seen) - pos(cluster.first_seen))}%` }} />
        {cluster.tickets.map((t) => (
          <span
            key={t.id}
            title={`${t.subject} · ${time(t.created_at)}`}
            className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-coral shadow"
            style={{ left: `${pos(t.created_at)}%` }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted">
        <span>{mins >= 120 ? `${Math.round(mins / 60)}h ago` : `${mins} min ago`}</span>
        <span>now</span>
      </div>
    </div>
  );
}
