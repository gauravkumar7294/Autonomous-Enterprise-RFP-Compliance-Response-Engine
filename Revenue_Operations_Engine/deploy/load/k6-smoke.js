// k6 load test for the Revenue Operations Engine, used by .github/workflows/revops-load-test.yml.
// It drives traffic through the public URL (CDN -> load balancer -> console pods -> engine pods),
// so the Horizontal Pod Autoscalers of both the console and the engine have something to react to.
//
//   Env var       Default   Meaning
//   ------------  --------  ------------------------------------------------------------
//   BASE_URL      (none)    public URL, e.g. https://staging.revops.example.com (required)
//   VUS           50        peak virtual users
//   RAMP          2m        time to ramp from 0 to VUS
//   HOLD          5m        time to hold at VUS (long enough for HPA scale-up)
//   P95_MS        800       fail the run if p95 latency is above this (ms)
//
// Run locally:  k6 run -e BASE_URL=http://localhost:3000 -e VUS=10 deploy/load/k6-smoke.js
// Only GET requests: nothing is written to the database.
import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = (__ENV.BASE_URL || "").replace(/\/$/, "");
if (!BASE_URL) throw new Error("BASE_URL is required, e.g. -e BASE_URL=https://staging.example.com");

const VUS = parseInt(__ENV.VUS || "50", 10);
const RAMP = __ENV.RAMP || "2m";
const HOLD = __ENV.HOLD || "5m";
const P95_MS = parseInt(__ENV.P95_MS || "800", 10);

export const options = {
  scenarios: {
    ramp: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: RAMP, target: VUS },
        { duration: HOLD, target: VUS },
        { duration: "1m", target: 0 },
      ],
      gracefulRampDown: "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: [`p(95)<${P95_MS}`],
    "http_req_duration{endpoint:healthz}": [`p(95)<${P95_MS}`],
    "http_req_duration{endpoint:leads}": [`p(95)<${P95_MS * 2}`],
    checks: ["rate>0.99"],
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

export default function () {
  const health = http.get(`${BASE_URL}/api/engine/healthz`, { tags: { endpoint: "healthz" } });
  check(health, { "healthz 200": (r) => r.status === 200 });

  const leads = http.get(`${BASE_URL}/api/engine/leads`, { tags: { endpoint: "leads" } });
  check(leads, {
    "leads 200": (r) => r.status === 200,
    "leads is JSON": (r) => (r.headers["Content-Type"] || "").includes("application/json"),
  });

  sleep(Math.random() * 1.5 + 0.5);
}
