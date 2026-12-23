/**
 * Backend-for-frontend proxy. The browser never sees the operator token: this route adds it
 * server-side and forwards to the API.
 *   /api/mock/<admin path>  ->  MOCK_URL/mock/<admin path>      (demo ticket composer only)
 *   /api/<path>             ->  BACKEND_URL/api/v1/<path>        (operator API, incl. SSE /events)
 * In production put real SSO in front of this app; OPERATOR_TOKEN identifies the console to the API.
 */
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const BACKEND_URL = (process.env.BACKEND_URL ?? "http://localhost:8000").replace(/\/$/, "");
const OPERATOR_TOKEN = process.env.OPERATOR_TOKEN ?? "dev-operator-token";
// The mock SaaS: the API itself locally, its own single-replica service on Kubernetes.
const MOCK_URL = (process.env.MOCK_URL || BACKEND_URL).replace(/\/$/, "");

// Only the mock's demo-admin endpoints are reachable through the console, never its Stripe/CRM APIs.
const MOCK_ALLOWED = [/^_presets$/, /^_state$/, /^_reset$/, /^zendesk\/_compose$/, /^zendesk\/_compose\/\d+\/followup$/];
const SEGMENT = /^[A-Za-z0-9_.-]+$/;

async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (!path.every((s) => SEGMENT.test(s) && s !== "." && s !== "..")) return Response.json({ error: "bad path" }, { status: 400 });

  let target: string;
  const headers = new Headers({ accept: req.headers.get("accept") ?? "application/json" });
  if (path[0] === "mock") {
    const rest = path.slice(1).join("/");
    if (!MOCK_ALLOWED.some((r) => r.test(rest))) return Response.json({ error: "not found" }, { status: 404 });
    target = `${MOCK_URL}/mock/${rest}`;
  } else {
    target = `${BACKEND_URL}/api/v1/${path.join("/")}`;
    headers.set("authorization", `Bearer ${OPERATOR_TOKEN}`);
  }
  const search = req.nextUrl.search;
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  if (hasBody) headers.set("content-type", req.headers.get("content-type") ?? "application/json");

  let upstream: Response;
  try {
    upstream = await fetch(target + search, {
      method: req.method,
      headers,
      body: hasBody ? await req.text() : undefined,
      cache: "no-store",
      signal: req.signal,
    });
  } catch {
    return Response.json({ error: "backend unavailable", backend: BACKEND_URL }, { status: 502 });
  }

  const out = new Headers();
  const ct = upstream.headers.get("content-type");
  if (ct) out.set("content-type", ct);
  if (ct?.startsWith("text/event-stream")) {
    out.set("cache-control", "no-cache, no-transform");
    out.set("x-accel-buffering", "no");
  }
  // Stream the body through unchanged (SSE included).
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export { forward as GET, forward as POST };
