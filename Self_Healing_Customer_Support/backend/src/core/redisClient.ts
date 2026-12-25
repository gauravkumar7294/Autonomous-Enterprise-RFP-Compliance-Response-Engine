/**
 * Redis: webhook de-duplication, the debounced ticket queue, per-ticket run locks, and pub/sub
 * fan-out of live events to every API pod's SSE clients.
 */
import { EventEmitter } from "node:events";
import { Redis } from "ioredis";
import { config } from "./config.js";

let client: Redis | null = null;
export const redis = () => (client ??= new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 }));

export const EVENTS_CHANNEL = "copilot:events";

export type LiveEvent =
  | { type: "ticket.updated"; ticketId: string; status: string }
  | { type: "run.started"; ticketId: string }
  | { type: "run.completed"; ticketId: string; runId: string; decision: string }
  | { type: "approval.updated"; ticketId: string; approvalId: string; status: string }
  | { type: "insights.updated"; ticketId: string; runId: string };

export async function publish(event: LiveEvent): Promise<void> {
  await redis().publish(EVENTS_CHANNEL, JSON.stringify(event));
}

/** One subscriber connection per process, fanned out locally to each open SSE stream. */
const local = new EventEmitter();
local.setMaxListeners(1000);
let subscriber: Redis | null = null;

export async function subscribe(listener: (e: LiveEvent) => void): Promise<() => void> {
  if (!subscriber) {
    subscriber = new Redis(config.REDIS_URL);
    await subscriber.subscribe(EVENTS_CHANNEL);
    subscriber.on("message", (_ch, msg) => {
      try {
        local.emit("event", JSON.parse(msg) as LiveEvent);
      } catch {
        /* ignore malformed */
      }
    });
  }
  local.on("event", listener);
  return () => local.off("event", listener);
}

export async function closeRedis(): Promise<void> {
  await Promise.allSettled([client?.quit(), subscriber?.quit()]);
  client = null;
  subscriber = null;
}
