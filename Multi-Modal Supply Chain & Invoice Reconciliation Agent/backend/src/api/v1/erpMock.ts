/**
 * Mock ERP (NetSuite / SAP stand-in) under /erp/v1:
 *  GET  /erp/v1/purchase-orders/:po   PO header + lines
 *  POST /erp/v1/payments              payment posting, idempotent on the Idempotency-Key header
 */
import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { config } from "../../core/config.js";
import * as repo from "../../db/repo.js";

const Payment = z.object({
  poNumber: z.string(),
  vendorId: z.string(),
  invoiceNumber: z.string(),
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  currency: z.string().length(3),
  paymentType: z.enum(["FULL", "SHORT_PAY"]),
  approvedBy: z.string(),
  reconciliationRunId: z.uuid(),
  discrepancyCodes: z.array(z.string()).default([]),
});

function authorised(req: FastifyRequest) {
  const a = Buffer.from(String(req.headers["x-api-key"] ?? ""));
  const b = Buffer.from(config.ERP_API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function erpMockRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (req, reply) => {
    if (!authorised(req)) return reply.code(401).send({ error: "Invalid ERP API key" });
  });

  app.get<{ Params: { po: string } }>("/purchase-orders/:po", async (req, reply) => {
    const po = await repo.getPurchaseOrder(req.params.po);
    return po ?? reply.code(404).send({ error: `PO ${req.params.po} not found` });
  });

  app.post("/payments", async (req, reply) => {
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || !key) return reply.code(400).send({ error: "Idempotency-Key header is required" });
    const body = Payment.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: z.prettifyError(body.error) });
    const po = await repo.getPurchaseOrder(body.data.poNumber);
    if (!po) return reply.code(422).send({ error: `Unknown PO ${body.data.poNumber}` });
    const result = await repo.insertErpPayment({ idempotencyKey: key, ...body.data, payload: body.data });
    return reply.code(result.created ? 201 : 200).send(result);
  });
}
