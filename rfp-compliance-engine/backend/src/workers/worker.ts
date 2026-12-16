import { Worker } from "bullmq";
import { aiEnabled, slackEnabled } from "../core/config.js";
import { query } from "../core/database.js";
import { getObject } from "../core/storage.js";
import { audit } from "../db/audit.js";
import { autoTagDocument, generateInsights } from "../services/aiAssist.js";
import { indexDocument } from "../services/docIngestor.js";
import { draftQuestion, exportRfp, parseRfp, redraftFlagged } from "../services/rfpWorkflow.js";
import { getSettings } from "../services/settings.js";
import { postMessage } from "../services/slackNotifier.js";
import { connection, enqueue, queue, QUEUE_NAME, type JobData } from "./queue.js";

/** Background worker: long-running parse/draft/export and AI automation jobs never block the API. */

async function afterIndexed(d: Extract<JobData, { kind: "ingest-doc" }>) {
  const settings = await getSettings();
  if (aiEnabled() && (d.autoTag || settings.auto_tag_documents)) {
    await enqueue({ kind: "autotag-doc", docId: d.docId, apply: Boolean(d.autoTag) });
  }
  // New evidence may answer rows that were stuck in review.
  if (settings.auto_redraft_on_kb_update) {
    await enqueue({ kind: "redraft-flagged", reason: `knowledge document ${d.filename} indexed` });
  }
}

async function expiryWatch() {
  const { expiry_alert_days: days } = await getSettings();
  if (days <= 0) return { alerted: 0 };
  const docs = await query<{ id: string; title: string; expires_at: string }>(
    `SELECT id, title, expires_at::text FROM knowledge_documents
     WHERE status='INDEXED' AND expires_at IS NOT NULL
       AND expires_at > CURRENT_DATE AND expires_at <= CURRENT_DATE + $1::int`,
    [days],
  );
  for (const d of docs) await audit("knowledge_document", d.id, "EXPIRING_SOON", { expires_at: d.expires_at });
  if (docs.length && slackEnabled()) {
    const lines = docs.map((d) => `• *${d.title}* expires ${d.expires_at}`).join("\n");
    await postMessage(`:hourglass: ${docs.length} knowledge document(s) expire within ${days} days and will stop being cited:\n${lines}`).catch(() => {});
  }
  return { alerted: docs.length };
}

const worker = new Worker<JobData>(
  QUEUE_NAME,
  async (job) => {
    const d = job.data;
    switch (d.kind) {
      case "ingest-doc": {
        const chunks = await indexDocument(d.docId, await getObject(d.storageKey), d.filename, d.domain);
        await afterIndexed(d);
        return { chunks };
      }
      case "autotag-doc":
        return autoTagDocument(d.docId, d.apply);
      case "parse-rfp":
        return parseRfp(d.projectId);
      case "draft-question":
        return draftQuestion(d.questionId);
      case "export-rfp":
        return { key: await exportRfp(d.projectId) };
      case "insights":
        return generateInsights(d.projectId);
      case "redraft-flagged":
        return { requeued: await redraftFlagged(d.projectId, d.reason) };
      case "expiry-watch":
        return expiryWatch();
    }
  },
  {
    connection,
    concurrency: 5,
    // Respect LLM rate limits: at most 60 jobs started per minute per worker.
    limiter: { max: 60, duration: 60_000 },
  },
);

// Daily expiry watchdog (idempotent: upsert replaces any existing schedule with this id).
await queue.upsertJobScheduler("expiry-watch", { pattern: "0 8 * * *" }, { name: "expiry-watch", data: { kind: "expiry-watch" } });

worker.on("completed", (job) => console.log(`✓ ${job.name} ${job.id}`));
worker.on("failed", (job, err) => console.error(`✗ ${job?.name} ${job?.id}: ${err.message}`));

const shutdown = async () => {
  await worker.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
console.log("worker started");
