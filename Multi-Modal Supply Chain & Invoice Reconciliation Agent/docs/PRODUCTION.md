# Production deployment

How the app runs on AWS, how it scales, and how to stand it up from an empty account.
Infrastructure is Terraform (`infra/terraform`), the workload is a Helm chart (`deploy/helm/recon`), and
delivery is GitHub Actions (`.github/workflows/recon-*.yml` at the repository root).

## Architecture

```
            users
              │ HTTPS
              ▼
   CloudFront (CDN) + AWS WAF ─────────── /_next/static/*  ──► S3 static bucket (cached 1 year, immutable)
              │ /api/*  (never cached; includes the Copilot SSE stream)
              │ /*      (HTML, never cached)
              ▼
   Application Load Balancer (public subnets, only accepts CloudFront's origin-facing prefix list
              │                and a secret origin header)
              │ TargetGroupBindings (pod IPs)
              ▼
 ┌──────────────────────── EKS (private subnets, 3 AZs) ───────────────────────────┐
 │  recon-web   (Next.js)          HPA on CPU            2-20 pods                │
 │  recon-api   (Fastify + Copilot + mock ERP)  HPA on CPU   2-30 pods            │
 │  recon-worker (Temporal worker) KEDA on Temporal backlog + CPU   1-20 pods     │
 │  cluster-autoscaler adds and removes nodes as pods become pending/idle         │
 │  kube-prometheus-stack (Prometheus, Alertmanager, Grafana), External Secrets   │
 └──────────┬──────────────────────────────┬───────────────────────┬──────────────┘
            │ writes                        │ reads                 │ gRPC + API key (TLS)
            ▼                               ▼                       ▼
   Aurora PostgreSQL writer ──replication──► Aurora readers     Temporal Cloud
                                            (Auto Scaling 2-8)     (workflow state, timers)
            S3 uploads bucket (documents, page images)   ·   Claude API (extraction, Copilot)
```

| Concern | Where | What it does |
| --- | --- | --- |
| CDN | `modules/platform/edge.tf` | CloudFront in front of everything; static assets from S3, everything else to the ALB uncached. WAF managed rules + rate limit. |
| Load balancer | `edge.tf`, chart `networking.yaml` | Terraform owns the ALB and target groups; the chart registers pods with TargetGroupBindings (AWS Load Balancer Controller). ALB idle timeout 300 s so Copilot streams aren't cut. |
| Kubernetes | `eks.tf`, `addons.tf` | EKS managed node group across 3 AZs, metrics-server, cluster-autoscaler, KEDA, External Secrets, LB controller. |
| Horizontal pods | chart `autoscaling.yaml` | HPA for api/web (CPU, fast scale-up, slow scale-down). KEDA `temporal` trigger for workers: backlog per pod (`targetQueueSize`) plus CPU. PDBs keep a pod per component during drains. |
| Horizontal DB | `data.tf` | Aurora PostgreSQL: one writer, baseline readers in other AZs, **Application Auto Scaling** adds readers (up to `db_reader_max`) on reader CPU or connections. The app sends list/stats/dashboard queries to the reader endpoint (`DATABASE_READ_URL`, `readPool`) and writes to the writer. |
| Metrics | `backend/src/core/metrics.ts`, chart `monitoring.yaml` | API `/metrics` (HTTP latency, Copilot requests/tools/tokens, DB pool, business gauges). Worker exports Temporal SDK metrics on :9464. ServiceMonitor scrapes both. |
| Alerts | chart `monitoring.yaml` | API/worker down, 5xx rate, p95 latency, DB pool waiting, Copilot error rate, activity failures, worker backlog (schedule-to-start), triage/exception backlog, HPA at max. |
| Dashboards | chart `files/grafana-dashboard.json` | "Clearmatch · Invoice Reconciliation": business state, API, Copilot, Temporal worker, scaling and DB. Loaded by the Grafana sidecar; the same file is used by the local compose stack. |
| Secrets | `secrets.tf`, chart `config.yaml` | Secrets Manager → External Secrets → a Kubernetes Secret. Terraform writes DB URLs and random tokens; you add third-party keys. |
| CI/CD | `.github/workflows/recon-*.yml` | CI on every PR; CD builds once, scans, deploys staging, waits for approval, deploys the same image to production. Terraform plans on main, applies staging then production (approval). GitHub OIDC, no stored AWS keys. |

## Scaling, end to end

1. **Traffic spike**: api/web CPU rises → HPA doubles pods every 30 s (up to +4 pods per 30 s, whichever
   is larger) → pods that don't fit stay Pending → cluster-autoscaler adds nodes (≈2-3 min).
