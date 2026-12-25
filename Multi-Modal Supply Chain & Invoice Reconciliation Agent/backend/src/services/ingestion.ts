/**
 * Common entry for every channel (manual upload, SendGrid/Postmark e-mail, S3 drop): store the
 * original, record the document, start its durable intake workflow. Starting is idempotent per
 * document, so a webhook retry cannot start the pipeline twice.
 */
import { randomUUID } from "node:crypto";
import { config } from "../core/config.js";
import { putObject, s3Uri } from "../core/storage.js";
import { getTemporalClient } from "../core/temporal.js";
import * as repo from "../db/repo.js";
import { intakeWorkflowId } from "../workflows/types.js";
import { documentIntakeWorkflow } from "../workflows/workflows.js";
import { sha256, sniffContentType } from "./pdfProcessor.js";

export interface InboundFile {
  filename: string;
  contentType?: string;
  bytes: Uint8Array;
}

export interface IngestResult {
  filename: string;
  documentId?: string;
  workflowId?: string;
  duplicateOf?: string[];
  error?: string;
}

export async function ingestFile(file: InboundFile, source: string, sourceRef: string | null): Promise<IngestResult> {
  const contentType = sniffContentType(file.bytes, file.contentType, file.filename);
  if (!contentType) return { filename: file.filename, error: "Unsupported file type (send PDF, PNG, JPEG or TIFF)" };
  if (file.bytes.byteLength > config.MAX_UPLOAD_MB * 1024 * 1024) {
    return { filename: file.filename, error: `File larger than ${config.MAX_UPLOAD_MB} MB` };
  }

  const id = randomUUID();
  const hash = sha256(file.bytes);
  const safeName = file.filename.replace(/[^\w.\-]+/g, "_").slice(-120) || "document";
  const storageKey = `originals/${new Date().toISOString().slice(0, 10)}/${id}/${safeName}`;
  await putObject(storageKey, file.bytes, contentType);
  await repo.insertDocument({
    id,
    source,
    sourceRef,
    filename: file.filename,
    contentType,
    sha256: hash,
    storageKey,
    s3Url: s3Uri(storageKey),
  });
  await repo.audit({
    documentId: id,
    actor: "SYSTEM_AGENT",
    action: "DOCUMENT_RECEIVED",
    notes: `${file.filename} via ${source}${sourceRef ? ` (${sourceRef})` : ""}`,
    payload: { sha256: hash, bytes: file.bytes.byteLength, contentType },
  });

  // Identical files are still processed (the reconciler flags the duplicate with evidence).
  const twins = (await repo.findDocumentsBySha(hash)).filter((docId) => docId !== id);

  const workflowId = intakeWorkflowId(id);
  const client = await getTemporalClient();
  await client.workflow.start(documentIntakeWorkflow, {
    workflowId,
    taskQueue: config.TEMPORAL_TASK_QUEUE,
    args: [{ documentId: id }],
  });
  await repo.updateDocument(id, { workflow_id: workflowId });
  return { filename: file.filename, documentId: id, workflowId, ...(twins.length ? { duplicateOf: twins } : {}) };
}
