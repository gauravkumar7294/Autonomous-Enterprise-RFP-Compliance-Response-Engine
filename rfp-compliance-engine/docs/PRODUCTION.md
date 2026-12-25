# Production deployment (AWS)

This guide covers how the engine runs in production, how it scales to about 10,000 users, how to set it up for the first time, and how to operate it.

## 1. Architecture

```
 Users ──HTTPS──► CloudFront CDN ──► AWS WAF (rate limit, OWASP rules, IP reputation)
                     │
                     ├─ /_next/static/*  ──► S3 static bucket (cached 1 year at the edge)
                     │
                     └─ everything else ──HTTPS + secret header──► ALB (accepts CloudFront IPs only)
                                                                    │
            ┌──────────────────────── EKS (3 AZs, private subnets) ─┴──────────────────────┐
            │  /api/*  ► api pods     (HPA: CPU)            ┐                              │
            │  /*      ► web pods     (HPA: CPU)            ├─ TargetGroupBindings          │
            │  /slack/*► slack pod (optional)               ┘                              │
            │  worker pods (KEDA: Redis queue depth + CPU)                                │
            │  Cluster Autoscaler adds/removes EC2 nodes · Prometheus · Grafana · Alertmanager │
            └──────┬───────────────────────┬──────────────────────────┬─────────────────────┘
                   ▼                       ▼                          ▼
          RDS PostgreSQL 17       ElastiCache Redis 7          S3 uploads bucket
          + pgvector, Multi-AZ    Multi-AZ, TLS, AUTH          (KMS-encrypted, versioned)
```

| Concern | Tool | Where |
|---|---|---|
| Containers | Docker (multi-stage, non-root, read-only root FS) | `backend/Dockerfile`, `frontend/Dockerfile` |
| Orchestration | Kubernetes on Amazon EKS 1.35 | `infra/terraform/modules/platform/eks.tf` |
| App packaging | Helm chart | `deploy/helm/rfp-engine` |
| Infrastructure as code | Terraform (bootstrap + staging + production) | `infra/terraform` |
| CDN | CloudFront + S3 for static assets | `edge.tf`, `storage.tf` |
| Load balancer | ALB (Terraform-owned) with pods registered by the AWS Load Balancer Controller | `edge.tf`, `templates/networking.yaml` |
| Firewall | AWS WAF on CloudFront | `edge.tf` |
| Pod autoscaling | HPA (api, web), KEDA (worker) | `templates/autoscaling.yaml` |
| Node autoscaling | Cluster Autoscaler | `addons.tf` |
| Metrics, dashboards, alerts | Prometheus, Grafana, Alertmanager (kube-prometheus-stack) | `addons.tf`, `templates/monitoring.yaml` |
| Secrets | AWS Secrets Manager → External Secrets Operator | `secrets.tf`, `templates/config.yaml` |
| CI/CD | GitHub Actions with OIDC (no stored AWS keys) | `.github/workflows/*` (repository root) |
| Load testing | k6 | `loadtest/k6-autoscaling.js` |

## 2. How autoscaling works

| Layer | Scales on | Staging | Production |
|---|---|---|---|
| API pods | CPU > 60%, via HPA | 2 → 4 | 3 → 30 |
| Web (Next.js) pods | CPU > 60%, via HPA | 2 → 3 | 3 → 20 |
| Worker pods | Waiting jobs (20 per pod) or CPU, via KEDA | 1 → 3 | 2 → 20 |
| EC2 nodes | Pods that can't be scheduled, via Cluster Autoscaler | 2 → 5 | 3 → 20 |
| Database storage | RDS storage autoscaling | 100 GB → 1 TB | 100 GB → 1 TB |
| Static assets | CloudFront edge cache | n/a | n/a |

Scale-up is quick: pods can double every 30 seconds. Scale-down is slow, with a 5-minute stabilization window, so short dips don't cause churn. During deploys and node drains:

- Pod disruption budgets keep at least one pod of each component running.
- `preStop` sleeps and graceful shutdown handlers drain in-flight requests and jobs.
- Rolling updates wait for ALB health checks before removing old pods.

## 3. Capacity plan for 10,000 users

