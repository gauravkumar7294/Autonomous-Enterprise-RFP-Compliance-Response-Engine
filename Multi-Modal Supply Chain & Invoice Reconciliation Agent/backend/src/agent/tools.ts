/**
 * The copilot's tools. All of them read; none of them writes. `propose_decision` does not decide
 * anything: it hands the analyst a pre-filled decision that they must confirm in the UI, which then
 * calls the normal decision endpoint (same validation, same audit trail, same Temporal signal).
 *
 * Text extracted from vendor documents is vendor-controlled. It is returned inside an
 * `untrusted_document_text` field so the system prompt can tell the model to treat it as data.
 */
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import * as repo from "../db/repo.js";
import { agentToolCalls } from "../core/metrics.js";

export interface DecisionProposal {
  runId: string;
  poNumber: string;
  invoiceNumber: string | null;
  decision: "APPROVE_SHORT_PAY" | "APPROVE_FULL" | "REJECT";
  rationale: string;
  recommendedPayable: string | null;
  currency: string | null;
}

export interface ToolEvents {
  onToolStart(name: string, input: unknown): void;
  onToolEnd(name: string, ok: boolean, summary: string): void;
  onProposal(p: DecisionProposal): void;
}

const MAX_TEXT = 600;
const clip = (s: unknown, n = MAX_TEXT) => (typeof s === "string" && s.length > n ? `${s.slice(0, n)}…` : s);

/** Handwriting notes and unreadable spots: the vendor-written parts of a document, clipped. */
function documentNotes(doc: repo.DocumentRow | null) {
  if (!doc) return null;
  const data = doc.raw_extraction?.data as { handwriting?: Array<Record<string, unknown>>; legibility_issues?: string[] } | undefined;
  return {
    id: doc.id,
    type: doc.doc_type,
    status: doc.status,
    filename: doc.original_filename,
    extractor: doc.extractor,
    extraction_confidence: doc.extraction_confidence,
    handwriting_detected: doc.handwriting_detected,
    untrusted_document_text: {
      handwriting: (data?.handwriting ?? []).slice(0, 12).map((h) => ({
        kind: h.kind,
        text: clip(h.text, 200),
        interpretation: clip(h.interpretation, 300),
        applies_to_sku: h.applies_to_sku,
        page: h.page,
      })),
      legibility_issues: (data?.legibility_issues ?? []).slice(0, 10).map((s) => clip(s, 200)),
    },
  };
}

/** Wraps a tool body: emits start/end events, counts calls, and turns throws into readable errors. */
function instrument<I>(events: ToolEvents, name: string, body: (input: I) => Promise<unknown>) {
  return async (input: I) => {
    events.onToolStart(name, input);
    try {
      const out = await body(input);
      const text = JSON.stringify(out);
      agentToolCalls.inc({ tool: name, outcome: "ok" });
      events.onToolEnd(name, true, `${Math.round(text.length / 100) / 10} KB`);
      return text;
    } catch (err) {
      agentToolCalls.inc({ tool: name, outcome: "error" });
      const message = (err as Error).message;
      events.onToolEnd(name, false, message);
      // Returned (not thrown) so the model sees the failure and can recover or explain it.
      return JSON.stringify({ error: message });
    }
  };
}

const runId = z.uuid().describe("Reconciliation run id (UUID), as returned by list_reconciliations");

