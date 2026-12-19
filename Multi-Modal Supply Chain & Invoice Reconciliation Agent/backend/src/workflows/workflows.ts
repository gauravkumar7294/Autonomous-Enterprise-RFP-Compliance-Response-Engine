/**
 * Temporal workflows (deterministic code: only @temporalio/workflow and type imports here).
 *
 *  documentIntakeWorkflow  one per incoming file: render -> classify -> extract -> route to its PO.
 *  reconcilePoWorkflow     one per PO (workflow id keyed by PO number): collects the BOL and
 *                          invoices, runs the deterministic 3-way match, posts auto-approved payments,
 *                          and for exceptions waits (consuming no compute) for a finance analyst's
 *                          decision signal, with periodic reminders.
 */
import {
  condition,
  continueAsNew,
  defineQuery,
  defineSignal,
  log,
  proxyActivities,
  setHandler,
  workflowInfo,
} from "@temporalio/workflow";
import type * as activities from "./activities.js";
import type {
  DecisionSignal,
  DocumentReady,
  IntakeResult,
  InvoiceProgress,
  PoWorkflowState,
  ReconcilePoInput,
} from "./types.js";

export const documentReadySignal = defineSignal<[DocumentReady]>("documentReady");
export const humanDecisionSignal = defineSignal<[DecisionSignal]>("humanDecision");
export const poStateQuery = defineQuery<PoWorkflowState>("poState");

// Database / ERP / notification steps: short, retried until they succeed (state must never be lost).
const io = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "2 seconds", backoffCoefficient: 2, maximumInterval: "5 minutes" },
});

// Rendering and VLM extraction: slow, rate-limited, eventually given up on (-> manual triage).
const heavy = proxyActivities<typeof activities>({
  startToCloseTimeout: "15 minutes",
  retry: {
    initialInterval: "10 seconds",
    backoffCoefficient: 2,
    maximumInterval: "5 minutes",
    maximumAttempts: 6,
    nonRetryableErrorTypes: ["NonRetryableDocumentError"],
  },
});

// ------------------------------------------------------------------------------ intake
export async function documentIntakeWorkflow(input: { documentId: string }): Promise<IntakeResult> {
  const { documentId } = input;
  const triage = async (reason: string, docType = "UNKNOWN", poNumber: string | null = null): Promise<IntakeResult> => {
    await io.markNeedsTriage({ documentId, reason });
    return { documentId, status: "NEEDS_TRIAGE", docType, poNumber, poWorkflowId: null, reason };
  };

  let pre: Awaited<ReturnType<typeof activities.preprocessDocument>>;
  try {
    pre = await heavy.preprocessDocument({ documentId });
  } catch (err) {
    return triage(`Could not read the file: ${failureMessage(err)}`);
  }
  if (pre.docType === "UNKNOWN") return triage("Document type could not be determined");
  if (pre.docType === "PO") {
    // The ERP is the source of truth for purchase orders; a PO copy is filed for reference.
    await io.fileReferenceDocument({ documentId, poNumber: pre.poNumber });
    return { documentId, status: "FILED", docType: "PO", poNumber: pre.poNumber, poWorkflowId: null };
  }

  let extracted: Awaited<ReturnType<typeof activities.extractDocument>>;
  try {
    extracted = await heavy.extractDocument({ documentId, docType: pre.docType });
  } catch (err) {
    return triage(`Extraction failed: ${failureMessage(err)}`, pre.docType, pre.poNumber);
  }
  if (!extracted.poNumber) return triage("No purchase-order number found on the document", pre.docType);

  const routed = await io.routeToPoWorkflow({ poNumber: extracted.poNumber, documentId, docType: pre.docType });
  return { documentId, status: "ROUTED", docType: pre.docType, poNumber: routed.poNumber, poWorkflowId: routed.workflowId };
}