Assume up to 10% of users are active at once (about 1,000 concurrent), each making a request every 5 to 10 seconds. That gives about **100 to 200 API requests per second at peak**.

- **API:** one Fastify pod (0.5 vCPU) handles several hundred light requests per second. The minimum of 3 pods covers peak with headroom, and the HPA can reach 30.
- **Web:** pages are mostly static HTML. JS and CSS come from the CDN, not the pods.
- **Database:** db.r7g.xlarge supports about 3,400 connections. At maximum scale, (30 API + 20 worker pods) × `DB_POOL_MAX=10` = 500 connections.
- **Real ceiling: the LLM provider's rate limit, not the infrastructure.** Each questionnaire row costs about 3 or 4 LLM calls. `WORKER_RATE_MAX` (default 600 jobs/min in production) is a **global** limit across all workers, so set it from your OpenAI or Anthropic quota. Adding workers beyond that quota only moves jobs from the queue to 429 errors.

Prove it before launch: run `loadtest/k6-autoscaling.js` against staging (section 6).

## 4. Approximate monthly cost (us-east-1, on-demand, before LLM usage)

These are rough estimates. Check them with the AWS Pricing Calculator.

| Item | Production baseline | Staging |
|---|---|---|
| EKS control plane | ~$75 | ~$75 |
| EC2 nodes (3× m7i.xlarge baseline, more at peak) | ~$450 | ~$240 (2× t3.xlarge) |
| RDS PostgreSQL db.r7g.xlarge Multi-AZ + storage | ~$750 | ~$60 (db.t4g.medium) |
| ElastiCache Redis 2× cache.r7g.large | ~$320 | ~$25 |
| NAT gateways (3 in production, 1 in staging) + data | ~$110+ | ~$35+ |
| ALB, CloudFront, WAF, S3, Secrets Manager, CloudWatch | ~$80–200 (traffic-dependent) | ~$30 |
| **Total** | **≈ $1,800–2,000 / month** | **≈ $450 / month** |

To reduce cost: use Savings Plans or Reserved Instances for nodes and RDS, Graviton node types (m7g; the images would also need an arm64 build), and Valkey instead of Redis.

## 5. First-time setup

You need an AWS account, a Route 53 hosted zone for your domain, a GitHub repository, and locally: `terraform` ≥ 1.10, `aws` CLI v2, `kubectl` and `helm`.

1. **Bootstrap** the account, once, as an administrator:
   ```bash
   cd infra/terraform/bootstrap
   terraform init && terraform apply -var github_repository=<owner>/<repo>
   ```
   Note the outputs: state bucket, ECR registry and role ARNs.

2. **Configure GitHub** (Settings → Environments and Variables):
   - Create the environments `staging` and `production`. On `production`, add **required reviewers**.
   - Add these repository variables: `AWS_ACCOUNT_ID`, `AWS_REGION` (us-east-1), `ECR_REGISTRY`, `TF_STATE_BUCKET`.
   - Optionally, add the repository secret `ALERTMANAGER_SLACK_WEBHOOK_URL` to send alerts to Slack.

3. **Fill in `envs/staging/terraform.tfvars` and `envs/production/terraform.tfvars`.** Every `<...>` placeholder needs a value: domain, hosted zone ID, role ARNs. Put **your own admin role** in `cluster_admin_arns` so you keep `kubectl` access.

4. **Create staging.** Merge to `main` and the *Terraform* workflow applies it, or run it locally:
   ```bash
   cd infra/terraform/envs/staging
   terraform init -backend-config="bucket=<state bucket>" && terraform apply
   ```
   The first apply takes about 25 to 35 minutes, mostly for EKS, RDS and CloudFront.

5. **Add the API keys** (they never go through Terraform):
   ```bash
   aws secretsmanager put-secret-value --secret-id rfp-engine/staging/integrations \
     --secret-string '{"OPENAI_API_KEY":"sk-...","COHERE_API_KEY":"..."}'
   ```

6. **Deploy the app.** Push to `main` and the *CD* workflow runs: build → scan → staging → (approval) → production. Then open `https://<staging domain>` and create the first admin account. `AUTH_ENABLED=true` is set in production.

