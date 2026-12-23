/**
 * Writes evals/scenarios.json: 100 historical-style tickets (10 categories x 10 variants), each with
 * its mock SaaS state and expected trajectory. Timestamps are relative to `generatedAt`, which the
 * eval uses as its clock, so results are reproducible.
 *   npm run scenarios -w evals [-- --variants=10]
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildScenarios } from "backend/mock/scenarios.js";

const variants = Number(process.argv.find((a) => a.startsWith("--variants="))?.split("=")[1] ?? 10);
const generatedAt = new Date("2026-12-21T12:00:00.000Z");
const scenarios = buildScenarios(variants, generatedAt);
const out = fileURLToPath(new URL("./scenarios.json", import.meta.url));
writeFileSync(out, JSON.stringify({ generatedAt: generatedAt.toISOString(), count: scenarios.length, scenarios }, null, 1));
console.log(`wrote ${scenarios.length} scenarios to ${out}`);
