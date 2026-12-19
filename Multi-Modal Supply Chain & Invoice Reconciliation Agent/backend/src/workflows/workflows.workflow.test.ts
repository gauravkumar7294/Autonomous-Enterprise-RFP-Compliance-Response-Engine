/**
 * Workflow tests against Temporal's time-skipping test server with mocked activities.
 * Run with `npm run test:workflows -w backend` (needs the Temporal native core: Linux/macOS/Windows
 * without application-control restrictions; `make test` runs it in a container).
 */
import { fileURLToPath } from "node:url";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as activities from "./activities.js";
import type { ReconcilePoInput } from "./types.js";
import { documentIntakeWorkflow, documentReadySignal, humanDecisionSignal, poStateQuery, reconcilePoWorkflow } from "./workflows.js";

type Acts = typeof activities;
type Call = { name: string; args: unknown };

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
}, 120_000);
afterAll(async () => {
  await env?.teardown();
});

const workflowsPath = fileURLToPath(new URL("./workflows.ts", import.meta.url));
const INPUT: ReconcilePoInput = { poNumber: "PO-2026-0001", bolWaitTimeout: "72 hours", reminderInterval: "24 hours", idleClose: "1 hour" };

function mockActivities(overrides: Partial<Record<keyof Acts, (...a: never[]) => unknown>>) {
  const calls: Call[] = [];
  const base: Record<string, (input: unknown) => Promise<unknown>> = {
    preprocessDocument: async () => ({ docType: "INVOICE", poNumber: "PO-2026-0001", pageCount: 1 }),
    extractDocument: async () => ({ poNumber: "PO-2026-0001", confidence: 0.97, handwritingDetected: false }),
    markNeedsTriage: async () => undefined,
    fileReferenceDocument: async () => undefined,
    routeToPoWorkflow: async () => ({ poNumber: "PO-2026-0001", workflowId: "reconcile-po-PO20260001" }),
    loadPoDocuments: async () => ({ invoiceIds: ["inv-1"], bolId: "bol-1" }),
    runThreeWayMatch: async () => ({ runId: "run-1", status: "MATCHED", summary: "ok" }),
    postPaymentToErp: async () => ({ paymentId: "pay-1" }),
    finalizeRun: async () => undefined,
    notifyException: async () => ({ ticketUrl: null }),
  };
  const merged = { ...base, ...(overrides as Record<string, (input: unknown) => Promise<unknown>>) };
  const recorded = Object.fromEntries(
    Object.entries(merged).map(([name, fn]) => [
      name,
      async (input: unknown) => {
        calls.push({ name, args: input });
        return fn(input);
      },
    ]),
  );
  return { activities: recorded, calls };
}

async function withWorker<T>(acts: Record<string, unknown>, fn: (taskQueue: string) => Promise<T>): Promise<T> {
  const taskQueue = `test-${Math.random().toString(36).slice(2)}`;
  const worker = await Worker.create({ connection: env.nativeConnection, taskQueue, workflowsPath, activities: acts });
  return worker.runUntil(fn(taskQueue));
}

async function untilAsync(predicate: () => Promise<boolean>, ms = 20_000) {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > ms) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 50));
  }
}
const names = (calls: Call[]) => calls.map((c) => c.name);
async function until(predicate: () => boolean, ms = 20_000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > ms) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("documentIntakeWorkflow", () => {
  it("renders, extracts and routes an invoice to its PO workflow", async () => {
    const { activities, calls } = mockActivities({});
    const result = await withWorker(activities, (taskQueue) =>
      env.client.workflow.execute(documentIntakeWorkflow, { taskQueue, workflowId: "intake-1", args: [{ documentId: "doc-1" }] }),
    );
    expect(result.status).toBe("ROUTED");
    expect(names(calls)).toEqual(["preprocessDocument", "extractDocument", "routeToPoWorkflow"]);
  });

  it("sends unreadable or unclassifiable documents to triage", async () => {
    const { activities, calls } = mockActivities({ preprocessDocument: async () => ({ docType: "UNKNOWN", poNumber: null, pageCount: 1 }) });
    const result = await withWorker(activities, (taskQueue) =>
      env.client.workflow.execute(documentIntakeWorkflow, { taskQueue, workflowId: "intake-2", args: [{ documentId: "doc-2" }] }),
    );
    expect(result.status).toBe("NEEDS_TRIAGE");
    expect(names(calls)).toContain("markNeedsTriage");
  });

  it("triages a document whose extraction keeps failing", async () => {
    const { ApplicationFailure } = await import("@temporalio/common");
    const { activities } = mockActivities({
      extractDocument: async () => {
        throw ApplicationFailure.create({ message: "model declined", type: "NonRetryableDocumentError", nonRetryable: true });
      },
    });
    const result = await withWorker(activities, (taskQueue) =>
      env.client.workflow.execute(documentIntakeWorkflow, { taskQueue, workflowId: "intake-3", args: [{ documentId: "doc-3" }] }),
    );
    expect(result.status).toBe("NEEDS_TRIAGE");
    expect(result.reason).toContain("model declined");
  });
});

