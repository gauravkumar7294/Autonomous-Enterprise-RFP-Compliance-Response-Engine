// Load test: proves the platform holds its latency targets while it autoscales.
//
//   k6 run -e BASE_URL=https://rfp-staging.example.com loadtest/k6-autoscaling.js
//   # optional, to include signed-in API calls:
//   k6 run -e BASE_URL=... -e EMAIL=loadtest@example.com -e PASSWORD=... loadtest/k6-autoscaling.js
//
// Watch it scale while it runs:
//   kubectl -n rfp-engine get hpa,scaledobject,pods -w      (pods)
//   kubectl get nodes -w                                     (nodes, via cluster-autoscaler)
//   Grafana -> "RFP Engine - Overview"                       (latency, errors, replicas)
//
// Run against STAGING (or a dedicated perf environment), never production.
// Run it from a few machines: the WAF rate-limits a single IP (waf_rate_limit per 5 minutes).

import http from "k6/http";
import { check, sleep } from "k6";

const BASE = __ENV.BASE_URL;
if (!BASE) throw new Error("Set BASE_URL, e.g. -e BASE_URL=https://rfp-staging.example.com");

export const options = {
  scenarios: {
    // Ramp to the peak concurrency expected from ~10,000 users (about 10% active at once),
    // hold it long enough for the HPA and cluster-autoscaler to react, then ramp down.
    users: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "3m", target: 200 },
        { duration: "5m", target: 1000 },
        { duration: "10m", target: 1000 },
        { duration: "3m", target: 0 },
      ],
      gracefulRampDown: "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"], // under 1% errors
    "http_req_duration{kind:api}": ["p(95)<800"], // API p95 under 800 ms
    "http_req_duration{kind:page}": ["p(95)<1500"], // page p95 under 1.5 s
  },
};

export function setup() {
  if (!__ENV.EMAIL || !__ENV.PASSWORD) return { token: null };
  const res = http.post(`${BASE}/api/v1/auth/login`, JSON.stringify({ email: __ENV.EMAIL, password: __ENV.PASSWORD }), {
    headers: { "Content-Type": "application/json" },
  });
  check(res, { "login ok": (r) => r.status === 200 });
  return { token: res.json("token") ?? null };
}

export default function (data) {
  // A user opens the dashboard...
  const page = http.get(`${BASE}/`, { tags: { kind: "page" } });
  check(page, { "page 200": (r) => r.status === 200 });

  // ...the app checks session state (public endpoint, reads the database)...
  const status = http.get(`${BASE}/api/v1/auth/setup-status`, { tags: { kind: "api" } });
  check(status, { "api 200": (r) => r.status === 200 });

  // ...and, when signed in, loads the project list.
  if (data.token) {
    const list = http.get(`${BASE}/api/v1/rfps`, {
      headers: { Authorization: `Bearer ${data.token}` },
      tags: { kind: "api" },
    });
    check(list, { "rfps 200": (r) => r.status === 200 });
  }

  sleep(3 + Math.random() * 4); // think time between actions
}
