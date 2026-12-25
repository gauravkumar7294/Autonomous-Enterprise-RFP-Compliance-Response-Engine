import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["*.test.ts"],
    env: { ANTHROPIC_API_KEY: "", AGENT_MODEL_PROVIDER: "heuristic", NODE_ENV: "test" },
  },
});
