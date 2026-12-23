/** Production wiring: real provider clients (base URLs from env), pgvector KB, configured models. */
import { ClaudeSpecialists } from "../agents/fleet/claude.js";
import type { AgentModel } from "../agents/model.js";
import { config, useClaude } from "../core/config.js";
import { PgKnowledgeBase, type KnowledgeBase } from "../knowledge/knowledgeBase.js";
import { buildProviders, type Providers } from "../providers/index.js";
import { defaultModel } from "./pipeline.js";

export type Runtime = { providers: Providers; kb: KnowledgeBase; model: AgentModel; specialists: ClaudeSpecialists | null };

export function buildRuntime(): Runtime {
  return {
    providers: buildProviders(),
    kb: new PgKnowledgeBase(),
    model: defaultModel(),
    specialists: config.FLEET_ENABLED && useClaude() ? new ClaudeSpecialists() : null,
  };
}
