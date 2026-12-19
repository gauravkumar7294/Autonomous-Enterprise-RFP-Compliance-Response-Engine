#!/usr/bin/env bash
# Run the full production stack on Docker Desktop Kubernetes:
# metrics-server, KEDA, Prometheus/Grafana/Alertmanager, local stand-ins for the AWS services,
# and the app's own Helm chart. Usage (from the repo root, in Git Bash):
#   deploy/local/up.sh            # use the images already built (rfp-backend:local, rfp-frontend:local)
#   deploy/local/up.sh --build    # rebuild both images first
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
HELM=${HELM:-helm}
NODE=${KIND_NODE:-desktop-control-plane}

kubectl config use-context docker-desktop >/dev/null

if [[ "${1:-}" == "--build" ]]; then
  echo "==> Building images"
  docker build -f backend/Dockerfile -t rfp-backend:local .
  docker build -f frontend/Dockerfile -t rfp-frontend:local .
fi

echo "==> Loading images into the Kubernetes node ($NODE)"
for pair in backend:rfp-engine-backend frontend:rfp-engine-frontend; do
  src="rfp-${pair%%:*}:local" dst="docker.io/library/${pair##*:}:local"
  docker tag "$src" "$dst"
  docker save "$dst" | docker exec -i "$NODE" ctr -n k8s.io images import - >/dev/null
done

echo "==> Cluster add-ons (same charts and versions as Terraform installs on EKS)"
$HELM repo add metrics-server https://kubernetes-sigs.github.io/metrics-server/ >/dev/null
$HELM repo add kedacore https://kedacore.github.io/charts >/dev/null
$HELM repo add prometheus-community https://prometheus-community.github.io/helm-charts >/dev/null
$HELM repo update >/dev/null
$HELM upgrade --install metrics-server metrics-server/metrics-server --version 3.14.0 -n kube-system \
  --set 'args={--kubelet-insecure-tls}' --wait
$HELM upgrade --install keda kedacore/keda --version 2.21.2 -n keda --create-namespace --wait
$HELM upgrade --install kube-prometheus-stack prometheus-community/kube-prometheus-stack --version 96.3.0 \
  -n monitoring --create-namespace -f deploy/local/monitoring-values.yaml --wait --timeout 15m

echo "==> Local stand-ins for RDS, ElastiCache, S3 and CloudFront/ALB"
kubectl apply -f deploy/local/infra.yaml
kubectl -n rfp-infra rollout status deploy/postgres deploy/redis deploy/s3 --timeout=5m
kubectl -n rfp-infra wait --for=condition=complete job/s3-bucket --timeout=5m

echo "==> App secret (in AWS this comes from Secrets Manager through External Secrets)"
JWT=$(kubectl -n rfp get secret rfp-secrets -o jsonpath='{.data.JWT_SECRET}' 2>/dev/null | base64 -d || true)
JWT=${JWT:-$(openssl rand -hex 32)}
kubectl -n rfp create secret generic rfp-secrets --dry-run=client -o yaml \
  --from-literal=DATABASE_URL=postgres://rfp:rfp-local@postgres.rfp-infra.svc.cluster.local:5432/rfp \
  --from-literal=REDIS_URL=redis://:redis-local@redis.rfp-infra.svc.cluster.local:6379 \
  --from-literal=REDIS_ADDRESS=redis.rfp-infra.svc.cluster.local:6379 \
  --from-literal=REDIS_PASSWORD=redis-local \
  --from-literal=JWT_SECRET="$JWT" \
  --from-literal=AWS_ACCESS_KEY_ID=rfp-local \
  --from-literal=AWS_SECRET_ACCESS_KEY=rfp-local-secret \
  --from-literal=OPENAI_API_KEY="${OPENAI_API_KEY:-}" \
  --from-literal=ANTHROPIC_API_KEY="${ANTHROPIC_API_KEY:-}" | kubectl apply -f -

echo "==> App (deploy/helm/rfp-engine)"
$HELM upgrade --install rfp deploy/helm/rfp-engine -n rfp -f deploy/local/values-local.yaml --wait --timeout 10m
kubectl -n rfp-infra rollout restart deploy/edge >/dev/null

cat <<'EOF'

Done. Open these in separate terminals (each command keeps running):
  kubectl -n rfp-infra port-forward svc/edge 8080:8080                                  # app:        http://localhost:8080
  kubectl -n monitoring port-forward svc/kube-prometheus-stack-grafana 3030:80          # Grafana:    http://localhost:3030  (admin / admin)
  kubectl -n monitoring port-forward svc/kube-prometheus-stack-prometheus 9090:9090     # Prometheus: http://localhost:9090
Watch autoscaling:   kubectl -n rfp get hpa,pods -w
EOF
