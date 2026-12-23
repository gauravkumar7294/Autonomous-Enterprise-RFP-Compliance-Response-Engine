import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Unit tests never call Claude or touch Postgres/Redis: the offline heuristic model and the
    // in-memory mock SaaS + knowledge base stand in.
    env: { ANTHROPIC_API_KEY: "", AGENT_MODEL_PROVIDER: "heuristic", NODE_ENV: "test" },
  },
});
