import { randomUUID } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { Worker, type Job } from "bullmq";
import { config } from "../core/config.js";
import { jobDuration, jobsTotal } from "../core/metrics.js";
import { processJob } from "./processor.js";
import { connection, queue, QUEUE_NAME, type JobData } from "./queue.js";

/**
 * Serverless job processing (JOB_MODE=serverless, e.g. Vercel's free plan, where no process can
 * run forever). After the API responds, kickDrain() keeps the function alive (waitUntil) and
 * processes queued jobs for up to DRAIN_BUDGET_SECONDS. Jobs stay in the same BullMQ queue, so
 * retries, backoff and job history work as with the long-running worker.
 *
 * Only one drain runs at a time (Redis lock). Work left over when the budget runs out, and
 * retries that are still backing off, are picked up by the drain the next API request starts;
 * the web app polls while jobs run, so processing keeps moving while someone is using it.
 */
const LOCK_KEY = `rfp:${QUEUE_NAME}:drain-lock`;
// Give up waiting for backing-off retries after this long without getting any job.
const IDLE_EXIT_MS = 30_000;

let lastKick = 0;

/** Start a drain in the background of the current request, if jobs are waiting. Cheap to call. */
export function kickDrain(): void {
  if (config.JOB_MODE !== "serverless") return;
  const now = Date.now();
  if (now - lastKick < 3_000) return; // at most one Redis check per instance every 3 s
  lastKick = now;
  waitUntil(maybeDrain().catch((err) => console.error("queue drain failed:", (err as Error).message)));
}

async function maybeDrain(): Promise<void> {
  const counts = await queue.getJobCounts("wait", "delayed", "prioritized");
  if (!counts.wait && !counts.delayed && !counts.prioritized) return;
  const budgetMs = config.DRAIN_BUDGET_SECONDS * 1000;
  const id = randomUUID();
  const locked = await connection.set(LOCK_KEY, id, "PX", budgetMs + 30_000, "NX");
  if (!locked) return; // another instance is already draining
  try {
    await drain(budgetMs);
  } finally {
    if ((await connection.get(LOCK_KEY)) === id) await connection.del(LOCK_KEY);
  }
}

export async function drain(budgetMs: number): Promise<number> {
  const worker = new Worker<JobData>(QUEUE_NAME, null, {
    connection,
    autorun: false,
    // Locks are not renewed in manual mode, so cover the whole budget.
    lockDuration: budgetMs + 30_000,
  });
  // Jobs whose function was killed mid-run go back to "wait" here (and get retried).
  await worker.startStalledCheckTimer().catch(() => {});
  const deadline = Date.now() + budgetMs;
  // Stop starting new jobs this long before the budget ends, so a started job can finish.
  const startCutoffMs = Math.min(60_000, budgetMs / 4);
  let processed = 0;

  const loop = async () => {
    const token = randomUUID();
    let idleSince = 0;
    while (Date.now() < deadline - startCutoffMs) {
      const job = await worker.getNextJob(token, { block: false });
      if (!job) {
        if (!(await queue.getDelayedCount())) return;
        idleSince ||= Date.now();
        if (Date.now() - idleSince > IDLE_EXIT_MS) return;
        await new Promise((r) => setTimeout(r, 2_000));
        continue;
      }
      idleSince = 0;
      await runOne(job, token);
      processed++;
    }
  };

  try {
    await Promise.all(Array.from({ length: config.WORKER_CONCURRENCY }, loop));
  } finally {
    await worker.close();
  }
  return processed;
}

async function runOne(job: Job<JobData>, token: string): Promise<void> {
  const started = Date.now();
  try {
    const result = await processJob(job.data);
    await job.moveToCompleted(result, token, false);
    jobsTotal.inc({ kind: job.name, status: "completed" });
    console.log(`✓ ${job.name} ${job.id}`);
  } catch (err) {
    // Retries with backoff while attempts remain, exactly like the long-running worker.
    await job.moveToFailed(err as Error, token, false);
    jobsTotal.inc({ kind: job.name, status: "failed" });
    console.error(`✗ ${job.name} ${job.id}: ${(err as Error).message}`);
  } finally {
    jobDuration.observe({ kind: job.name }, (Date.now() - started) / 1000);
  }
}
