/**
 * Prometheus metrics, served on GET /metrics (port 8000). The endpoint is unauthenticated and is
 * meant to be reached only from inside the cluster (the Prometheus scraper / ServiceMonitor):
 * the public ingress / load balancer must not route /metrics.
 *
 * Names are a contract: deploy/monitoring (alerts + Grafana dashboard) and the Helm chart depend
 * on them. Label sets are kept small on purpose: routes use the route *template*
 * (/leads/:id), never the raw URL, and HITL reasons are bucketed into a few fixed categories.
 *
 * Every RevOpsEngine owns its own Metrics (and Registry), so tests can build as many engines as
 * they like without "metric already registered" errors. Default process/Node metrics live in
 * one process-wide registry, started once, because they describe the process, not an engine.
 */
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "prom-client";
import type { z } from "zod";
import type { StructuredLlm } from "./llm.js";

const PREFIX = "revops_";

let processRegistry: Registry | null = null;
/** revops_process_* / revops_nodejs_* (CPU, memory, event loop lag, GC, handles). Started once per process. */
function defaultRegistry(): Registry {
  if (!processRegistry) {
    processRegistry = new Registry();
    collectDefaultMetrics({ register: processRegistry, prefix: PREFIX });
  }
  return processRegistry;
}

/** Bounded set for revops_hitl_tasks_created_total{reason}. */
export type HitlReason = "sensitive_topic" | "classifier_flag" | "low_confidence" | "output_guard";

/** Pool sizes reported by the store (PgStore only). */
export interface PoolStats { pool: "primary" | "replica"; total: number; idle: number; waiting: number }

/** What the scrape-time gauges read from. Kept as callbacks so Metrics does not import the store. */
export interface MetricSources {
  pendingHitlTasks?: () => Promise<number>;
  poolStats?: () => PoolStats[];
}

export class Metrics {
  readonly registry = new Registry();

  readonly httpRequests = new Counter({
    name: `${PREFIX}http_requests_total`,
    help: "HTTP requests by method, route template and status code",
    labelNames: ["method", "route", "status"] as const,
    registers: [this.registry],
  });

  readonly httpDuration = new Histogram({
    name: `${PREFIX}http_request_duration_seconds`,
    help: "HTTP request duration by method and route template",
    labelNames: ["method", "route"] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    registers: [this.registry],
  });

  readonly leadsIngested = new Counter({
    name: `${PREFIX}leads_ingested_total`,
    help: "Leads processed by /leads/ingest and /leads/batch, by outcome tier (TIER_1_HOT, TIER_2_WARM, TIER_3_NURTURE, DUPLICATE, FAILED)",
    labelNames: ["tier"] as const,
    registers: [this.registry],
  });

  readonly repliesProcessed = new Counter({
    name: `${PREFIX}replies_processed_total`,
    help: "Inbound replies processed (webhook retries excluded), by classified intent; replies that never reach the classifier use their status (UNKNOWN_SENDER, UNSUBSCRIBED, HUMAN_OWNED)",
    labelNames: ["intent"] as const,
    registers: [this.registry],
  });

  readonly outboundMessages = new Counter({
    name: `${PREFIX}outbound_messages_total`,
    help: "Outbound messages handed to a provider, by channel (whatsapp/email) and provider mode (live/mock). Kill-switch skips are not counted.",
    labelNames: ["channel", "mode"] as const,
    registers: [this.registry],
  });

  readonly bookings = new Counter({
    name: `${PREFIX}bookings_total`,
    help: "Leads that moved to MEETING_BOOKED (engine bookings and Cal.com confirmations)",
    registers: [this.registry],
  });

  readonly hitlCreated = new Counter({
    name: `${PREFIX}hitl_tasks_created_total`,
    help: "Human-in-the-loop review tasks created, by reason category (sensitive_topic, classifier_flag, low_confidence, output_guard)",
    labelNames: ["reason"] as const,
    registers: [this.registry],
  });

  readonly llmCalls = new Counter({
    name: `${PREFIX}llm_calls_total`,
    help: "LLM calls by agent and outcome: ok, fallback (model answered but refused/truncated/unparseable; the agent used its heuristic), error (API or network error; the agent used its heuristic)",
    labelNames: ["agent", "outcome"] as const,
    registers: [this.registry],
  });

  readonly llmDuration = new Histogram({
    name: `${PREFIX}llm_call_duration_seconds`,
    help: "LLM call latency by agent",
    labelNames: ["agent"] as const,
    buckets: [0.25, 0.5, 1, 2, 4, 8, 15, 30, 60, 120],
    registers: [this.registry],
  });

  private sources: MetricSources = {};

  constructor() {
    const self = this;
    // Registered (and therefore collected) first: collectors run concurrently, and the pending-HITL
    // query below would otherwise sit in the pool queue and show up as a false "waiting" connection.
    new Gauge({
      name: `${PREFIX}db_pool_connections`,
      help: "Postgres client pool connections by pool (primary/replica) and state (total/idle/waiting)",
      labelNames: ["pool", "state"] as const,
      registers: [this.registry],
      collect() {
        for (const s of self.sources.poolStats?.() ?? []) {
          this.set({ pool: s.pool, state: "total" }, s.total);
          this.set({ pool: s.pool, state: "idle" }, s.idle);
          this.set({ pool: s.pool, state: "waiting" }, s.waiting);
        }
      },
    });
    new Gauge({
      name: `${PREFIX}hitl_tasks_pending`,
      help: "HITL review tasks waiting for a human (read from the store at scrape time)",
      registers: [this.registry],
      async collect() {
        if (!self.sources.pendingHitlTasks) return;
        try {
          this.set(await self.sources.pendingHitlTasks());
        } catch {
          // Store unreachable: keep the last value; /readyz and the RevOpsApiDown / 5xx alerts cover the outage.
        }
      },
    });
  }

  /** Connects the scrape-time gauges to the store. */
  bind(sources: MetricSources): void {
    this.sources = sources;
  }

  readonly contentType = this.registry.contentType;

  /** Prometheus text exposition: process metrics + this instance's metrics. */
  async render(): Promise<string> {
    return `${await defaultRegistry().metrics()}\n${await this.registry.metrics()}`;
  }
}

/** Errors ClaudeLlm raises when the model answered but the answer is unusable (see core/llm.ts). */
const MODEL_OUTPUT_ERRORS = ["model declined", "output truncated", "no structured output"];

/**
 * Wraps an LLM so every call is timed and counted under `agent`. Behaviour is unchanged: errors
 * are re-thrown, and each agent keeps its own fallback.
 */
export function instrumentLlm(llm: StructuredLlm, agent: string, m: Metrics): StructuredLlm {
  return {
    model: llm.model,
    async generate<S extends z.ZodType>(req: { schema: S; system: string; user: string; maxTokens?: number }): Promise<z.infer<S>> {
      const end = m.llmDuration.startTimer({ agent });
      try {
        const out = await llm.generate(req);
        m.llmCalls.inc({ agent, outcome: "ok" });
        return out;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        m.llmCalls.inc({ agent, outcome: MODEL_OUTPUT_ERRORS.includes(msg) ? "fallback" : "error" });
        throw err;
      } finally {
        end();
      }
    },
  };
}

/** Maps HITL policy reasons (guardrails/hitlPolicy.ts) to a bounded label value. */
export function hitlReasonCategory(reasons: string[]): HitlReason {
  if (reasons.some((r) => !r.startsWith("classifier:") && !r.startsWith("low classification confidence"))) return "sensitive_topic";
  if (reasons.some((r) => r.startsWith("classifier:"))) return "classifier_flag";
  return "low_confidence";
}
