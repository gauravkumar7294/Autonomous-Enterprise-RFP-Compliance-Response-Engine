/** Liveness/readiness for the web pods (and the load balancer's target-group health check). */
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ ok: true });
}
