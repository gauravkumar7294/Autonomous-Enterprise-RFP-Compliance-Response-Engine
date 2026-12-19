# Production stack on your laptop (Docker Desktop Kubernetes)

Runs the **same Helm chart, add-on charts and versions** as staging and production, on the
Kubernetes cluster built into Docker Desktop. Use it to see autoscaling, monitoring and the
deploy setup working before you spend money on AWS.

| In AWS (Terraform)                   | Here                                                      |
|--------------------------------------|-----------------------------------------------------------|
| EKS                                  | Docker Desktop Kubernetes (1 node)                        |
| CloudFront + WAF + ALB               | `edge` nginx: `/api/*` → api pods, rest → web, caches `/_next/static/*` (see `X-Cache-Status`) |
| RDS Postgres + pgvector              | `postgres` pod (pgvector/pgvector:pg17)                   |
| ElastiCache Redis                    | `redis` pod (password, `noeviction`)                       |
| S3 uploads bucket                    | `s3` pod (SeaweedFS, S3 API, signed requests)             |
| Secrets Manager + External Secrets   | `rfp-secrets` Secret created by `up.sh`                   |
| Cluster Autoscaler (adds nodes)      | not available: one fixed node                             |

Everything else is real: HPAs, KEDA, PDBs, NetworkPolicies, Pod Security `restricted`,
migrations in init containers, Prometheus, Grafana, Alertmanager and the alert rules.

## Prerequisites
Docker Desktop with Kubernetes enabled (Settings → Kubernetes), `kubectl`, `helm` 3, Git Bash.
Give Docker at least 8 GB of memory.

## Start
```bash
deploy/local/up.sh --build          # first time (builds the images); later runs: deploy/local/up.sh
OPENAI_API_KEY=sk-... deploy/local/up.sh   # to make the AI steps work too
```
Then, each in its own terminal:
```bash
kubectl -n rfp-infra  port-forward svc/edge 8080:8080                               # app        http://localhost:8080
kubectl -n monitoring port-forward svc/kube-prometheus-stack-grafana 3030:80       # Grafana    http://localhost:3030  admin / admin
kubectl -n monitoring port-forward svc/kube-prometheus-stack-prometheus 9090:9090  # Prometheus http://localhost:9090
```
The first visit to the app asks you to create the admin account.

## Watch it autoscale
```bash
kubectl -n rfp get hpa,pods -w      # terminal 1
kubectl -n rfp-infra create configmap k6-script --from-file=loadtest/k6-autoscaling.js
kubectl apply -f deploy/local/k6-job.yaml   # 100 → 300 virtual users for 6 minutes
kubectl -n rfp-infra logs -f job/k6-load
```
In Grafana, open **Dashboards → RFP Engine - Overview** to see request rate, latency, pods and queue depth.

## Stop
```bash
deploy/local/down.sh        # app + stand-ins
deploy/local/down.sh --all  # also metrics-server, KEDA and the monitoring stack
```
