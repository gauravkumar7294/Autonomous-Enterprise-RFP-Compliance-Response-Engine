/**
 * Prometheus metrics for the API process, served at GET /metrics (cluster-internal: the load
 * balancer only routes /api/* to the API, so this path is never public).
 *
 * The worker exposes Temporal SDK metrics on its own port (see workflows/worker.ts).
 */
import type { FastifyInstance } from "fastify";
import client from "prom-client";
import { pool, readPool } from "./database.js";

export const registry = new client.Registry();
registry.setDefaultLabels({ service: "recon-api" });
client.collectDefaultMetrics({ register: registry });

export const httpDuration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request latency by route template",
  labelNames: ["method", "route", "status_code"] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  registers: [registry],
});

export const agentRequests = new client.Counter({
  name: "recon_agent_requests_total",
  help: "Copilot conversations by outcome (ok | error | refused | rate_limited | disabled)",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

export const agentToolCalls = new client.Counter({
  name: "recon_agent_tool_calls_total",
  help: "Copilot tool executions",
  labelNames: ["tool", "outcome"] as const,
  registers: [registry],
});

export const agentTokens = new client.Counter({
  name: "recon_agent_tokens_total",
  help: "Claude tokens used by the copilot",
  labelNames: ["type"] as const, // input | output | cache_read | cache_write
  registers: [registry],
});

export const agentDuration = new client.Histogram({
  name: "recon_agent_duration_seconds",
  help: "Wall-clock time of one copilot answer (all tool iterations)",
  buckets: [1, 2, 5, 10, 20, 40, 60, 120],
  registers: [registry],
});

new client.Gauge({
  name: "db_pool_connections",
  help: "Postgres pool connections by pool and state",
  labelNames: ["pool", "state"] as const,
  registers: [registry],
  collect() {
    const pools = readPool === pool ? { writer: pool } : { writer: pool, reader: readPool };
    for (const [name, p] of Object.entries(pools)) {
      this.set({ pool: name, state: "total" }, p.totalCount);
      this.set({ pool: name, state: "idle" }, p.idleCount);
      this.set({ pool: name, state: "waiting" }, p.waitingCount);
    }
  },
});

// Business gauges, read from the replica at scrape time (cheap aggregate on indexed columns).
// Every API pod reports the same value: dashboards use max() over pods.
const business = new client.Gauge({
  name: "recon_business_state",
  help: "Reconciliation state: open exceptions, open variance, documents in intake / triage",
  labelNames: ["metric"] as const,
  registers: [registry],
  async collect() {
    try {
      const { rows } = await readPool.query<{ exceptions: string; open_variance: string; in_intake: string; needs_triage: string; matched_24h: string; resolved_24h: string }>(
        `SELECT (SELECT count(*) FROM reconciliation_runs WHERE status = 'EXCEPTION')::text AS exceptions,
                (SELECT COALESCE(sum(variance_amount), 0) FROM reconciliation_runs WHERE status = 'EXCEPTION')::text AS open_variance,
                (SELECT count(*) FROM documents WHERE status IN ('RECEIVED','PROCESSING'))::text AS in_intake,
                (SELECT count(*) FROM documents WHERE status = 'NEEDS_TRIAGE')::text AS needs_triage,
                (SELECT count(*) FROM reconciliation_runs WHERE status = 'MATCHED' AND created_at > now() - interval '24 hours')::text AS matched_24h,
                (SELECT count(*) FROM reconciliation_runs WHERE status = 'RESOLVED' AND resolved_at > now() - interval '24 hours')::text AS resolved_24h`,
      );
      const r = rows[0];
      if (!r) return;
      business.set({ metric: "open_exceptions" }, Number(r.exceptions));
      business.set({ metric: "open_variance_amount" }, Number(r.open_variance));
      business.set({ metric: "documents_in_intake" }, Number(r.in_intake));
      business.set({ metric: "documents_needs_triage" }, Number(r.needs_triage));
      business.set({ metric: "auto_approved_24h" }, Number(r.matched_24h));
      business.set({ metric: "resolved_24h" }, Number(r.resolved_24h));
    } catch {
      // DB unreachable: keep the last values; readiness probes report the outage.
    }
  },
});

/** Records request latency by route template (never raw URLs: ids would explode cardinality). */
export function registerMetrics(app: FastifyInstance) {
  app.addHook("onResponse", async (req, reply) => {
    const route = req.routeOptions.url ?? "unmatched";
    if (route === "/metrics" || route === "/healthz" || route === "/readyz") return;
    httpDuration.observe({ method: req.method, route, status_code: String(reply.statusCode) }, reply.elapsedTime / 1000);
  });
  app.get("/metrics", async (_req, reply) => {
    reply.header("content-type", registry.contentType);
    return registry.metrics();
  });
}