describe("reconcilePoWorkflow", () => {
  it("auto-approves a matched invoice, posts the payment and closes when idle", async () => {
    const { activities, calls } = mockActivities({});
    const state = await withWorker(activities, (taskQueue) =>
      env.client.workflow.execute(reconcilePoWorkflow, { taskQueue, workflowId: "po-auto", args: [INPUT] }),
    );
    expect(names(calls)).toEqual(["loadPoDocuments", "runThreeWayMatch", "postPaymentToErp", "finalizeRun"]);
    expect(calls[2]!.args).toMatchObject({ mode: "FULL", actor: "SYSTEM_AGENT" });
    expect(calls[3]!.args).toMatchObject({ resolution: "AUTO_APPROVED" });
    expect(state.invoices["inv-1"]!.phase).toBe("DONE");
  });

  it("pauses on an exception until a human decides, then short-pays", async () => {
    const { activities, calls } = mockActivities({
      runThreeWayMatch: async () => ({ runId: "run-x", status: "EXCEPTION", summary: "qty variance" }),
    });
    await withWorker(activities, async (taskQueue) => {
      const handle = await env.client.workflow.start(reconcilePoWorkflow, { taskQueue, workflowId: "po-exc", args: [INPUT] });
      await untilAsync(async () => (await handle.query(poStateQuery)).invoices["inv-1"]?.phase === "AWAITING_DECISION");
      expect(names(calls)).not.toContain("postPaymentToErp");

      await handle.signal(humanDecisionSignal, { runId: "run-x", decision: "APPROVE_SHORT_PAY", actor: "ap@company.com", notes: "pay received qty" });
      await handle.result();
    });
    const pay = calls.find((c) => c.name === "postPaymentToErp")!;
    expect(pay.args).toMatchObject({ runId: "run-x", mode: "SHORT_PAY", actor: "ap@company.com" });
    expect(calls.find((c) => c.name === "finalizeRun")!.args).toMatchObject({ resolution: "APPROVED_SHORT_PAY", actor: "ap@company.com" });
  });

  it("rejects without posting a payment", async () => {
    const { activities, calls } = mockActivities({
      runThreeWayMatch: async () => ({ runId: "run-r", status: "EXCEPTION", summary: "duplicate" }),
    });
    await withWorker(activities, async (taskQueue) => {
      const handle = await env.client.workflow.start(reconcilePoWorkflow, { taskQueue, workflowId: "po-rej", args: [INPUT] });
      await until(() => names(calls).includes("notifyException"));
      await handle.signal(humanDecisionSignal, { runId: "run-r", decision: "REJECT", actor: "ap@company.com", notes: "duplicate" });
      await handle.result();
    });
    expect(names(calls)).not.toContain("postPaymentToErp");
    expect(calls.find((c) => c.name === "finalizeRun")!.args).toMatchObject({ resolution: "REJECTED" });
  });

  it("re-notifies finance while a decision is outstanding", async () => {
    let reminders = 0;
    const { activities, calls } = mockActivities({
      runThreeWayMatch: async () => ({ runId: "run-m", status: "EXCEPTION", summary: "price" }),
      notifyException: async (input: { reminder: boolean }) => {
        if (input.reminder) reminders++;
        return { ticketUrl: null };
      },
    });
    await withWorker(activities, async (taskQueue) => {
      const handle = await env.client.workflow.start(reconcilePoWorkflow, { taskQueue, workflowId: "po-remind", args: [INPUT] });
      await until(() => names(calls).includes("notifyException"));
      await env.sleep("50 hours"); // two reminder intervals pass in test time
      await until(() => reminders >= 2);
      await handle.signal(humanDecisionSignal, { runId: "run-m", decision: "REJECT", actor: "ap@company.com", notes: "" });
      await handle.result();
    });
    expect(reminders).toBeGreaterThanOrEqual(2);
  });

  it("holds an invoice until its Bill of Lading arrives", async () => {
    const { activities, calls } = mockActivities({ loadPoDocuments: async () => ({ invoiceIds: ["inv-9"], bolId: null }) });
    await withWorker(activities, async (taskQueue) => {
      const handle = await env.client.workflow.start(reconcilePoWorkflow, { taskQueue, workflowId: "po-bol", args: [INPUT] });
      await untilAsync(async () => (await handle.query(poStateQuery)).invoices["inv-9"]?.phase === "AWAITING_BOL");
      expect(names(calls)).not.toContain("runThreeWayMatch");
      await handle.signal(documentReadySignal, { documentId: "bol-late", docType: "BOL" });
      await handle.result();
    });
    expect(calls.find((c) => c.name === "runThreeWayMatch")!.args).toMatchObject({ invoiceDocId: "inv-9", bolDocId: "bol-late" });
  });

  it("matches without a BOL after the wait times out (the reconciler then blocks it)", async () => {
    const { activities, calls } = mockActivities({ loadPoDocuments: async () => ({ invoiceIds: ["inv-7"], bolId: null }) });
    await withWorker(activities, (taskQueue) => env.client.workflow.execute(reconcilePoWorkflow, { taskQueue, workflowId: "po-nobol", args: [INPUT] }));
    expect(calls.find((c) => c.name === "runThreeWayMatch")!.args).toMatchObject({ invoiceDocId: "inv-7", bolDocId: null });
  });
});
