import type { FastifyInstance } from "fastify";
import { AccessRequestInput, createAccessRequest, documentForDownload, publicView } from "../services/trustCenter.js";

/** Unauthenticated Trust Center endpoints for buyers. Only published, unexpired content is exposed. */
export async function publicTrustRoutes(app: FastifyInstance) {
  const hits = new Map<string, number[]>();
  const limited = (ip: string) => {
    const now = Date.now();
    const list = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
    hits.set(ip, list);
    if (list.length >= 5) return true;
    list.push(now);
    return false;
  };

  app.get("/public/trust", async (_req, reply) => {
    const view = await publicView();
    if (!view) return reply.code(404).send({ error: "Trust Center is not published" });
    return view;
  });

  app.post("/public/trust/requests", async (req, reply) => {
    if (limited(req.ip)) return reply.code(429).send({ error: "Too many requests. Try again later." });
    if (!(await publicView())) return reply.code(404).send({ error: "Trust Center is not published" });
    return reply.code(201).send(await createAccessRequest(AccessRequestInput.parse(req.body)));
  });

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>("/public/trust/documents/:id/download", async (req, reply) => {
    if (!(await publicView())) return reply.code(404).send({ error: "Trust Center is not published" });
    const { data, filename } = await documentForDownload(req.params.id, req.query.token);
    const ext = filename.split(".").pop()?.toLowerCase();
    const type = ext === "pdf" ? "application/pdf" : ext === "md" || ext === "txt" ? "text/plain; charset=utf-8" : "application/octet-stream";
    return reply
      .header("Content-Type", type)
      .header("Content-Disposition", `attachment; filename="${filename.replace(/["\r\n]/g, "")}"`)
      .header("Cache-Control", "no-store")
      .send(data);
  });
}
