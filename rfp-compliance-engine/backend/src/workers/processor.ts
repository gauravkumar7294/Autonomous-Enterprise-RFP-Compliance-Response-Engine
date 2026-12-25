import { aiEnabled, slackEnabled } from "../core/config.js";
import { query } from "../core/database.js";
import { getObject } from "../core/storage.js";
import { audit } from "../db/audit.js";
import { autoTagDocument, generateInsights } from "../services/aiAssist.js";
import { indexDocument } from "../services/docIngestor.js";
import { draftQuestion, exportRfp, parseRfp, redraftFlagged } from "../services/rfpWorkflow.js";
import { getSettings } from "../services/settings.js";
import { postMessage } from "../services/slackNotifier.js";
import { enqueue, type JobData } from "./queue.js";

/**
 * What each job kind does. Shared by the long-running BullMQ worker (worker.ts) and the
 * serverless queue drain (drain.ts), so both run exactly the same code.
 */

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

export async function processJob(d: JobData): Promise<unknown> {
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
}
