import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "@prometheus-io/client";
import type { Queue } from "bullmq";

/**
 * Prometheus metrics. Each process (api / worker) exposes its own registry on /metrics,
 * scraped by the ServiceMonitors in deploy/helm. Label sets are kept small on purpose:
 * routes use the route *pattern* (/api/v1/rfps/:id), never the raw URL.
 */
// No default labels: Prometheus adds job/service/pod/namespace target labels when it scrapes.
export const registry = new Registry();
collectDefaultMetrics({ register: registry });

export const httpDuration = new Histogram({
  name: "rfp_http_request_duration_seconds",
  help: "HTTP request duration by route pattern and status code",
  labelNames: ["method", "route", "status_code"],
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  registers: [registry],
});

export const jobsTotal = new Counter({
  name: "rfp_worker_jobs_total",
  help: "Background jobs finished, by job kind and outcome",
  labelNames: ["kind", "status"],
  registers: [registry],
});

export const jobDuration = new Histogram({
  name: "rfp_worker_job_duration_seconds",
  help: "Background job processing time by job kind",
  labelNames: ["kind"],
  buckets: [0.1, 0.5, 1, 2.5, 5, 10, 20, 30, 60, 120, 300],
  registers: [registry],
});

/** Queue depth by state. Registered in the API only, so each value is reported once per API pod (use max() in queries). */
export function registerQueueMetrics(queue: Queue): void {
  new Gauge({
    name: "rfp_queue_jobs",
    help: "BullMQ jobs in the rfp-engine queue, by state",
    labelNames: ["state"],
    registers: [registry],
    async collect() {
      const counts = await queue.getJobCounts("wait", "active", "delayed", "prioritized", "failed", "waiting-children");
      for (const [state, n] of Object.entries(counts)) this.set({ state }, n);
    },
  });
}
