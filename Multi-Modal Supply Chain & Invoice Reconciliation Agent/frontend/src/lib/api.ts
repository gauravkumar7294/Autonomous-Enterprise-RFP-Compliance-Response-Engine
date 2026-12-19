/** Typed client for the reconciliation API (backend/src/api/v1). */

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");
export const apiUrl = (path: string) => `${API_URL}${path}`;

export type RunStatus = "MATCHED" | "EXCEPTION" | "RESOLVED";
export type Resolution = "AUTO_APPROVED" | "APPROVED_FULL" | "APPROVED_SHORT_PAY" | "REJECTED" | null;
export type Severity = "BLOCKING" | "WARNING" | "INFO";
export type DocKind = "PO" | "BOL" | "INVOICE";

export interface Discrepancy {
  code: string;
  severity: Severity;
  lineNo: number | null;
  sku: string | null;
  message: string;
  expected: string | null;
  actual: string | null;
  varianceAmount: string | null;
  evidence: Array<{ doc: DocKind; field: string }>;
}

export interface ThreeWayLine {
  sku: string;
  description: string;
  poLineNo: number | null;
  invoiceLineIndex: number | null;
  bolLineIndex: number | null;
  orderedQty: string | null;
  receivedQty: string | null;
  billedQty: string | null;
  poUnitPrice: string | null;
  invoiceUnitPrice: string | null;
  pricePctDiff: string | null;
  billedAmount: string | null;
  payableQty: string;
  payableAmount: string;
  status: "OK" | "VARIANCE" | "INFO";
}

export interface MatchResult {
  status: "MATCHED" | "EXCEPTION";
  discrepancies: Discrepancy[];
  lines: ThreeWayLine[];
  totals: { currency: string; invoiceTotal: string | null; computedInvoiceTotal: string | null; recommendedPayable: string; variance: string };
  summary: string;
  policy: { priceTolerancePct: number; amountTolerance: string; requireReceiverSignature: boolean };
}

export interface RunSummary {
  id: string;
  po_number: string;
  invoice_doc_id: string;
  bol_doc_id: string | null;
  workflow_id: string;
  status: RunStatus;
  resolution: Resolution;
  vendor_id: string | null;
  vendor_name?: string | null;
  invoice_number: string | null;
  currency: string | null;
  invoice_total: string | null;
  recommended_payable: string | null;
  variance_amount: string | null;
  discrepancies: Discrepancy[];
  ticket_url: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface Run extends RunSummary {
  match_result: MatchResult;
  erp_payment_id: string | null;
}

export interface GroundedBox {
  page: number;
  box: [number, number, number, number];
  source: "text_layer" | "ocr" | "vlm";
}

export interface PageInfo {
  page: number;
  width: number;
  height: number;
  hasTextLayer: boolean;
  hasRaster: boolean;
  imageUrl: string;
}

export interface Field<T = string | number> {
  value: T | null;
  page: number | null;
  box: number[] | null;
  confidence: number;
}

export interface Handwriting {
  page: number;
  box: number[] | null;
  text: string;
  kind: string;
  applies_to_sku: string | null;
  interpretation: string;
}

export interface DocumentDetail {
  id: string;
  po_number: string | null;
  doc_type: "PO" | "BOL" | "INVOICE" | "UNKNOWN";
  status: string;
  source: string;
  original_filename: string;
  content_type: string;
  sha256: string;
  page_count: number | null;
  pages: PageInfo[];
  classification: { docType: string; confidence: number; method: string; poNumber: string | null } | null;
  raw_extraction: { doc_type: "INVOICE" | "BOL"; data: Record<string, unknown> & { handwriting?: Handwriting[]; legibility_issues?: string[] } } | null;
  bounding_boxes: Record<string, GroundedBox>;
  handwriting_detected: boolean;
  extraction_confidence: string | null;
  extractor: string | null;
  fileUrl: string;
  created_at: string;
}

export interface PurchaseOrder {
  poNumber: string;
  vendorId: string;
  vendorName: string;
  currency: string;
  freightAllowance: string;
  status: string;
  lines: Array<{ lineNo: number; sku: string; description: string; orderedQty: string; unitPrice: string }>;
}

export interface AuditEntry {
  id: string;
  run_id: string | null;
  document_id: string | null;
  actor: string;
  action: string;
  notes: string | null;
  created_at: string;
}

export interface WorkflowState {
  poNumber: string;
  bolDocumentId: string | null;
  queuedInvoices: string[];
  invoices: Record<string, { phase: string; runId: string | null; status: string | null; decision: string | null }>;
}

export interface RunDetail {
  run: Run;
  purchaseOrder: PurchaseOrder | null;
  invoice: DocumentDetail | null;
  bol: DocumentDetail | null;
  auditTrail: AuditEntry[];
  workflow: WorkflowState | null;
}

export interface Stats {
  total: string;
  matched: string;
  exceptions: string;
  resolved: string;
  open_variance: string;
  auto_approved_amount: string;
  awaiting_extraction: string;
  needs_triage: string;
}

export interface DocumentSummary {
  id: string;
  po_number: string | null;
  doc_type: string;
  status: string;
  source: string;
  original_filename: string;
  page_count: number | null;
  classification: { docType: string; confidence: number; method: string } | null;
  extractor: string | null;
  extraction_confidence: string | null;
  handwriting_detected: boolean;
  error: string | null;
  created_at: string;
}

export interface IngestResult {
  filename: string;
  documentId?: string;
  workflowId?: string;
  duplicateOf?: string[];
  error?: string;
}

export type Decision = "APPROVE_SHORT_PAY" | "APPROVE_FULL" | "REJECT";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), { cache: "no-store", ...init });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

