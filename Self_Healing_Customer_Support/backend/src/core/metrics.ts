/**
 * Prometheus metrics. The API serves them at GET /metrics on its own port; the worker serves the
 * same registry on WORKER_METRICS_PORT (see worker.ts). Neither path is public: the load balancer
 * only forwards /api/v1/webhooks/* to the API and everything else to the web app.
 *
 * support_queue_depth{state="due"} is the worker autoscaling signal (KEDA prometheus trigger).
 */
import type { FastifyInstance } from "fastify";
import client from "prom-client";
import { pool, readPool } from "./database.js";
import { redis } from "./redisClient.js";
import { queueDepth } from "../services/ticketQueue.js";

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

export const httpDuration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request latency by route template",
  labelNames: ["method", "route", "status_code"] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  registers: [registry],
});

export const ticketsProcessed = new client.Counter({
  name: "support_tickets_processed_total",
  help: "Tickets the worker finished, by outcome (ok | error)",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

export const ticketDuration = new client.Histogram({
  name: "support_ticket_processing_seconds",
  help: "Wall-clock time to process one ticket (agent + guard + fleet)",
  buckets: [0.1, 0.5, 1, 2, 5, 10, 20, 40, 60, 120, 180],
  registers: [registry],
});

export const agentRuns = new client.Counter({
  name: "support_agent_runs_total",
  help: "Diagnostic agent runs by model, guard decision and proposed action",
  labelNames: ["model", "decision", "action"] as const,
  registers: [registry],
});

export const agentFallbacks = new client.Counter({
  name: "support_agent_fallbacks_total",
  help: "Runs that ended in a fallback escalation (model error, refusal, step budget)",
  labelNames: ["reason"] as const, // fallback | circuit_breaker
  registers: [registry],
});

export const agentSteps = new client.Histogram({
  name: "support_agent_steps",
  help: "Model turns per diagnostic run",
  buckets: [1, 2, 3, 4, 5, 6, 8, 10, 15, 20],
  registers: [registry],
});

export const agentTokens = new client.Counter({
  name: "support_agent_tokens_total",
  help: "Claude tokens used by the diagnostic agent",
  labelNames: ["type"] as const, // input | output | cache_read
  registers: [registry],
});

export const specialistRuns = new client.Counter({
  name: "support_specialist_runs_total",
  help: "Specialist fleet runs by agent and outcome (ok | fallback)",
  labelNames: ["agent", "outcome"] as const,
  registers: [registry],
});

export const actionsExecuted = new client.Counter({
  name: "support_actions_executed_total",
  help: "Write actions executed against SaaS providers, by action type and result",
  labelNames: ["action", "result"] as const, // result: ok | failed
  registers: [registry],
});

export const workerInflight = new client.Gauge({
  name: "support_worker_inflight",
  help: "Tickets running in this worker process",
  registers: [registry],
});

new client.Gauge({
  name: "support_queue_depth",
  help: "Ticket queue entries: due (waiting for a worker) and scheduled (still debouncing)",
  labelNames: ["state"] as const,
  registers: [registry],
  async collect() {
    try {
      const d = await queueDepth(redis());
      this.set({ state: "due" }, d.due);
      this.set({ state: "scheduled" }, d.scheduled);
    } catch {
      // Redis unreachable: keep the last values; readiness probes report the outage.
    }
  },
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

// Business state, read from the replica at scrape time. Every pod reports the same value, so
// dashboards and alerts use max() over pods.
const business = new client.Gauge({
  name: "support_business_state",
  help: "Support state: open tickets, approvals waiting, failed tickets, tickets in the last 24 h",
  labelNames: ["metric"] as const,
  registers: [registry],
  async collect() {
    try {
      const { rows } = await readPool.query<Record<string, string>>(
        `SELECT (SELECT count(*) FROM tickets WHERE status <> 'RESOLVED')::text AS open_tickets,
                (SELECT count(*) FROM approval_queue WHERE status = 'PENDING')::text AS approvals_pending,
                (SELECT count(*) FROM tickets WHERE status = 'FAILED')::text AS failed_tickets,
                (SELECT count(*) FROM tickets WHERE created_at > now() - interval '24 hours')::text AS tickets_24h`,
      );
      const r = rows[0];
      if (!r) return;
      for (const [k, v] of Object.entries(r)) business.set({ metric: k }, Number(v));
    } catch {
      // DB unreachable or schema not migrated yet: keep the last values.
    }
  },
});

/** Records one finished diagnostic run (called by the ticket processor). */
export function recordRun(r: {
  model: string;
  decision: string;
  action: string;
  steps: number;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
  flags: { fallbackProposal: boolean; circuitBreakerTripped: boolean };
}) {
  agentRuns.inc({ model: r.model, decision: r.decision, action: r.action });
  agentSteps.observe(r.steps);
  agentTokens.inc({ type: "input" }, r.usage.inputTokens);
  agentTokens.inc({ type: "output" }, r.usage.outputTokens);
  agentTokens.inc({ type: "cache_read" }, r.usage.cacheReadTokens);
  if (r.flags.fallbackProposal) agentFallbacks.inc({ reason: "fallback" });
  if (r.flags.circuitBreakerTripped) agentFallbacks.inc({ reason: "circuit_breaker" });
}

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
