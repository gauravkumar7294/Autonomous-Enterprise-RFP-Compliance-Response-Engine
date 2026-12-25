/**
 * Ticket processing for serverless hosts (Vercel), where no worker process runs all the time.
 *
 * With PROCESS_IN_REQUEST=true, a webhook schedules a drain that waits out the debounce window and
 * then runs the due tickets, after the 202 has gone back (waitUntil keeps the function alive).
 * Operator API traffic also kicks a drain now and then, so a ticket re-queued mid-run is never
 * stranded. The Redis queue, locks and debounce are the same ones the Kubernetes worker uses.
 */
import { waitUntil } from "@vercel/functions";
import { config } from "../core/config.js";
import { redis } from "../core/redisClient.js";
import { buildRuntime } from "./runtime.js";
import { processTicket } from "./ticketProcessor.js";
import { drainDue } from "./ticketQueue.js";

let runtime: ReturnType<typeof buildRuntime> | null = null;
const log = (msg: string, extra?: unknown) => console.log(JSON.stringify({ msg, ...((extra as object) ?? {}) }));

async function drainNow(): Promise<void> {
  runtime ??= buildRuntime();
  const rt = runtime;
  const ran = await drainDue({
    redis: redis(),
    lockTtlMs: config.TICKET_LOCK_TTL_MS,
    handle: (ticketId) => processTicket(ticketId, { ...rt, log }),
    onError: (ticketId, err) => log("ticket processing failed", { ticketId, error: err instanceof Error ? err.message : String(err) }),
  });
  if (ran) log("serverless drain ran tickets", { ran });
}

/** Runs the queue once `delayMs` from now, in the background of the current request. */
export function scheduleDrain(delayMs: number): void {
  const work = (async () => {
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    await drainNow();
  })().catch((err) => log("serverless drain failed", { error: err instanceof Error ? err.message : String(err) }));
  waitUntil(work);
}

let lastKick = 0;
/** Throttled drain on ordinary API traffic: at most one every 15 s per function instance. */
export function kickDrain(): void {
  const now = Date.now();
  if (now - lastKick < 15_000) return;
  lastKick = now;
  scheduleDrain(0);
}
