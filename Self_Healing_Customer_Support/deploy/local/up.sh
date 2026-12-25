#!/usr/bin/env bash
# Run the production stack on Docker Desktop Kubernetes: the app's own Helm chart (api, AI agent
# worker, web, mock SaaS) with HPA + KEDA autoscaling, Prometheus scraping, alert rules and the
# Grafana dashboard, plus local stand-ins for Aurora, ElastiCache and CloudFront/ALB.
#
#   deploy/local/up.sh            # use images already built (support-backend:local, support-frontend:local)
#   deploy/local/up.sh --build    # rebuild both images first
#
# Needs: Docker Desktop with Kubernetes enabled, kubectl. Helm is optional: without it the chart is
# rendered by the alpine/helm container and applied with kubectl.
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
NODE=${KIND_NODE:-desktop-control-plane}
NS=support
CHART=deploy/helm/support-copilot

kubectl config use-context docker-desktop >/dev/null

if [[ "${1:-}" == "--build" ]]; then
  echo "==> Building images"
  docker build -f backend/Dockerfile --target runtime -t support-backend:local .
  docker build -f frontend/Dockerfile -t support-frontend:local .
fi

echo "==> Loading images into the Kubernetes node ($NODE)"
for img in support-backend support-frontend; do
  docker tag "$img:local" "docker.io/library/$img:local"
  docker save "docker.io/library/$img:local" | docker exec -i "$NODE" ctr -n k8s.io images import - >/dev/null
done

helm_cmd() {
  if command -v "${HELM:-helm}" >/dev/null 2>&1; then "${HELM:-helm}" "$@"
  else docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/w" -w /w alpine/helm:3.19.0 "$@"; fi
}

echo "==> Cluster add-ons (same charts as Terraform installs on EKS)"
missing=()
kubectl get apiservice v1beta1.metrics.k8s.io >/dev/null 2>&1 || missing+=("metrics-server")
kubectl get crd scaledobjects.keda.sh >/dev/null 2>&1 || missing+=("keda")
kubectl get crd servicemonitors.monitoring.coreos.com >/dev/null 2>&1 || missing+=("kube-prometheus-stack")
if ((${#missing[@]})); then
  if command -v "${HELM:-helm}" >/dev/null 2>&1; then
    H=${HELM:-helm}
    $H repo add metrics-server https://kubernetes-sigs.github.io/metrics-server/ >/dev/null
    $H repo add kedacore https://kedacore.github.io/charts >/dev/null
    $H repo add prometheus-community https://prometheus-community.github.io/helm-charts >/dev/null
    $H repo update >/dev/null
    $H upgrade --install metrics-server metrics-server/metrics-server --version 3.14.0 -n kube-system --set 'args={--kubelet-insecure-tls}' --wait
    $H upgrade --install keda kedacore/keda --version 2.21.2 -n keda --create-namespace --wait
    $H upgrade --install kube-prometheus-stack prometheus-community/kube-prometheus-stack --version 96.3.0 \
      -n monitoring --create-namespace -f deploy/local/monitoring-values.yaml --wait --timeout 15m
  else
    echo "Missing add-ons: ${missing[*]}. Install helm (https://helm.sh/docs/intro/install/) and re-run." >&2
    exit 1
  fi
else
  echo "    metrics-server, KEDA and kube-prometheus-stack already installed"
fi

echo "==> Local stand-ins for Aurora, ElastiCache and CloudFront/ALB"
kubectl apply -f deploy/local/infra.yaml
kubectl -n support-infra rollout status deploy/postgres deploy/redis --timeout=5m

echo "==> App secret (in AWS this comes from Secrets Manager through External Secrets)"
get() { kubectl -n $NS get secret support-secrets -o jsonpath="{.data.$1}" 2>/dev/null | base64 -d || true; }
rand() { openssl rand -hex 24; }
OP=$(get OPERATOR_TOKEN); OP=${OP:-$(rand)}
ZD=$(get ZENDESK_WEBHOOK_SECRET); ZD=${ZD:-$(rand)}
IC=$(get INTERCOM_CLIENT_SECRET); IC=${IC:-$(rand)}
MK=$(get MOCK_WEBHOOK_TOKEN); MK=${MK:-$(rand)}
kubectl -n $NS create secret generic support-secrets --dry-run=client -o yaml \
  --from-literal=DATABASE_URL=postgres://copilot:copilot-local@postgres.support-infra.svc.cluster.local:5432/copilot \
  --from-literal=DATABASE_READ_URL=postgres://copilot:copilot-local@postgres.support-infra.svc.cluster.local:5432/copilot \
  --from-literal=REDIS_URL=redis://:redis-local@redis.support-infra.svc.cluster.local:6379 \
  --from-literal=OPERATOR_TOKENS="console:$OP" \
  --from-literal=OPERATOR_TOKEN="$OP" \
  --from-literal=ZENDESK_WEBHOOK_SECRET="$ZD" \
  --from-literal=INTERCOM_CLIENT_SECRET="$IC" \
  --from-literal=MOCK_WEBHOOK_TOKEN="$MK" \
  --from-literal=ANTHROPIC_API_KEY="${ANTHROPIC_API_KEY:-}" | kubectl apply -f -

echo "==> App ($CHART)"
if command -v "${HELM:-helm}" >/dev/null 2>&1; then
  helm_cmd upgrade --install support "$CHART" -n $NS -f deploy/local/values-local.yaml --wait --timeout 10m
else
  helm_cmd template support "$CHART" -n $NS -f deploy/local/values-local.yaml | kubectl -n $NS apply -f -
fi
[[ "${1:-}" == "--build" ]] && kubectl -n $NS rollout restart deploy -l app.kubernetes.io/instance=support >/dev/null
kubectl -n $NS rollout status deploy/support-api deploy/support-worker deploy/support-web deploy/support-mock --timeout=10m
kubectl -n support-infra rollout restart deploy/edge >/dev/null
kubectl -n support-infra rollout status deploy/edge --timeout=2m

echo "==> Seeding the knowledge base (SOPs + known bugs) and resetting the mock SaaS"
kubectl -n $NS exec deploy/support-mock -- env API_PUBLIC_URL=http://localhost:8000 node --import tsx src/scripts/seed.ts

cat <<'MSG'

Done. Open these in separate terminals (each command keeps running):
  kubectl -n support-infra port-forward svc/edge 8090:8080                           # console:    http://localhost:8090
  kubectl -n monitoring port-forward svc/kube-prometheus-stack-grafana 3030:80       # Grafana:    http://localhost:3030  (dashboard "Support Copilot")
  kubectl -n monitoring port-forward svc/kube-prometheus-stack-prometheus 9090:9090  # Prometheus: http://localhost:9090
Load test (burst of tickets -> KEDA adds AI-agent workers):  deploy/local/loadtest.sh 60
Watch autoscaling:  kubectl -n support get scaledobject,hpa,pods -w
MSG
