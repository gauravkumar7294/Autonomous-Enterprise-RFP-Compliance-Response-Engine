/**
 * Backend-for-frontend proxy. The browser never sees the engine's API key: this route adds it
 * server-side and forwards only the endpoints the console uses.
 *   /api/engine/<path>  ->  ENGINE_URL/<path>
 */
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const ENGINE_URL = (process.env.ENGINE_URL ?? "http://localhost:8000").replace(/\/$/, "");
const ENGINE_API_KEY = process.env.ENGINE_API_KEY ?? "local-dev-internal-key";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ALLOWED = new RegExp(
  `^(healthz|leads|leads/ingest|leads/batch|leads/${UUID}|sequences/${UUID}/advance|webhooks/inbound-reply|hitl/tasks|hitl/approve-reply|dev/outbox)$`,
);

async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const joined = path.join("/");
  if (!ALLOWED.test(joined)) return Response.json({ error: "not found" }, { status: 404 });

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const headers = new Headers({ accept: "application/json", "x-api-key": ENGINE_API_KEY });
  if (hasBody) headers.set("content-type", "application/json");

  let upstream: Response;
  try {
    upstream = await fetch(`${ENGINE_URL}/${joined}${req.nextUrl.search}`, {
      method: req.method,
      headers,
      body: hasBody ? await req.text() : undefined,
      cache: "no-store",
      signal: req.signal,
    });
  } catch {
    return Response.json({ error: "engine unavailable", engine: ENGINE_URL }, { status: 502 });
  }
  return new Response(upstream.body, { status: upstream.status, headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" } });
}

export { forward as GET, forward as POST };