// ------------------------------------------------------------------------------ per-PO reconciliation
export async function reconcilePoWorkflow(input: ReconcilePoInput): Promise<PoWorkflowState> {
  const { poNumber } = input;
  const state: PoWorkflowState = { poNumber, bolDocumentId: null, queuedInvoices: [], invoices: {} };
  const decisions = new Map<string, DecisionSignal>();
  let failure: unknown = null;

  const enqueue = (documentId: string) => {
    if (!state.invoices[documentId] && !state.queuedInvoices.includes(documentId)) state.queuedInvoices.push(documentId);
  };

  setHandler(documentReadySignal, (doc) => {
    if (doc.docType === "BOL") state.bolDocumentId = doc.documentId; // latest BOL wins
    else enqueue(doc.documentId);
  });
  setHandler(humanDecisionSignal, (d) => {
    // Buffer by run id: the run is EXCEPTION in the database (so the API accepts decisions) slightly
    // before this workflow reaches its wait, and a fast analyst must not be dropped. First one wins.
    const inv = Object.values(state.invoices).find((i) => i.runId === d.runId);
    if (inv?.phase === "DONE" || decisions.has(d.runId)) {
      log.warn("Ignoring decision: run already decided", { runId: d.runId });
      return;
    }
    decisions.set(d.runId, d);
  });
  setHandler(poStateQuery, () => state);

  // Documents that arrived while no workflow was running for this PO.
  const existing = await io.loadPoDocuments({ poNumber });
  state.bolDocumentId ??= existing.bolId;
  existing.invoiceIds.forEach(enqueue);

  async function handleInvoice(invoiceDocId: string): Promise<void> {
    const inv: InvoiceProgress = { phase: "MATCHING", runId: null, status: null, decision: null };
    state.invoices[invoiceDocId] = inv;
    if (!state.bolDocumentId) {
      inv.phase = "AWAITING_BOL";
      const arrived = await condition(() => state.bolDocumentId !== null, input.bolWaitTimeout);
      if (!arrived) log.info("No Bill of Lading arrived in time; matching without it", { invoiceDocId });
      inv.phase = "MATCHING";
    }
    const run = await io.runThreeWayMatch({
      poNumber,
      invoiceDocId,
      bolDocId: state.bolDocumentId,
      workflowId: workflowInfo().workflowId,
    });
    inv.runId = run.runId;
    inv.status = run.status;
    if (run.status === "RESOLVED") {
      inv.phase = "DONE"; // already handled before a restart
      return;
    }

    if (run.status === "MATCHED") {
      inv.phase = "POSTING_PAYMENT";
      await io.postPaymentToErp({ runId: run.runId, mode: "FULL", actor: "SYSTEM_AGENT" });
      await io.finalizeRun({ runId: run.runId, resolution: "AUTO_APPROVED", actor: "SYSTEM_AGENT", notes: run.summary });
      inv.phase = "DONE";
      return;
    }

    // EXCEPTION: open a ticket, then wait durably for a human. No compute is used while waiting.
    await io.notifyException({ runId: run.runId, reminder: false });
    inv.phase = "AWAITING_DECISION";
    while (!(await condition(() => decisions.has(run.runId), input.reminderInterval))) {
      await io.notifyException({ runId: run.runId, reminder: true });
    }
    const decision = decisions.get(run.runId)!;
    inv.decision = decision.decision;
    inv.phase = "APPLYING_DECISION";
    if (decision.decision !== "REJECT") {
      await io.postPaymentToErp({
        runId: run.runId,
        mode: decision.decision === "APPROVE_FULL" ? "FULL" : "SHORT_PAY",
        actor: decision.actor,
      });
    }
    await io.finalizeRun({
      runId: run.runId,
      resolution: decision.decision === "REJECT" ? "REJECTED" : decision.decision === "APPROVE_FULL" ? "APPROVED_FULL" : "APPROVED_SHORT_PAY",
      actor: decision.actor,
      notes: decision.notes,
    });
    inv.status = "RESOLVED";
    inv.phase = "DONE";
  }

  const active = new Set<string>();
  for (;;) {
    while (state.queuedInvoices.length) {
      const id = state.queuedInvoices.shift()!;
      active.add(id);
      handleInvoice(id)
        .catch((err) => {
          failure ??= err;
        })
        .finally(() => active.delete(id));
    }
    if (active.size > 0) {
      await condition(() => state.queuedInvoices.length > 0 || active.size === 0 || failure !== null);
    } else {
      if (failure !== null) throw failure;
      if (workflowInfo().continueAsNewSuggested) await continueAsNew<typeof reconcilePoWorkflow>(input);
      const woke = await condition(() => state.queuedInvoices.length > 0, input.idleClose);
      if (!woke) break; // nothing pending: close. A later document starts a fresh workflow for this PO.
    }
    if (failure !== null && active.size === 0) throw failure;
  }
  return state;
}

function failureMessage(err: unknown): string {
  let e = err as { message?: string; cause?: unknown } | undefined;
  // ActivityFailure -> ApplicationFailure carries the real message.
  while (e?.cause) e = e.cause as typeof e;
  return e?.message ?? String(err);
}