7. Repeat steps 4 and 5 for **production**. Its Terraform apply and app deploy wait for reviewer approval.

## 6. Operations

**Grafana and Prometheus** are not exposed publicly:
```bash
aws eks update-kubeconfig --name rfp-prod --region us-east-1
aws secretsmanager get-secret-value --secret-id rfp-prod/grafana-admin --query SecretString --output text
kubectl -n monitoring port-forward svc/kube-prometheus-stack-grafana 3000:80   # http://localhost:3000
```
Open the **"RFP Engine - Overview"** dashboard. It shows traffic, error rate, p50/p95/p99 latency, queue depth, jobs per minute, replicas against autoscaler maximums, CPU, memory, event-loop lag and restarts. The cluster dashboards (nodes, pods, namespaces) come with kube-prometheus-stack.

**Alerts** (`templates/monitoring.yaml`) go to Slack when a webhook is set:

| Alert | Fires when |
|---|---|
| `RfpApiDown` | No API pod has been up for 2 minutes |
| `RfpApiHighErrorRate` | Over 5% of requests return 5xx for 5 minutes |
| `RfpApiHighLatency` | p95 latency is above 2 s for 10 minutes |
| `RfpQueueBacklog` | Over 500 jobs have been waiting for 15 minutes |
| `RfpJobFailureRate` | Over 10% of jobs fail |
| `RfpAutoscalerAtMax` | The HPA has been at max replicas for 15 minutes |

Node, pod and Kubernetes alerts come from kube-prometheus-stack.

**Load test** (staging only):
```bash
k6 run -e BASE_URL=https://<staging domain> loadtest/k6-autoscaling.js
kubectl -n rfp-engine get hpa,scaledobject,pods -w     # watch pods scale
kubectl get nodes -w                                   # watch nodes scale
```

**Rollback:** a failed deploy rolls itself back (`helm --atomic`). To undo a deploy that succeeded but is broken, either revert the commit on `main` (CD redeploys) or run `helm -n rfp-engine rollback rfp`.

**Database migrations** run automatically in an init container of each API and worker pod. A Postgres advisory lock makes them run exactly once. Old pods keep running during a rollout, so migrations must be backward-compatible: add a column first, start using it in a later release, then drop the old one.

**Scaling settings:** replica limits are in `values-production.yaml`, node limits are `node_max_size` in `terraform.tfvars`, and LLM throughput is `WORKER_RATE_MAX`.

**Backups:** RDS keeps automated backups for 14 days with point-in-time restore. The S3 uploads bucket is versioned, and old versions are kept for 90 days. Redis keeps daily snapshots for 7 days.

## 7. Security summary

- No long-lived AWS keys anywhere. GitHub Actions uses OIDC roles, and pods use EKS Pod Identity.
- The CI deploy role can only reach its own Kubernetes namespace.
- The production apply and deploy both need reviewer approval in GitHub.
- Traffic must pass through the CloudFront WAF, because the ALB accepts only CloudFront's IP ranges plus a secret header.
- TLS is used from the user to CloudFront, CloudFront to the ALB, and the app to RDS (`verify-full` against the RDS CA) and Redis.
- Data is encrypted at rest: RDS, Redis and EBS, and S3 uploads with a dedicated rotating KMS key.
- Pods run as non-root with a read-only filesystem and all Linux capabilities dropped. The app namespace enforces the Kubernetes Pod Security "restricted" profile, and NetworkPolicies deny inbound traffic unless explicitly allowed.
- CI scans every image (Trivy) and all infrastructure code (Trivy config). Dependabot opens weekly update PRs.

## 8. Not included (deliberately)

- **Multi-region disaster recovery.** Everything runs in one region across 3 AZs, which survives an AZ failure but not a full regional outage. For cross-region DR you would add RDS cross-region snapshot copies or a read replica, plus S3 replication.
- **Centralized log search.** Logs go to stdout (`kubectl logs`). Add CloudWatch Container Insights, or Loki, if you need search and retention.
- **SHA-pinned GitHub Actions.** The workflows use major-version tags. For stricter supply-chain control, pin them to commit SHAs. Dependabot will keep the pins updated.
