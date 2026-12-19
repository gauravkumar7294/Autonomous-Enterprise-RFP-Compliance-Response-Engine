/** Types shared by workflows, activities and the API. Type-only: safe to import from workflow code. */
import type { Duration } from "@temporalio/common";

export type ExtractableDocType = "INVOICE" | "BOL";

export interface DocumentReady {
  documentId: string;
  docType: ExtractableDocType;
}

export type DecisionKind = "APPROVE_SHORT_PAY" | "APPROVE_FULL" | "REJECT";

export interface DecisionSignal {
  runId: string;
  decision: DecisionKind;
  actor: string;
  notes: string;
}

export interface ReconcilePoInput {
  poNumber: string;
  bolWaitTimeout: Duration; // e.g. "72 hours"
  reminderInterval: Duration;
  idleClose: Duration;
}

export interface InvoiceProgress {
  phase: InvoicePhase;
  runId: string | null;
  status: string | null;
  decision: DecisionKind | null;
}

export type InvoicePhase =
  | "AWAITING_BOL"
  | "MATCHING"
  | "POSTING_PAYMENT"
  | "AWAITING_DECISION"
  | "APPLYING_DECISION"
  | "DONE";

export interface PoWorkflowState {
  poNumber: string;
  bolDocumentId: string | null;
  queuedInvoices: string[];
  invoices: Record<string, InvoiceProgress>;
}

export interface IntakeResult {
  documentId: string;
  status: "ROUTED" | "FILED" | "NEEDS_TRIAGE";
  docType: string;
  poNumber: string | null;
  poWorkflowId: string | null;
  reason?: string;
}

export const poWorkflowId = (normalisedPo: string) => `reconcile-po-${normalisedPo}`;
export const intakeWorkflowId = (documentId: string) => `intake-${documentId}`;
