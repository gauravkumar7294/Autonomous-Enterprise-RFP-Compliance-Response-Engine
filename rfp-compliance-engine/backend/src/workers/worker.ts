import { createServer } from "node:http";
import { Worker } from "bullmq";
import { config } from "../core/config.js";
import { pool } from "../core/database.js";
import { jobDuration, jobsTotal, registry } from "../core/metrics.js";
import { processJob } from "./processor.js";
import { connection, queue, QUEUE_NAME, type JobData } from "./queue.js";

/** Background worker: long-running parse/draft/export and AI automation jobs never block the API. */
const worker = new Worker<JobData>(
  QUEUE_NAME,
  async (job) => processJob(job.data),
  {
    connection,
    concurrency: config.WORKER_CONCURRENCY,
    // Protects the LLM provider's rate limit. BullMQ applies this limit to the whole queue,
    // across all worker pods, so raise WORKER_RATE_MAX together with your LLM quota.
    limiter: { max: config.WORKER_RATE_MAX, duration: 60_000 },
    // A job whose worker died (node scale-down, OOM) is retried after this long.
    lockDuration: 120_000,
  },
);

// Daily expiry watchdog (idempotent: upsert replaces any existing schedule with this id).
await queue.upsertJobScheduler("expiry-watch", { pattern: "0 8 * * *" }, { name: "expiry-watch", data: { kind: "expiry-watch" } });

const seconds = (job: { processedOn?: number; finishedOn?: number }) =>
  job.processedOn && job.finishedOn ? (job.finishedOn - job.processedOn) / 1000 : 0;

worker.on("completed", (job) => {
  jobsTotal.inc({ kind: job.name, status: "completed" });
  jobDuration.observe({ kind: job.name }, seconds(job));
  console.log(`✓ ${job.name} ${job.id}`);
});
worker.on("failed", (job, err) => {
  jobsTotal.inc({ kind: job?.name ?? "unknown", status: "failed" });
  if (job) jobDuration.observe({ kind: job.name }, seconds(job));
  console.error(`✗ ${job?.name} ${job?.id}: ${err.message}`);
});
worker.on("error", (err) => console.error("worker error:", err.message));

// ---- /metrics, /livez, /readyz for Prometheus and Kubernetes probes ----
let shuttingDown = false;
const probes = createServer(async (req, res) => {
  try {
    if (req.url === "/metrics") {
      res.writeHead(200, { "Content-Type": registry.contentType }).end(await registry.metrics());
    } else if (req.url === "/livez") {
      res.writeHead(200).end("ok");
    } else if (req.url === "/readyz") {
      if (shuttingDown || !worker.isRunning()) throw new Error("not running");
      await Promise.all([pool.query("SELECT 1"), connection.ping()]);
      res.writeHead(200).end("ok");
    } else {
      res.writeHead(404).end();
    }
  } catch (err) {
    res.writeHead(503).end((err as Error).message);
  }
});
probes.listen(config.WORKER_METRICS_PORT, "0.0.0.0");

// ---- Graceful shutdown: finish in-flight jobs (up to the grace period), then exit ----
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("SIGTERM: finishing in-flight jobs");
  const force = setTimeout(() => process.exit(1), config.SHUTDOWN_GRACE_SECONDS * 1000);
  force.unref();
  try {
    await worker.close(); // waits for active jobs; unfinished ones are retried by another pod
    await Promise.allSettled([queue.close(), pool.end()]);
    probes.close();
    await connection.quit().catch(() => {});
  } finally {
    process.exit(0);
  }
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
console.log(`worker started (concurrency=${config.WORKER_CONCURRENCY}, rate=${config.WORKER_RATE_MAX}/min, metrics :${config.WORKER_METRICS_PORT})`);
