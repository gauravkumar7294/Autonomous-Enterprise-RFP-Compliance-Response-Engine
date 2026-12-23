# Local Kubernetes (Docker Desktop)

Runs the **same Helm chart** as staging/production on Docker Desktop's Kubernetes, with local
stand-ins for the AWS managed services:

| AWS (Terraform)                         | Local                                    |
|-----------------------------------------|------------------------------------------|
| Aurora PostgreSQL 17 + pgvector         | `postgres` (pgvector/pgvector:pg17)      |
| ElastiCache Valkey (noeviction, TLS)    | `redis` (password, noeviction)           |
| CloudFront + WAF + ALB                  | `edge` (nginx, same path routing + cache)|
| Secrets Manager + External Secrets      | a Secret created by `up.sh`              |
| EKS add-ons                             | metrics-server, KEDA, kube-prometheus-stack (same chart versions) |

```bash
deploy/local/up.sh --build        # build images, install, seed
kubectl -n support-infra port-forward svc/edge 8090:8080                       # console  http://localhost:8090
kubectl -n monitoring port-forward svc/kube-prometheus-stack-grafana 3030:80   # Grafana  http://localhost:3030
deploy/local/loadtest.sh 60       # 60 tickets -> watch the AI-agent workers scale out and back in
kubectl -n support get scaledobject,hpa,pods -w
deploy/local/down.sh              # remove (shared add-ons stay)
```

The local values use the offline model with a simulated 2.5 s per model turn
(`HEURISTIC_LATENCY_MS`) and 2 tickets per worker, so autoscaling is visible without spending
Claude credits. Export `ANTHROPIC_API_KEY` before `up.sh` and set `AGENT_MODEL_PROVIDER: auto` in
`values-local.yaml` to run the real agent.

Helm is optional: without it, `up.sh` renders the chart with the `alpine/helm` container and
applies it with kubectl (add-ons must then already be installed).
