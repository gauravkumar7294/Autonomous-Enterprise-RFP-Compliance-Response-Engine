/** Temporal worker process: hosts the workflows and activities on the reconciliation task queue. */
import { fileURLToPath } from "node:url";
import { NativeConnection, Runtime, Worker } from "@temporalio/worker";
import { config } from "../core/config.js";
import { closePools } from "../core/database.js";
import { ensureBucket } from "../core/storage.js";
import { closeTemporalClient, temporalConnectionOptions } from "../core/temporal.js";
import * as activities from "./activities.js";

// Temporal SDK metrics (task-queue poll latency, activity execution latency/failures, sticky cache,
// slots in use) on a Prometheus endpoint that the ServiceMonitor scrapes. Must run before any
// NativeConnection is created.
Runtime.install({
  telemetryOptions: {
    metrics: {
      // Fixed naming so dashboards/alerts can rely on it: counters end in _total, durations in seconds.
      prometheus: {
        bindAddress: `0.0.0.0:${config.WORKER_METRICS_PORT}`,
        countersTotalSuffix: true,
        useSecondsForDurations: true,
      },
      // No task_queue global tag: the SDK already labels worker metrics with it, and a duplicate
      // label makes Prometheus reject the whole scrape.
    },
  },
});

async function connectWithRetry(): Promise<NativeConnection> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await NativeConnection.connect(temporalConnectionOptions());
    } catch (err) {
      if (attempt >= 30) throw err;
      console.log(`Temporal not reachable at ${config.TEMPORAL_ADDRESS} (attempt ${attempt}); retrying...`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function main() {
  await ensureBucket();
  const connection = await connectWithRetry();
  const worker = await Worker.create({
    connection,
    namespace: config.TEMPORAL_NAMESPACE,
    taskQueue: config.TEMPORAL_TASK_QUEUE,
    workflowsPath: fileURLToPath(new URL("./workflows.ts", import.meta.url)),
    activities,
    maxConcurrentActivityTaskExecutions: config.WORKER_MAX_CONCURRENT_ACTIVITIES,
  });
  console.log(
    `Worker polling "${config.TEMPORAL_TASK_QUEUE}" on ${config.TEMPORAL_ADDRESS}; metrics on :${config.WORKER_METRICS_PORT}/metrics`,
  );
  // Worker.run() resolves after SIGINT/SIGTERM once in-flight tasks finish (Kubernetes gives it
  // terminationGracePeriodSeconds), so scale-in never drops an activity halfway.
  await worker.run();
  await closeTemporalClient();
  await connection.close();
  await closePools();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
