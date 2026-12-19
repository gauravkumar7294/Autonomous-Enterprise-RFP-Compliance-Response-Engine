/**
 * ERP client (NetSuite/SAP stand-in). Talks HTTP to ERP_BASE_URL, which by default is the mock ERP
 * served by this API under /erp/v1, so swapping in a real ERP adapter only changes this file.
 */
import { config } from "../core/config.js";
import type { PurchaseOrder } from "../schemas/reconciliation.js";

const headers = { "Content-Type": "application/json", "X-API-Key": config.ERP_API_KEY };

export async function fetchPurchaseOrder(poNumber: string): Promise<PurchaseOrder | null> {
  const res = await fetch(`${config.ERP_BASE_URL}/purchase-orders/${encodeURIComponent(poNumber)}`, { headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`ERP PO lookup failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as PurchaseOrder;
}

export interface PaymentRequest {
  idempotencyKey: string;
  poNumber: string;
  vendorId: string;
  invoiceNumber: string;
  amount: string;
  currency: string;
  paymentType: "FULL" | "SHORT_PAY";
  approvedBy: string;
  reconciliationRunId: string;
  discrepancyCodes: string[];
}

export async function postPayment(p: PaymentRequest): Promise<{ id: string; created: boolean }> {
  const res = await fetch(`${config.ERP_BASE_URL}/payments`, {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": p.idempotencyKey },
    body: JSON.stringify(p),
  });
  if (!res.ok) throw new Error(`ERP payment posting failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { id: string; created: boolean };
}
