/**
 * Worker process (the AI agent): consumes the debounced ticket queue and runs the diagnostic agent
 * plus the specialist fleet. Stateless, so it scales horizontally: per-ticket Redis locks keep two
 * pods from running the same ticket, and WORKER_CONCURRENCY caps the tickets one pod runs at once.
 *
 * A small HTTP server on WORKER_METRICS_PORT serves /metrics (Prometheus), /healthz (the poll loop
 * is advancing) and /readyz (Postgres and Redis answer).
 */
import { createServer, type Server } from "node:http";
import { config } from "./core/config.js";
import { closePools, pool } from "./core/database.js";
import { registry, ticketDuration, ticketsProcessed, workerInflight } from "./core/metrics.js";
import { closeRedis, redis } from "./core/redisClient.js";
import { buildRuntime } from "./services/runtime.js";
import { processTicket } from "./services/ticketProcessor.js";
import { startConsumer, type Consumer } from "./services/ticketQueue.js";

type Log = (msg: string, extra?: unknown) => void;
const jsonLog: Log = (m, e) => console.log(JSON.stringify({ msg: m, ...((e as object) ?? {}) }));

export function startWorker(log: Log = jsonLog): Consumer {
  const runtime = buildRuntime();
  log("worker started", {
    model: runtime.model.name,
    maxSteps: config.AGENT_MAX_STEPS,
    concurrency: config.WORKER_CONCURRENCY,
    specialists: runtime.specialists?.model ?? (config.FLEET_ENABLED ? "heuristic-specialists-v1" : "off"),
  });
  let running = 0;
  return startConsumer({
    redis: redis(),
    lockTtlMs: config.TICKET_LOCK_TTL_MS,
    maxInflight: config.WORKER_CONCURRENCY,
    handle: async (ticketId) => {
      const end = ticketDuration.startTimer();
      workerInflight.set(++running);
      try {
        await processTicket(ticketId, { ...runtime, log });
        ticketsProcessed.inc({ outcome: "ok" });
      } catch (err) {
        ticketsProcessed.inc({ outcome: "error" });
        throw err;
      } finally {
        end();
        workerInflight.set(--running);
      }
    },
    onError: (ticketId, err) => log("ticket processing failed", { ticketId, error: err instanceof Error ? err.message : String(err) }),
  });
}

/** /metrics, /healthz, /readyz for the worker pod. */
export function startHealthServer(consumer: Consumer, port: number): Server {
  const stallMs = 60_000;
  const server = createServer(async (req, res) => {
    const send = (code: number, body: string, type = "application/json") => {
      res.writeHead(code, { "content-type": type });
      res.end(body);
    };
    try {
      if (req.url === "/metrics") return send(200, await registry.metrics(), registry.contentType);
      if (req.url === "/healthz") {
        const age = Date.now() - consumer.lastPollAt();
        return send(age < stallMs ? 200 : 503, JSON.stringify({ ok: age < stallMs, lastPollMsAgo: age, inflight: consumer.inflight() }));
      }
      if (req.url === "/readyz") {
        await pool.query("SELECT 1");
        await redis().ping();
        return send(200, JSON.stringify({ ok: true }));
      }
      send(404, JSON.stringify({ error: "not found" }));
    } catch (err) {
      send(503, JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    }
  });
  server.listen(port, "0.0.0.0");
  return server;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/worker.ts")) {
  const consumer = startWorker();
  const health = config.WORKER_METRICS_PORT > 0 ? startHealthServer(consumer, config.WORKER_METRICS_PORT) : null;
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    // Finish in-flight tickets (terminationGracePeriodSeconds covers the agent's worst case);
    // tickets not yet started stay in Redis for the other pods.
    await consumer();
    health?.close();
    await Promise.allSettled([closeRedis(), closePools()]);
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
