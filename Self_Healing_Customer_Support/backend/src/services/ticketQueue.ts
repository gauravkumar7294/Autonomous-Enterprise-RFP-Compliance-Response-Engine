/**
 * Debounced, lock-protected ticket queue on Redis.
 *
 *   enqueue(ticket)   ZADD queue:tickets <now + debounce> ticketId   (re-adding pushes the time out,
 *                     so three rapid follow-ups collapse into one run on the latest state)
 *   consumer loop     takes due ids, SET ticket:{id}:lock <worker> NX PX <ttl>, ZREM, runs the agent,
 *                     releases the lock only if it still owns it. A message that arrives mid-run
 *                     re-queues the ticket, so it is diagnosed again with the new message.
 *   webhook dedup     SET webhook:{eventId} NX EX 86400 drops provider retries of the same event.
 */
import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";

export const QUEUE_KEY = "queue:tickets";
const lockKey = (id: string) => `ticket:${id}:lock`;

const RELEASE_LUA = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
const ZREM_IF_DUE_LUA = `local s = redis.call("zscore", KEYS[1], ARGV[1])
if s and tonumber(s) <= tonumber(ARGV[2]) then return redis.call("zrem", KEYS[1], ARGV[1]) end
return 0`;

export async function isDuplicateEvent(redis: Redis, eventId: string): Promise<boolean> {
  const ok = await redis.set(`webhook:${eventId}`, "1", "EX", 86_400, "NX");
  return ok === null;
}

export async function enqueueTicket(redis: Redis, ticketId: string, debounceMs: number, now = Date.now()): Promise<void> {
  await redis.zadd(QUEUE_KEY, now + debounceMs, ticketId);
}

export type ConsumerOptions = {
  redis: Redis;
  lockTtlMs: number;
  pollMs?: number;
  batch?: number;
  /** Most tickets this process runs at once; due tickets beyond it stay queued. */
  maxInflight?: number;
  handle: (ticketId: string) => Promise<void>;
  onError?: (ticketId: string, err: unknown) => void;
};

export type Consumer = (() => Promise<void>) & {
  /** Tickets running in this process now. */
  inflight: () => number;
  /** Epoch ms of the last completed poll (liveness: a wedged loop stops advancing it). */
  lastPollAt: () => number;
};

/** Queue depth for autoscaling and dashboards: tickets due now (backlog) and still debouncing. */
export async function queueDepth(redis: Redis, now = Date.now()): Promise<{ due: number; scheduled: number }> {
  const [due, total] = await Promise.all([redis.zcount(QUEUE_KEY, 0, now), redis.zcard(QUEUE_KEY)]);
  return { due, scheduled: Math.max(0, total - due) };
}

/** Locks and dequeues up to `room` due tickets; returns the ids this worker now owns. */
async function claimDue(redis: Redis, worker: string, lockTtlMs: number, room: number): Promise<string[]> {
  const claimed: string[] = [];
  const due = await redis.zrangebyscore(QUEUE_KEY, 0, Date.now(), "LIMIT", 0, room);
  for (const id of due) {
    const got = await redis.set(lockKey(id), worker, "PX", lockTtlMs, "NX");
    if (!got) continue; // another worker is running this ticket; it stays queued for later
    // Remove only if still due: a follow-up that just pushed the score out must keep its entry.
    const removed = await redis.eval(ZREM_IF_DUE_LUA, 1, QUEUE_KEY, id, Date.now());
    if (removed !== 1) {
      await redis.eval(RELEASE_LUA, 1, lockKey(id), worker);
      continue;
    }
    claimed.push(id);
  }
  return claimed;
}

/**
 * One-shot drain for serverless hosts (no long-running worker): runs every ticket due now, then
 * looks again (a follow-up that arrived mid-run re-queued its ticket), for at most `rounds` passes.
 * Returns the number of tickets run.
 */
export async function drainDue(opts: Omit<ConsumerOptions, "pollMs" | "maxInflight"> & { rounds?: number }): Promise<number> {
  const worker = randomUUID();
  let ran = 0;
  for (let round = 0; round < (opts.rounds ?? 3); round++) {
    const ids = await claimDue(opts.redis, worker, opts.lockTtlMs, opts.batch ?? 10);
    if (!ids.length) break;
    await Promise.allSettled(
      ids.map((id) =>
        opts
          .handle(id)
          .catch((err) => opts.onError?.(id, err))
          .finally(() => opts.redis.eval(RELEASE_LUA, 1, lockKey(id), worker)),
      ),
    );
    ran += ids.length;
  }
  return ran;
}

/** Starts the consumer loop; calling the result stops it and waits for in-flight runs. */
export function startConsumer(opts: ConsumerOptions): Consumer {
  const worker = randomUUID();
  const inflight = new Set<Promise<void>>();
  let stopped = false;
  let lastPollAt = Date.now();
  const max = opts.maxInflight ?? Infinity;

  const tick = async () => {
    const room = Math.min(opts.batch ?? 10, max - inflight.size);
    if (room <= 0) return; // at capacity: leave due tickets queued (that backlog is the scaling signal)
    for (const id of await claimDue(opts.redis, worker, opts.lockTtlMs, room)) {
      const p = opts
        .handle(id)
        .catch((err) => opts.onError?.(id, err))
        .finally(async () => {
          await opts.redis.eval(RELEASE_LUA, 1, lockKey(id), worker);
          inflight.delete(p);
        });
      inflight.add(p);
    }
  };

  const loop = async () => {
    while (!stopped) {
      try {
        await tick();
      } catch (err) {
        opts.onError?.("(poll)", err);
      }
      lastPollAt = Date.now();
      await new Promise((r) => setTimeout(r, opts.pollMs ?? 500));
    }
  };
  void loop();

  const stop = async () => {
    stopped = true;
    await Promise.allSettled([...inflight]);
  };
  return Object.assign(stop, { inflight: () => inflight.size, lastPollAt: () => lastPollAt });
}
