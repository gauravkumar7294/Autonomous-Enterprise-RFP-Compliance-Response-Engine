import type { Redis } from "ioredis";
import { describe, expect, it } from "vitest";
import { enqueueTicket, queueDepth, startConsumer } from "./ticketQueue.js";

/** Just enough of ioredis for the queue: a sorted set, SET NX PX, and the two Lua scripts. */
function fakeRedis() {
  const zset = new Map<string, number>();
  const kv = new Map<string, string>();
  const r = {
    async zadd(_k: string, score: number, member: string) { zset.set(member, score); return 1; },
    async zrangebyscore(_k: string, min: number, max: number, _l: string, off: number, count: number) {
      return [...zset].filter(([, s]) => s >= min && s <= max).sort((a, b) => a[1] - b[1]).slice(off, off + count).map(([m]) => m);
    },
    async zcount(_k: string, min: number, max: number) { return [...zset.values()].filter((s) => s >= min && s <= max).length; },
    async zcard() { return zset.size; },
    async set(k: string, v: string, ..._args: unknown[]) { if (kv.has(k)) return null; kv.set(k, v); return "OK"; },
    async eval(script: string, _n: number, key: string, arg1: string, arg2?: number) {
      if (script.includes("zscore")) {
        const s = zset.get(arg1);
        if (s !== undefined && s <= Number(arg2)) { zset.delete(arg1); return 1; }
        return 0;
      }
      if (kv.get(key) === arg1) { kv.delete(key); return 1; }
      return 0;
    },
  };
  return r as unknown as Redis;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("ticket queue consumer", () => {
  it("never runs more than maxInflight tickets at once and leaves the rest queued", async () => {
    const redis = fakeRedis();
    for (let i = 0; i < 6; i++) await enqueueTicket(redis, `t${i}`, 0, Date.now() - 1000);
    let running = 0, peak = 0;
    const release: Array<() => void> = [];
    const consumer = startConsumer({
      redis, lockTtlMs: 60_000, pollMs: 5, maxInflight: 2,
      handle: async () => {
        peak = Math.max(peak, ++running);
        await new Promise<void>((r) => release.push(r));
        running--;
      },
    });
    await sleep(60);
    expect(consumer.inflight()).toBe(2);
    expect(peak).toBe(2);
    // The backlog the autoscaler sees: 4 tickets due and waiting for a worker.
    expect(await queueDepth(redis)).toEqual({ due: 4, scheduled: 0 });

    while (release.length) release.shift()!();
    await sleep(60);
    while (release.length) release.shift()!();
    await sleep(60);
    while (release.length) release.shift()!();
    await sleep(30);
    await consumer();
    expect(peak).toBe(2);
    expect(await queueDepth(redis)).toEqual({ due: 0, scheduled: 0 });
    expect(Date.now() - consumer.lastPollAt()).toBeLessThan(1000);
  });

  it("counts debouncing tickets as scheduled, not due", async () => {
    const redis = fakeRedis();
    await enqueueTicket(redis, "a", 0, Date.now() - 10);
    await enqueueTicket(redis, "b", 60_000);
    expect(await queueDepth(redis)).toEqual({ due: 1, scheduled: 1 });
  });
});
