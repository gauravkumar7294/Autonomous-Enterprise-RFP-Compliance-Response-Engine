import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Tests never call Claude, Postgres or any SaaS: the heuristic agents, the in-memory store and
    // the mock providers stand in. The secrets below only exercise auth and signature checks.
    env: {
      ANTHROPIC_API_KEY: "", LLM_PROVIDER: "heuristic", STORE: "memory", NODE_ENV: "test",
      INTERNAL_API_KEY: "test-internal-key",
      SLACK_SIGNING_SECRET: "test-slack-secret",
      CALCOM_WEBHOOK_SECRET: "test-cal-secret",
      TWILIO_AUTH_TOKEN: "test-twilio-token",
      TWILIO_WEBHOOK_URL: "https://revops.example.com/webhooks/twilio",
    },
  },
});
