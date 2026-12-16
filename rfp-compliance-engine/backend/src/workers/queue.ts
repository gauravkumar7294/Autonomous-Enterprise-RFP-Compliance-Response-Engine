import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { config } from "../core/config.js";

export const QUEUE_NAME = "rfp-engine";

export type JobData =
  | { kind: "ingest-doc"; docId: string; storageKey: string; filename: string; domain: string; autoTag?: boolean }
  | { kind: "autotag-doc"; docId: string; apply: boolean }
  | { kind: "insights"; projectId: string }
  | { kind: "redraft-flagged"; projectId?: string; reason: string }
  | { kind: "expiry-watch" }
  | { kind: "parse-rfp"; projectId: string }
  | { kind: "draft-question"; questionId: string }
  | { kind: "export-rfp"; projectId: string };

export const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

export const queue = new Queue<JobData>(QUEUE_NAME, {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  },
});

export const enqueue = (data: JobData, jobId?: string) => queue.add(data.kind, data, jobId ? { jobId } : undefined);

export const enqueueMany = (items: JobData[]) => queue.addBulk(items.map((data) => ({ name: data.kind, data })));
