#!/usr/bin/env bash
# Runs the whole Revenue Operations Engine on a local kind cluster.
#
#   bash deploy/k8s-local/up.sh          create cluster, build + load images, install everything
#   bash deploy/k8s-local/up.sh down     delete the cluster
#
# Needs: docker, kind, kubectl, helm (v3.14+ or v4). Optional: export ANTHROPIC_API_KEY first
# to use Claude; without it the engine runs on its offline heuristics and mocked integrations.
#
# What it installs:
#   1. kind cluster "revops" (1 control plane + 2 workers in fake zones)
#   2. metrics-server (so the HPAs work)
#   3. CloudNativePG operator (in-cluster Postgres: 1 primary + 1 replica + PgBouncer poolers)
#   4. Secret revops-secrets (random INTERNAL_API_KEY / N8N_ENCRYPTION_KEY, kept across re-runs)
#   5. the chart, with values-local.yaml, as release "revops" in namespace "revops"
set -euo pipefail

CLUSTER=revops
NS=revops
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CHART="$ROOT/deploy/helm/revops-engine"
TAG=local

if [[ "${1:-}" == "down" ]]; then
  kind delete cluster --name "$CLUSTER"
  exit 0
fi

for bin in docker kind kubectl helm; do
  command -v "$bin" >/dev/null || { echo "missing: $bin"; exit 1; }
done

echo "==> 1/6 kind cluster"
if ! kind get clusters | grep -qx "$CLUSTER"; then
  kind create cluster --config "$ROOT/deploy/k8s-local/kind-config.yaml"
fi
kubectl config use-context "kind-$CLUSTER" >/dev/null

echo "==> 2/6 build and load images (tag: $TAG)"
docker build -f "$ROOT/backend/Dockerfile" --target runtime -t "revops-engine-api:$TAG" "$ROOT"
docker build -f "$ROOT/frontend/Dockerfile" -t "revops-engine-web:$TAG" "$ROOT"
kind load docker-image --name "$CLUSTER" "revops-engine-api:$TAG" "revops-engine-web:$TAG"

echo "==> 3/6 metrics-server + CloudNativePG operator"
helm repo add metrics-server https://kubernetes-sigs.github.io/metrics-server/ >/dev/null 2>&1 || true
helm repo add cnpg https://cloudnative-pg.github.io/charts >/dev/null 2>&1 || true
helm repo update >/dev/null
# kind kubelets use self-signed certs, hence --kubelet-insecure-tls (local only).
helm upgrade --install metrics-server metrics-server/metrics-server -n kube-system \
  --set 'args={--kubelet-insecure-tls}' --wait
helm upgrade --install cnpg cnpg/cloudnative-pg -n cnpg-system --create-namespace --wait

echo "==> 4/6 namespace + secret"
kubectl create namespace "$NS" --dry-run=client -o yaml | kubectl apply -f -
if ! kubectl -n "$NS" get secret revops-secrets >/dev/null 2>&1; then
  rand() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
  kubectl -n "$NS" create secret generic revops-secrets \
    --from-literal=INTERNAL_API_KEY="$(rand)" \
    --from-literal=N8N_ENCRYPTION_KEY="$(rand)" \
    --from-literal=ANTHROPIC_API_KEY="${ANTHROPIC_API_KEY:-}"
else
  echo "    revops-secrets already exists (kept, so n8n credentials stay readable)"
fi

echo "==> 5/6 helm install (first run waits for Postgres, migrations and n8n import)"
helm upgrade --install revops "$CHART" -n "$NS" \
  -f "$CHART/values-local.yaml" --set image.tag="$TAG" \
  --wait --timeout 15m

echo "==> 6/6 done"
kubectl -n "$NS" get pods,hpa
cat <<EOF

Open (each in its own terminal):
  kubectl -n $NS port-forward svc/revops-web 3000:3000   -> http://localhost:3000  (console)
  kubectl -n $NS port-forward svc/revops-api 8000:8000   -> http://localhost:8000/healthz
  kubectl -n $NS port-forward svc/revops-n8n 5678:5678   -> http://localhost:5678  (n8n)

Rebuild after a code change:  bash deploy/k8s-local/up.sh   (then: kubectl -n $NS rollout restart deploy)
Delete everything:            bash deploy/k8s-local/up.sh down
EOF
