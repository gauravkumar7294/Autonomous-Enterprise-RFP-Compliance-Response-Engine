import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../core/auth.js";
import { query } from "../core/database.js";
import { putObject } from "../core/storage.js";
import { createDocumentRecord } from "../services/docIngestor.js";
import { enqueue } from "../workers/queue.js";

const DocType = z.enum(["SOC2", "ISO27001", "POLICY", "ARCHITECTURE", "PAST_RFP", "DPA", "OTHER"]);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();

const UploadFields = z.object({
  title: z.string().min(1).optional(),
  doc_type: DocType.default("POLICY"),
  domain: z.string().min(1).default("General"),
  version: z.string().default("1.0"),
  effective_at: IsoDate.default(null),
  expires_at: IsoDate.default(null),
  // "true" -> let the AI fill title/type/domain/version/dates from the document text.
  auto_tag: z.enum(["true", "false"]).default("false"),
});

const admin = { preHandler: requireRole("ADMIN") };

export async function knowledgeRoutes(app: FastifyInstance) {
  app.get("/knowledge", async () =>
    query(
      `SELECT d.id, d.filename, d.title, d.doc_type, d.domain, d.version, d.effective_at, d.expires_at, d.status, d.error,
              d.uploaded_at, d.summary, (d.expires_at IS NOT NULL AND d.expires_at <= CURRENT_DATE) AS expired,
              (SELECT count(*)::int FROM document_chunks c WHERE c.doc_id = d.id) AS chunk_count
       FROM knowledge_documents d ORDER BY d.uploaded_at DESC`,
    ),
  );

  // multipart: file + metadata fields
  app.post("/knowledge", admin, async (req, reply) => {
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: "file is required" });
    const raw: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(file.fields)) {
      const field = Array.isArray(v) ? v[0] : v;
      if (field && field.type === "field") raw[k] = String(field.value) || null;
    }
    const fields = UploadFields.parse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== null)));
    const data = await file.toBuffer();
    const storageKey = await putObject("knowledge", file.filename, data);
    const docId = await createDocumentRecord({
      filename: file.filename,
      title: fields.title ?? file.filename.replace(/\.[^.]+$/, ""),
      docType: fields.doc_type,
      domain: fields.domain,
      version: fields.version,
      effectiveAt: fields.effective_at,
      expiresAt: fields.expires_at,
      storageKey,
    });
    await enqueue({ kind: "ingest-doc", docId, storageKey, filename: file.filename, domain: fields.domain, autoTag: fields.auto_tag === "true" });
    return reply.code(202).send({ id: docId, status: "PROCESSING" });
  });

  app.patch<{ Params: { id: string } }>("/knowledge/:id", admin, async (req) => {
    const body = z.object({ expires_at: IsoDate.optional(), effective_at: IsoDate.optional() }).parse(req.body);
    const [row] = await query(
      `UPDATE knowledge_documents SET
         expires_at   = CASE WHEN $2 THEN $3::date ELSE expires_at END,
         effective_at = CASE WHEN $4 THEN $5::date ELSE effective_at END
       WHERE id=$1 RETURNING *`,
      [req.params.id, body.expires_at !== undefined, body.expires_at ?? null, body.effective_at !== undefined, body.effective_at ?? null],
    );
    return row;
  });

  app.delete<{ Params: { id: string } }>("/knowledge/:id", admin, async (req, reply) => {
    await query("DELETE FROM knowledge_documents WHERE id=$1", [req.params.id]);
    return reply.code(204).send();
  });

  app.get<{ Params: { id: string } }>("/chunks/:id", async (req, reply) => {
    const [row] = await query(
      `SELECT c.id, c.content, c.section_title, c.page_number, d.title AS document_title, d.version, d.doc_type, d.expires_at
       FROM document_chunks c JOIN knowledge_documents d ON d.id = c.doc_id WHERE c.id=$1`,
      [req.params.id],
    );
    return row ?? reply.code(404).send({ error: "not found" });
  });
}
