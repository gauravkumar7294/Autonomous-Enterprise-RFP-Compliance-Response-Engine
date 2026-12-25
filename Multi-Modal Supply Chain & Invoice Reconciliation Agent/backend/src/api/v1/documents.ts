import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getObject, presignedUrl } from "../../core/storage.js";
import * as repo from "../../db/repo.js";

const Id = z.uuid();

export async function documentRoutes(app: FastifyInstance) {
  app.get("/documents", async (req) => {
    const q = req.query as { status?: string; po?: string; limit?: string };
    return { items: await repo.listDocuments({ status: q.status, poNumber: q.po, limit: Math.min(Number(q.limit) || 100, 500) }) };
  });

  app.get<{ Params: { id: string } }>("/documents/:id", async (req, reply) => {
    if (!Id.safeParse(req.params.id).success) return reply.code(400).send({ error: "Invalid id" });
    const doc = await repo.getDocument(req.params.id);
    if (!doc) return reply.code(404).send({ error: "Not found" });
    const { storage_key: _k, ...rest } = doc;
    return {
      ...rest,
      pages: doc.pages.map((p) => ({ ...p, imageUrl: `/api/v1/documents/${doc.id}/pages/${p.page}` })),
      auditTrail: await repo.auditTrail({ documentIds: [doc.id] }),
    };
  });

  // Page images are immutable once rendered: cache aggressively.
  app.get<{ Params: { id: string; page: string } }>("/documents/:id/pages/:page", async (req, reply) => {
    if (!Id.safeParse(req.params.id).success) return reply.code(400).send({ error: "Invalid id" });
    const doc = await repo.getDocument(req.params.id);
    const page = doc?.pages.find((p) => p.page === Number(req.params.page));
    if (!doc || !page) return reply.code(404).send({ error: "Not found" });
    const png = await getObject(page.imageKey);
    return reply.header("Cache-Control", "private, max-age=31536000, immutable").type("image/png").send(png);
  });

  app.get<{ Params: { id: string } }>("/documents/:id/file", async (req, reply) => {
    if (!Id.safeParse(req.params.id).success) return reply.code(400).send({ error: "Invalid id" });
    const doc = await repo.getDocument(req.params.id);
    if (!doc) return reply.code(404).send({ error: "Not found" });
    // ?redirect=1 sends the browser to a short-lived presigned S3 URL instead of streaming through the API.
    if ((req.query as { redirect?: string }).redirect === "1") {
      const url = await presignedUrl(doc.storage_key);
      if (url) return reply.redirect(url);
    }
    const bytes = await getObject(doc.storage_key);
    return reply
      .type(doc.content_type)
      .header("Content-Disposition", `inline; filename="${doc.original_filename.replace(/"/g, "")}"`)
      .send(bytes);
  });
}
