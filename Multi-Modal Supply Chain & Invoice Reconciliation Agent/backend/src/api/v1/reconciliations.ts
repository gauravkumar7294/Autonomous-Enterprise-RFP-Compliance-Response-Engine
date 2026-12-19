/**
 * Audit dashboard API: the exception queue, a run's full evidence (PO, BOL, invoice, boxes, audit
 * trail), and the human decision, which is delivered to the waiting Temporal workflow as a signal.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getTemporalClient } from "../../core/temporal.js";
import * as repo from "../../db/repo.js";
import { HumanDecision } from "../../schemas/reconciliation.js";
import { fetchPurchaseOrder } from "../../services/erpClient.js";
import { humanDecisionSignal, poStateQuery } from "../../workflows/workflows.js";

const ListQuery = z.object({
  status: z.enum(["MATCHED", "EXCEPTION", "RESOLVED"]).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

function publicDocument(doc: repo.DocumentRow | null) {
  if (!doc) return null;
  const { storage_key: _k, ...rest } = doc;
  return {
    ...rest,
    pages: doc.pages.map((p) => ({ ...p, imageUrl: `/api/v1/documents/${doc.id}/pages/${p.page}` })),
    fileUrl: `/api/v1/documents/${doc.id}/file`,
  };
}

export async function reconciliationRoutes(app: FastifyInstance) {
  app.get("/reconciliations", async (req, reply) => {
    const q = ListQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: z.prettifyError(q.error) });
    return { items: await repo.listRuns(q.data) };
  });

  app.get("/reconciliations/stats", async () => repo.runStats());

  app.get<{ Params: { id: string } }>("/reconciliations/:id", async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) return reply.code(400).send({ error: "Invalid id" });
    const run = await repo.getRun(req.params.id);
    if (!run) return reply.code(404).send({ error: "Not found" });
    const [invoice, bol, po] = await Promise.all([
      repo.getDocument(run.invoice_doc_id),
      run.bol_doc_id ? repo.getDocument(run.bol_doc_id) : Promise.resolve(null),
      fetchPurchaseOrder(run.po_number).catch(() => null),
    ]);
    const trail = await repo.auditTrail({ runId: run.id, documentIds: [run.invoice_doc_id, ...(run.bol_doc_id ? [run.bol_doc_id] : [])] });

    let workflow: unknown = null;
    if (run.status === "EXCEPTION") {
      try {
        const client = await getTemporalClient();
        workflow = await client.workflow.getHandle(run.workflow_id).query(poStateQuery);
      } catch {
        workflow = null; // Temporal unreachable or workflow closed: the DB record is still authoritative
      }
    }
    return { run, purchaseOrder: po, invoice: publicDocument(invoice), bol: publicDocument(bol), auditTrail: trail, workflow };
  });

  app.post<{ Params: { id: string } }>("/reconciliations/:id/decision", async (req, reply) => {
    const parsed = HumanDecision.safeParse({ ...(req.body as object), runId: req.params.id });
    if (!parsed.success) return reply.code(400).send({ error: z.prettifyError(parsed.error) });
    const d = parsed.data;
    const run = await repo.getRun(d.runId);
    if (!run) return reply.code(404).send({ error: "Not found" });
    if (run.status !== "EXCEPTION") return reply.code(409).send({ error: `Run is ${run.status}; only exceptions take a decision` });
    if (d.decision === "APPROVE_FULL" && d.notes.length < 10) {
      return reply.code(400).send({ error: "Approving the full amount over a discrepancy needs a justification (≥ 10 characters)" });
    }
    if (d.decision === "APPROVE_SHORT_PAY" && Number(run.recommended_payable ?? 0) <= 0) {
      return reply.code(400).send({ error: "Nothing is payable on this invoice; reject it instead" });
    }

    const client = await getTemporalClient();
    try {
      await client.workflow.getHandle(run.workflow_id).signal(humanDecisionSignal, {
        runId: d.runId,
        decision: d.decision,
        actor: d.actor,
        notes: d.notes,
      });
    } catch (err) {
      return reply.code(502).send({ error: `Could not reach the reconciliation workflow: ${(err as Error).message}` });
    }
    await repo.audit({
      runId: run.id,
      poNumber: run.po_number,
      actor: d.actor,
      action: "DECISION_SUBMITTED",
      notes: `${d.decision}${d.notes ? `: ${d.notes}` : ""}`,
    });
    return reply.code(202).send({ accepted: true, workflowId: run.workflow_id });
  });
}
