/**
 * Operator API for the agent fleet and the console's overview pages: agent catalog + switches,
 * dashboard metrics, incident radar, knowledge base browser, and the active guard policy.
 * Registered inside operatorRoutes, so the same bearer-token auth applies.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AGENT_CATALOG } from "../../agents/fleet/catalog.js";
import { config, useClaude } from "../../core/config.js";
import { pool } from "../../core/database.js";
import * as fleetRepo from "../../db/fleetRepo.js";
import * as repo from "../../db/repo.js";
import { KNOWN_ISSUES, SOP_DOCS } from "../../knowledge/corpus.js";
import { PgKnowledgeBase } from "../../knowledge/knowledgeBase.js";
import { clusterTickets } from "../../services/incidentRadar.js";
import { policyFromConfig } from "../../services/pipeline.js";
import { RISK } from "../../services/policyGuard.js";

const GUARD_RULES: { rule: string; applies: string; description: string }[] = [
  { rule: "ungrounded_id", applies: "all writes", description: "Every id in a proposal must have appeared in a tool result during this run." },
  { rule: "charge_not_owned", applies: "refunds", description: "The charge must belong to the requester's Stripe customer." },
  { rule: "already_refunded", applies: "refunds", description: "One credit per charge; partially refunded charges are rejected." },
  { rule: "exceeds_refundable", applies: "refunds", description: "Never more than the charge's remaining refundable amount." },
  { rule: "exceeds_refund_cap", applies: "refunds", description: "Hard cap per refund (REFUND_MAX_CENTS)." },
  { rule: "no_qualifying_incident / sop_downtime_threshold", applies: "outage credits", description: "A status-page incident affecting this customer, lasting at least the SOP threshold." },
  { rule: "exceeds_sop_entitlement", applies: "outage credits", description: "SOP-REFUND-001: 10% per started hour beyond the first, max 100%, capped." },
  { rule: "duplicate twin", applies: "duplicate-charge refunds", description: "A matching second charge must exist in the window." },
  { rule: "plan_mismatch_with_billing / no_change", applies: "CRM tier sync", description: "The CRM tier may only be set to the active Stripe plan." },
  { rule: "key_not_owned", applies: "API key rotation", description: "The key must belong to the requester's account." },
  { rule: "reset_rate_limited", applies: "password resets", description: "At most MAX_PASSWORD_RESETS_PER_HOUR per user." },
  { rule: "writes_disabled", applies: "all writes", description: "Global kill switch (WRITE_ACTIONS_ENABLED)." },
  { rule: "injection → approval", applies: "all writes", description: "Prompt-injection signals force human approval even for LOW-risk actions." },
];

export async function fleetRoutes(app: FastifyInstance) {
  const kb = new PgKnowledgeBase();

  app.get("/agents", async () => {
    const [stats, enabled] = await Promise.all([fleetRepo.agentStats(), fleetRepo.enabledAgents()]);
    const claude = useClaude();
    return {
      fleet_enabled: config.FLEET_ENABLED,
      agents: AGENT_CATALOG.map((a) => ({
        ...a,
        enabled: enabled.has(a.id) && (a.core || config.FLEET_ENABLED || a.id === "incident_radar"),
        model: a.kind === "deterministic" ? "rules" : claude ? config.AGENT_MODEL : a.id === "diagnostic" ? "heuristic-investigator-v1" : "heuristic-specialists-v1",
        stats: stats[a.id] ?? { agent: a.id, runs: 0, avg_latency_ms: 0, last_run_at: null },
      })),
    };
  });

  app.post("/agents/:id", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const body = z.object({ enabled: z.boolean() }).strict().safeParse(req.body);
    const agent = AGENT_CATALOG.find((a) => a.id === id);
    if (!agent || !body.success) return reply.code(400).send({ error: "invalid request" });
    if (agent.core) return reply.code(409).send({ error: "core_agent", message: `${agent.name} is part of the safety path and cannot be switched off` });
    await fleetRepo.setAgentEnabled(id, body.data.enabled, req.operator!);
    await repo.audit(pool, { ticketId: null, actor: `operator:${req.operator}`, event: "operator.agent_toggled", payload: { agent: id, enabled: body.data.enabled } });
    return { id, enabled: body.data.enabled };
  });

  app.get("/metrics", async () => fleetRepo.dashboardMetrics());

  app.get("/insights/recent", async (req) => {
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).parse(req.query);
    return { insights: await fleetRepo.recentInsights(limit) };
  });

  app.get("/incidents", async (req) => {
    const hours = Math.min(24 * 14, Math.max(1, Number((req.query as { hours?: string }).hours ?? 72) || 72));
    const enabled = await fleetRepo.enabledAgents();
    if (!enabled.has("incident_radar")) return { enabled: false, hours, clusters: [] };
    return { enabled: true, hours, clusters: clusterTickets(await fleetRepo.recentRuns(hours)) };
  });

  app.get("/knowledge", async (req) => {
    const q = String((req.query as { q?: string }).q ?? "").trim().slice(0, 200);
    const suggestions = await fleetRepo.knowledgeSuggestions();
    if (!q) {
      return {
        query: "",
        sops: SOP_DOCS.map((d) => ({ ...d, score: null })),
        known_issues: KNOWN_ISSUES.map((d) => ({ ...d, score: null })),
        suggestions,
      };
    }
    const [sops, known] = await Promise.all([kb.searchSops(q, 8), kb.searchKnownIssues(q, 8)]);
    return { query: q, sops, known_issues: known, suggestions };
  });

  app.get("/policy", async () => ({
    policy: policyFromConfig(),
    risk: RISK,
    rules: GUARD_RULES,
    agent: { model: useClaude() ? config.AGENT_MODEL : "heuristic-investigator-v1", effort: config.AGENT_EFFORT, max_steps: config.AGENT_MAX_STEPS, fleet_effort: config.FLEET_EFFORT },
    queue: { debounce_ms: config.TICKET_DEBOUNCE_MS, lock_ttl_ms: config.TICKET_LOCK_TTL_MS },
  }));
}
