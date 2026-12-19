import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    exclude: ["src/**/*.workflow.test.ts", "node_modules/**"],
    env: { EXTRACTOR: "heuristic", ANTHROPIC_API_KEY: "" },
  },
});
