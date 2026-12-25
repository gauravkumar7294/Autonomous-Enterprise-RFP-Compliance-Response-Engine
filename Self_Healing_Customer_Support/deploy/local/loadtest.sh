#!/usr/bin/env bash
# Burst of support tickets through the whole path: edge ("CDN/ALB") -> web BFF -> mock Zendesk ->
# signed webhook -> api -> Redis queue -> AI agent workers. With the local values (2 tickets per
# worker, 2.5 s per simulated model turn) the backlog makes KEDA add workers within ~30 s, and the
# HPA scale-down window (5 min) removes them again after the queue drains.
#   deploy/local/loadtest.sh [tickets=60] [concurrency=10]
set -euo pipefail
N=${1:-60}; C=${2:-10}; PORT=${PORT:-18090}
kubectl config use-context docker-desktop >/dev/null
kubectl -n support-infra port-forward svc/edge "$PORT:8080" >/dev/null 2>&1 &
PF=$!; trap 'kill $PF 2>/dev/null' EXIT
for i in $(seq 1 30); do curl -fs "localhost:$PORT/healthz" >/dev/null && break; sleep 1; done
node - "$N" "$C" "http://localhost:$PORT" <<'JS'
const [n, c, base] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]];
const { presets } = await (await fetch(`${base}/api/mock/_presets`)).json();
let next = 0, ok = 0, failed = 0;
const t0 = Date.now();
async function worker() {
  while (next < n) {
    const i = next++;
    const p = presets[i % presets.length];
    const res = await fetch(`${base}/api/mock/zendesk/_compose`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ subject: `[load ${i + 1}] ${p.subject}`, body: p.body, requesterEmail: p.requesterEmail }),
    }).catch(() => null);
    res?.ok ? ok++ : failed++;
  }
}
await Promise.all(Array.from({ length: c }, worker));
console.log(`created ${ok} tickets (${failed} failed) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
JS
echo "Watch:  kubectl -n support get scaledobject,hpa,pods -w     (Grafana dashboard: Support Copilot)"
