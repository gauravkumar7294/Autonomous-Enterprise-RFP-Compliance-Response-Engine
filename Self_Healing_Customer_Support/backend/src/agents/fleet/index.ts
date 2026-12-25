/**
 * Runs the enabled specialists in parallel after a diagnosis. Each one is isolated: a failure or a
 * timeout falls back to the deterministic version, and never affects the action or the approval.
 */
import type { DiagnosticReport } from "../../schemas/diagnostics.js";
import type { GuardVerdict } from "../../services/policyGuard.js";
import { ClaudeSpecialists } from "./claude.js";
import { HEURISTICS } from "./heuristics.js";
import { normalize, SPECIALIST_IDS, type FleetContext, type FleetResult, type SpecialistId } from "./types.js";

export * from "./types.js";
export { AGENT_CATALOG, AGENT_IDS } from "./catalog.js";

export const HEURISTIC_FLEET_MODEL = "heuristic-specialists-v1";
const TIMEOUT_MS = 60_000;

type Hit = { id: string; score: number };

/** Builds the specialist context from the diagnostic report (already redacted). */
export function buildFleetContext(input: {
  subject: string;
  body: string;
  customer: { name: string; company: string } | null;
  report: DiagnosticReport;
  verdict: GuardVerdict;
  priorTickets30d: number;
}): FleetContext {
  const { report } = input;
  let plan: string | null = null;
  let sopHits: Hit[] = [];
  let bugHits: Hit[] = [];
  for (const t of report.trace) {
    const o = (t.output ?? {}) as Record<string, unknown>;
    if (t.tool === "get_billing_state") plan = ((o.subscription as { plan?: string } | null)?.plan ?? plan) || null;
    if (t.tool === "fetch_sop_policy") sopHits = ((o.policies as Hit[] | undefined) ?? []).map((h) => ({ id: h.id, score: Number(h.score.toFixed(3)) }));
    if (t.tool === "search_known_bugs") bugHits = ((o.results as Hit[] | undefined) ?? []).map((h) => ({ id: h.id, score: Number(h.score.toFixed(3)) }));
  }
  return {
    subject: input.subject,
    body: input.body,
    customer: input.customer,
    plan,
    priorTickets30d: input.priorTickets30d,
    proposal: report.proposal,
    verdict: input.verdict,
    toolsUsed: [...new Set(report.trace.map((t) => t.tool))],
    sopHits,
    bugHits,
    injectionSignals: report.flags.injectionSignals,
  };
}

export async function runFleet(
  ctx: FleetContext,
  opts: { enabled: Set<string>; claude?: ClaudeSpecialists | null },
): Promise<FleetResult[]> {
  const agents = SPECIALIST_IDS.filter((a) => opts.enabled.has(a));
  return Promise.all(agents.map((agent) => runOne(agent, ctx, opts.claude ?? null)));
}

async function runOne(agent: SpecialistId, ctx: FleetContext, claude: ClaudeSpecialists | null): Promise<FleetResult> {
  const t0 = performance.now();
  const heuristic = (): FleetResult => ({
    agent,
    model: HEURISTIC_FLEET_MODEL,
    output: (HEURISTICS[agent] as (c: FleetContext) => unknown)(ctx),
    latencyMs: Math.round(performance.now() - t0),
  });
  if (!claude) return heuristic();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const out = await claude.run(agent, ctx, ac.signal);
    return { agent, model: claude.model, output: normalize(agent, out), latencyMs: Math.round(performance.now() - t0) };
  } catch (err) {
    return { ...heuristic(), error: `claude: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    clearTimeout(timer);
  }
}
