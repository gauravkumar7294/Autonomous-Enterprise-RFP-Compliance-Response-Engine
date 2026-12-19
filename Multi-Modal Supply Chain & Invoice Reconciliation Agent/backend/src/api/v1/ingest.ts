/**
 * Ingestion endpoints:
 *  POST /api/v1/ingest/upload        manual upload (multipart, one or more files)
 *  POST /api/v1/ingest/sendgrid      SendGrid Inbound Parse webhook (multipart)
 *  POST /api/v1/ingest/postmark      Postmark inbound webhook (JSON, base64 attachments)
 *  POST /api/v1/ingest/s3-event      S3 event notification (direct, via SNS, or via EventBridge)
 * Webhooks authenticate with ?token= or the X-Webhook-Token header (WEBHOOK_TOKEN).
 */
import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { config } from "../../core/config.js";
import { getObject } from "../../core/storage.js";
import { ingestFile, type InboundFile, type IngestResult } from "../../services/ingestion.js";

function tokenOk(req: FastifyRequest): boolean {
  const given = String((req.query as Record<string, unknown>)?.token ?? req.headers["x-webhook-token"] ?? "");
  const a = Buffer.from(given);
  const b = Buffer.from(config.WEBHOOK_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readMultipart(req: FastifyRequest) {
  const files: InboundFile[] = [];
  const fields: Record<string, string> = {};
  for await (const part of req.parts()) {
    if (part.type === "file") {
      const bytes = await part.toBuffer();
      if (bytes.byteLength) files.push({ filename: part.filename || part.fieldname, contentType: part.mimetype, bytes });
    } else {
      fields[part.fieldname] = String(part.value ?? "");
    }
  }
  return { files, fields };
}

const ingestAll = (files: InboundFile[], source: string, ref: string | null) =>
  Promise.all(files.map((f) => ingestFile(f, source, ref).catch((err): IngestResult => ({ filename: f.filename, error: (err as Error).message }))));

const PostmarkBody = z.object({
  From: z.string().optional(),
  Subject: z.string().optional(),
  Attachments: z
    .array(z.object({ Name: z.string(), Content: z.string(), ContentType: z.string().optional() }))
    .default([]),
});

interface S3Pointer {
  bucket: string;
  key: string;
}

/** Accepts S3 notifications in their three common envelopes. */
function s3Pointers(body: unknown): S3Pointer[] {
  const b = body as Record<string, unknown>;
  if (b?.Type === "Notification" && typeof b.Message === "string") return s3Pointers(JSON.parse(b.Message));
  if (b?.source === "aws.s3" && typeof b.detail === "object" && b.detail) {
    const d = b.detail as { bucket?: { name?: string }; object?: { key?: string } };
    return d.bucket?.name && d.object?.key ? [{ bucket: d.bucket.name, key: d.object.key }] : [];
  }
  const records = (b?.Records as Array<{ eventName?: string; s3?: { bucket?: { name?: string }; object?: { key?: string } } }>) ?? [];
  return records
    .filter((r) => !r.eventName || r.eventName.startsWith("ObjectCreated"))
    .map((r) => ({ bucket: r.s3?.bucket?.name ?? "", key: decodeURIComponent((r.s3?.object?.key ?? "").replace(/\+/g, " ")) }))
    .filter((p) => p.bucket && p.key);
}

export async function ingestRoutes(app: FastifyInstance) {
  app.post("/ingest/upload", async (req, reply) => {
    const { files } = await readMultipart(req);
    if (!files.length) return reply.code(400).send({ error: "No files in the request" });
    const results = await ingestAll(files, "upload", (req.headers["x-user-email"] as string) ?? null);
    return reply.code(results.some((r) => r.documentId) ? 202 : 400).send({ results });
  });

  app.post("/ingest/sendgrid", async (req, reply) => {
    if (!tokenOk(req)) return reply.code(401).send({ error: "Invalid webhook token" });
    const { files, fields } = await readMultipart(req);
    const results = await ingestAll(files, "email:sendgrid", fields.from ?? null);
    req.log.info({ from: fields.from, subject: fields.subject, files: files.length }, "SendGrid inbound e-mail");
    // 200 even with no attachments: SendGrid retries on non-2xx and would re-deliver forever.
    return reply.code(200).send({ results });
  });

  app.post("/ingest/postmark", async (req, reply) => {
    if (!tokenOk(req)) return reply.code(401).send({ error: "Invalid webhook token" });
    const body = PostmarkBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid Postmark payload" });
    const files = body.data.Attachments.map((a) => ({
      filename: a.Name,
      contentType: a.ContentType,
      bytes: Buffer.from(a.Content, "base64"),
    }));
    const results = await ingestAll(files, "email:postmark", body.data.From ?? null);
    return reply.code(200).send({ results });
  });

  app.post("/ingest/s3-event", async (req, reply) => {
    if (!tokenOk(req)) return reply.code(401).send({ error: "Invalid webhook token" });
    const body = req.body as Record<string, unknown>;
    if (body?.Type === "SubscriptionConfirmation") {
      // Confirm only genuine SNS URLs.
      const url = String(body.SubscribeURL ?? "");
      if (/^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com\//.test(url)) await fetch(url);
      return reply.code(200).send({ confirmed: true });
    }
    const pointers = s3Pointers(body).filter((p) => !/^(originals|pages)\//.test(p.key)); // never re-ingest our own files
    const results: IngestResult[] = [];
    for (const p of pointers) {
      try {
        const bytes = await getObject(p.key, p.bucket);
        results.push(await ingestFile({ filename: p.key.split("/").pop() ?? p.key, bytes }, "s3", `s3://${p.bucket}/${p.key}`));
      } catch (err) {
        results.push({ filename: p.key, error: (err as Error).message });
      }
    }
    return reply.code(200).send({ results });
  });
}