2. **Document burst** (an e-mail batch of 500 invoices): Temporal queues 500 intake workflows → KEDA
   reads the task-queue backlog every 10-15 s and adds workers so each has ≤ 10 waiting tasks → nodes
   follow. Temporal holds the work durably, so nothing is lost while capacity arrives.
3. **Read load** (dashboards, Copilot tool calls): reader CPU or connections pass the target →
   Aurora adds a reader (several minutes) → the reader endpoint balances across them.
4. **Quiet period**: HPAs scale down after 5 minutes of stable load, KEDA after its cooldown, the
   cluster-autoscaler removes empty nodes, Aurora removes extra readers.

Writes go to a single Aurora writer; scale it vertically (`db_instance_class`, or Serverless v2 ACUs).
At max scale the writer pool is (30 api + 20 worker) × `DB_POOL_MAX` = 500 connections, well inside a
`db.r7g.xlarge`.

## First-time setup

Prerequisites: an AWS account, a Route 53 hosted zone for your domain, a Temporal Cloud namespace with
an API key, an Anthropic API key, Terraform ≥ 1.10, and admin rights on the GitHub repository.

1. **Bootstrap** (once per account; state bucket, ECR repositories, GitHub OIDC roles):
   ```bash
   cd infra/terraform/bootstrap
   terraform init
   terraform apply -var github_repository=<owner>/<repo>
   # The account already has a GitHub OIDC provider (e.g. from the rfp stack)? add:
   #   -var create_github_oidc_provider=false
   ```
2. **GitHub settings**:
   - Environments `recon-staging` and `recon-production`. Give production required reviewers.
   - Repository variables: `AWS_ACCOUNT_ID`, `AWS_REGION`, `ECR_REGISTRY`
     (`<account>.dkr.ecr.<region>.amazonaws.com`), and `RECON_TF_STATE_BUCKET` (bootstrap output).
   - Optional secret `RECON_ALERTMANAGER_SLACK_WEBHOOK_URL` for alert delivery.
3. **Environment values**: fill the `<...>` placeholders in `infra/terraform/envs/*/terraform.tfvars`
   (domain, hosted zone, admin role, bootstrap role ARNs, Temporal endpoint/namespace).
4. **Infrastructure**: push to `main` (the Recon Terraform workflow plans both environments, applies staging,
   then production after approval), or apply locally with
   `terraform init -backend-config="bucket=<state bucket>" && terraform apply` in `envs/staging`.
5. **Third-party secrets**: Terraform creates `recon/<env>/integrations` empty. Add the keys
   (in the console or with the CLI):
   ```bash
   aws secretsmanager put-secret-value --secret-id recon/production/integrations \
     --secret-string '{"ANTHROPIC_API_KEY":"…","TEMPORAL_API_KEY":"…","SLACK_WEBHOOK_URL":""}'
   ```
   External Secrets refreshes hourly. Restart the pods to pick up a change sooner.
6. **Application**: push to `main`. Recon CD builds and scans both images, runs the migrations (init
   container, advisory-locked), deploys staging, smoke-tests through CloudFront, then waits for
   approval before deploying production.
7. **Seed (non-production only)**: the mock ERP needs fixtures:
   `kubectl -n recon exec deploy/recon-api -- node --import tsx src/scripts/seedErp.ts`.

## Operating it

- **Grafana**: `kubectl -n monitoring port-forward svc/kube-prometheus-stack-grafana 3000:80`, then
  open the dashboard *Clearmatch · Invoice Reconciliation*.
- **Rollback**: `helm -n recon rollback recon <revision>`. Deploys are already `--atomic`, so a failed
  upgrade rolls back on its own.
- **Copilot cost and limits**: `AGENT_EFFORT`, `AGENT_MAX_ITERATIONS` and `AGENT_RATE_PER_MIN` in the
  chart's `env`. Token usage is on the dashboard (`recon_agent_tokens_total`). Set
  `AGENT_ENABLED: "false"` to turn the Copilot off without touching anything else.
- **Real ERP**: set `ERP_BASE_URL` (chart `env`) and `ERP_API_KEY` (app secret) to the real system. The
  mock ERP under `/erp/v1` is never routed through the load balancer.

## Local equivalents

```bash
docker compose up -d --build                         # the app
docker compose --profile observability up -d         # Prometheus :9090, Grafana :3001 (admin/admin)
```

## Before going live

- **Authentication**: the API and dashboard have no login, and the analyst e-mail on a decision is
  self-reported. Put the app behind SSO (an OIDC-aware proxy or ALB OIDC authentication) and take the
  actor from the identity. This is the main gap.
- Rate limiting of the Copilot is per api pod and per client IP. With many pods, put a WAF rate rule
  on `/api/v1/agent/*` if you need a global cap.
- Review the WAF rules, the alert thresholds (`monitoring.alerts` in the chart values) and the
  production instance sizes against your real volume.
