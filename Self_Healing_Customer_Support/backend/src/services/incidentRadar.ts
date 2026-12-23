/**
 * Incident Radar: groups recent tickets that share a root signature (a status-page incident, a
 * known bug, or failing that the diagnosis category) and flags spikes. Deterministic, read-only.
 */
export type RadarTicket = {
  ticket_id: string;
  subject: string;
  requester_email: string;
  status: string;
  category: string;
  diagnostic_trace: { tool: string; output: unknown }[];
  created_at: string | Date;
};

export type Cluster = {
  signature: string;
  kind: "incident" | "known_bug" | "category";
  ref: string;
  title: string;
  tickets: { id: string; subject: string; requester_email: string; status: string; created_at: string }[];
  customers: number;
  first_seen: string;
  last_seen: string;
  spike: boolean;
  severity: "critical" | "high" | "medium" | "low";
};

const BUG_MIN_SCORE = 0.35;

export function signatureOf(t: RadarTicket): { kind: Cluster["kind"]; ref: string; title: string } {
  for (const step of t.diagnostic_trace ?? []) {
    const o = (step.output ?? {}) as Record<string, unknown>;
    if (step.tool === "query_app_logs") {
      const inc = (o.incidents_affecting_customer as { id: string; title: string }[] | undefined)?.[0];
      if (inc) return { kind: "incident", ref: inc.id, title: inc.title };
    }
  }
  for (const step of t.diagnostic_trace ?? []) {
    const o = (step.output ?? {}) as Record<string, unknown>;
    if (step.tool === "search_known_bugs") {
      const bug = (o.results as { id: string; title: string; score: number }[] | undefined)?.find((b) => b.score >= BUG_MIN_SCORE);
      if (bug) return { kind: "known_bug", ref: bug.id, title: bug.title };
    }
  }
  return { kind: "category", ref: t.category, title: t.category.replace(/_/g, " ") };
}

const iso = (d: string | Date) => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

export function clusterTickets(rows: RadarTicket[], opts: { spikeWindowMinutes?: number; spikeCount?: number; minSize?: number } = {}): Cluster[] {
  const windowMs = (opts.spikeWindowMinutes ?? 60) * 60_000;
  const spikeCount = opts.spikeCount ?? 3;
  const minSize = opts.minSize ?? 2;
  const groups = new Map<string, { sig: ReturnType<typeof signatureOf>; rows: RadarTicket[] }>();
  for (const r of rows) {
    const sig = signatureOf(r);
    // Category-only groups for questions are not incidents.
    if (sig.kind === "category" && ["how_to", "other", "data_request"].includes(sig.ref)) continue;
    const key = `${sig.kind}:${sig.ref}`;
    const g = groups.get(key) ?? { sig, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  const clusters: Cluster[] = [];
  for (const [key, { sig, rows: rs }] of groups) {
    if (rs.length < minSize) continue;
    const times = rs.map((r) => new Date(r.created_at).getTime()).sort((a, b) => a - b);
    let spike = false;
    for (let i = 0; i + spikeCount - 1 < times.length; i++) if (times[i + spikeCount - 1]! - times[i]! <= windowMs) spike = true;
    const customers = new Set(rs.map((r) => r.requester_email)).size;
    const severity: Cluster["severity"] =
      sig.kind === "incident" && (spike || customers >= 3) ? "critical" : spike || customers >= 4 ? "high" : sig.kind !== "category" ? "medium" : "low";
    clusters.push({
      signature: key,
      kind: sig.kind,
      ref: sig.ref,
      title: sig.title,
      tickets: rs
        .map((r) => ({ id: r.ticket_id, subject: r.subject, requester_email: r.requester_email, status: r.status, created_at: iso(r.created_at) }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at)),
      customers,
      first_seen: new Date(times[0]!).toISOString(),
      last_seen: new Date(times.at(-1)!).toISOString(),
      spike,
      severity,
    });
  }
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  return clusters.sort((a, b) => rank[a.severity] - rank[b.severity] || b.tickets.length - a.tickets.length);
}