export const api = {
  stats: () => request<Stats>("/api/v1/reconciliations/stats"),
  runs: (params: { status?: RunStatus; q?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set("status", params.status);
    if (params.q) qs.set("q", params.q);
    qs.set("limit", String(params.limit ?? 100));
    return request<{ items: RunSummary[] }>(`/api/v1/reconciliations?${qs}`);
  },
  run: (id: string) => request<RunDetail>(`/api/v1/reconciliations/${id}`),
  decide: (id: string, body: { decision: Decision; actor: string; notes: string }) =>
    request<{ accepted: boolean }>(`/api/v1/reconciliations/${id}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  documents: (params: { status?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set("status", params.status);
    qs.set("limit", String(params.limit ?? 100));
    return request<{ items: DocumentSummary[] }>(`/api/v1/documents?${qs}`);
  },
  upload: (files: File[]) => {
    const form = new FormData();
    for (const f of files) form.append("file", f, f.name);
    return request<{ results: IngestResult[] }>("/api/v1/ingest/upload", { method: "POST", body: form });
  },
};

// ------------------------------------------------------------------------------- AP Copilot

export interface DecisionProposal {
  runId: string;
  poNumber: string;
  invoiceNumber: string | null;
  decision: Decision;
  rationale: string;
  recommendedPayable: string | null;
  currency: string | null;
}

export type CopilotEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; status: "running" | "done" | "error"; detail?: string }
  | { type: "proposal"; proposal: DecisionProposal }
  | { type: "done"; stopReason: string | null; model: string | null }
  | { type: "error"; message: string };

export const copilotStatus = () => request<{ enabled: boolean; model: string | null }>("/api/v1/agent/status");

/**
 * Sends the conversation to the copilot and calls onEvent for every Server-Sent Event until the
 * stream ends. Throws ApiError for HTTP errors (400 / 429 / 503) before streaming starts.
 */
export async function streamCopilot(
  body: { messages: Array<{ role: "user" | "assistant"; content: string }>; context?: { runId?: string } },
  onEvent: (e: CopilotEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(apiUrl("/api/v1/agent/chat"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const b = (await res.json()) as { error?: string };
      if (b.error) message = b.error;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, message);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      let type = "";
      let data = "";
      for (const line of frame.split("\n")) {
        if (line.startsWith("event: ")) type = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (!type || !data) continue; // keep-alive comments
      try {
        onEvent({ type, ...JSON.parse(data) } as CopilotEvent);
      } catch {
        /* malformed frame: skip */
      }
    }
  }
}