export function buildTools(events: ToolEvents) {
  return [
    betaZodTool({
      eager_input_streaming: true,
      name: "get_queue_summary",
      description:
        "Current totals for the accounts-payable queue: how many invoices are matched, waiting for review (exceptions) or resolved, the open variance on exceptions, the amount auto-approved, and how many documents are still in intake or need triage. Call this for any question about overall workload or status.",
      inputSchema: z.object({}),
      run: instrument(events, "get_queue_summary", async () => repo.runStats()),
    }),

    betaZodTool({
      eager_input_streaming: true,
      name: "list_reconciliations",
      description:
        "List reconciliation runs (one per invoice), exceptions first, newest first. Filter by status and/or a search string that matches PO number, invoice number or vendor name. Returns ids, amounts, variance and the discrepancy codes of each run; use get_reconciliation for the full evidence of one run.",
      inputSchema: z.object({
        status: z.enum(["MATCHED", "EXCEPTION", "RESOLVED"]).optional().describe("Omit for all statuses"),
        search: z.string().trim().min(1).max(100).optional(),
        limit: z.number().int().min(1).max(50).optional().describe("Default 20"),
      }),
      run: instrument(events, "list_reconciliations", async ({ status, search, limit }) => {
        const rows = await repo.listRuns({ status, q: search, limit: limit ?? 20 });
        return rows.map((r) => ({
          id: r.id,
          status: r.status,
          resolution: r.resolution,
          po_number: r.po_number,
          vendor: (r as { vendor_name?: string | null }).vendor_name ?? r.vendor_id,
          vendor_id: r.vendor_id,
          invoice_number: r.invoice_number,
          currency: r.currency,
          invoice_total: r.invoice_total,
          recommended_payable: r.recommended_payable,
          variance: r.variance_amount,
          findings: r.discrepancies.map((d) => `${d.severity}:${d.code}`),
          received_at: r.created_at,
        }));
      }),
    }),

    betaZodTool({
      eager_input_streaming: true,
      name: "get_reconciliation",
      description:
        "Full evidence for one reconciliation run: every discrepancy (with expected vs actual and the variance), the line-by-line 3-way match (ordered / received / billed quantity and PO vs invoice unit price), totals, the matching policy that applied, handwriting found on the invoice and bill of lading, and the audit trail. Use it before explaining, summarizing or recommending a decision on a run.",
      inputSchema: z.object({ run_id: runId }),
      run: instrument(events, "get_reconciliation", async ({ run_id }) => {
        const run = await repo.getRun(run_id);
        if (!run) throw new Error(`No reconciliation run ${run_id}`);
        const [invoice, bol, trail] = await Promise.all([
          repo.getDocument(run.invoice_doc_id),
          run.bol_doc_id ? repo.getDocument(run.bol_doc_id) : Promise.resolve(null),
          repo.auditTrail({ runId: run.id, documentIds: [run.invoice_doc_id, ...(run.bol_doc_id ? [run.bol_doc_id] : [])] }),
        ]);
        const m = run.match_result;
        return {
          id: run.id,
          status: run.status,
          resolution: run.resolution,
          resolved_by: run.resolved_by,
          po_number: run.po_number,
          vendor_id: run.vendor_id,
          invoice_number: run.invoice_number,
          summary: m.summary,
          totals: m.totals,
          policy: m.policy,
          discrepancies: m.discrepancies,
          lines: m.lines,
          ticket_url: run.ticket_url,
          invoice: documentNotes(invoice),
          bill_of_lading: bol ? documentNotes(bol) : "No bill of lading received yet",
          audit_trail: trail.slice(-25).map((a) => ({ at: a.created_at, actor: a.actor, action: a.action, notes: clip(a.notes, 300) })),
        };
      }),
    }),

    betaZodTool({
      eager_input_streaming: true,
      name: "get_purchase_order",
      description: "The purchase order from the ERP: vendor, currency, freight allowance, status and every line (SKU, description, ordered quantity, agreed unit price).",
      inputSchema: z.object({ po_number: z.string().trim().min(1).max(64) }),
      run: instrument(events, "get_purchase_order", async ({ po_number }) => {
        const po = await repo.getPurchaseOrder(po_number);
        if (!po) throw new Error(`No purchase order ${po_number}`);
        return po;
      }),
    }),

    betaZodTool({
      eager_input_streaming: true,
      name: "get_vendor_history",
      description:
        "A vendor's track record: how many invoices were reconciled, how many raised exceptions, were rejected or short-paid, total billed and total variance, and their most recent runs with discrepancy codes. Use it to judge whether an issue is a pattern.",
      inputSchema: z.object({ vendor_id: z.string().trim().min(1).max(64) }),
      run: instrument(events, "get_vendor_history", async ({ vendor_id }) => {
        const h = await repo.vendorHistory(vendor_id);
        if (!h.vendor) throw new Error(`No vendor ${vendor_id}`);
        return h;
      }),
    }),

    betaZodTool({
      eager_input_streaming: true,
      name: "list_intake_documents",
      description:
        "Documents in intake (uploaded, e-mailed or dropped in S3): type, status, PO number found, extractor and confidence. Filter by status, e.g. NEEDS_TRIAGE for documents the pipeline could not classify or read.",
      inputSchema: z.object({
        status: z.enum(["RECEIVED", "PROCESSING", "EXTRACTED", "NEEDS_TRIAGE", "FAILED"]).optional(),
        limit: z.number().int().min(1).max(50).optional().describe("Default 20"),
      }),
      run: instrument(events, "list_intake_documents", async ({ status, limit }) => {
        const docs = await repo.listDocuments({ status, limit: limit ?? 20 });
        return docs.map((d) => ({
          id: d.id,
          type: d.doc_type,
          status: d.status,
          po_number: d.po_number,
          filename: d.original_filename,
          source: d.source,
          extractor: d.extractor,
          confidence: d.extraction_confidence,
          error: clip(d.error, 300),
          received_at: d.created_at,
        }));
      }),
    }),

    betaZodTool({
      eager_input_streaming: true,
      name: "propose_decision",
      description:
        "Offer the analyst a pre-filled decision for one EXCEPTION run. This does NOT approve, reject or pay anything: the analyst sees a card with your proposal and must confirm it themselves. APPROVE_SHORT_PAY pays the recommended payable (what was received, at PO prices); APPROVE_FULL pays the full invoice despite the discrepancy and needs a rationale of at least 10 characters; REJECT pays nothing. Only call this after get_reconciliation on the same run, and only when the analyst asks what to do or asks you to prepare a decision.",
      inputSchema: z.object({
        run_id: runId,
        decision: z.enum(["APPROVE_SHORT_PAY", "APPROVE_FULL", "REJECT"]),
        rationale: z.string().trim().min(10).max(1500).describe("Why, citing the specific discrepancies and amounts. Becomes the decision notes."),
      }),
      run: instrument(events, "propose_decision", async ({ run_id, decision, rationale }) => {
        const run = await repo.getRun(run_id);
        if (!run) throw new Error(`No reconciliation run ${run_id}`);
        if (run.status !== "EXCEPTION") throw new Error(`Run is ${run.status}; only exceptions take a decision`);
        if (decision === "APPROVE_SHORT_PAY" && Number(run.recommended_payable ?? 0) <= 0) {
          throw new Error("Nothing is payable on this invoice; short-pay is not possible (consider REJECT)");
        }
        events.onProposal({
          runId: run.id,
          poNumber: run.po_number,
          invoiceNumber: run.invoice_number,
          decision,
          rationale,
          recommendedPayable: run.recommended_payable,
          currency: run.currency,
        });
        return { proposed: true, note: "Shown to the analyst for confirmation. Nothing has been submitted." };
      }),
    }),
  ];
}
