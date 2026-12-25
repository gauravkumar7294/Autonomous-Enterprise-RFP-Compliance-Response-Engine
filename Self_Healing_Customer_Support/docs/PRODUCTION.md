# Production deployment: AWS, Kubernetes, autoscaling

This document covers how the copilot runs in production, how it scales, and how to stand it up.
Everything here is code in this repository:

| Piece | Where |
|---|---|
| Container images (api/worker/migrate share one backend image; the console has its own) | `backend/Dockerfile`, `frontend/Dockerfile` |
| Helm chart | `deploy/helm/support-copilot` |
| AWS infrastructure (Terraform) | `infra/terraform/{bootstrap,envs/staging,envs/production,modules/platform}` |
| CI/CD (GitHub Actions) | `.github/workflows/support-{ci,cd,deploy,terraform}.yml` at the repository root |
| Local Kubernetes (same chart) | `deploy/local` |
| Prometheus + Grafana for docker compose | `docker compose --profile monitoring up -d` |

## Architecture

```
                         ┌──────────────── AWS WAF (rate limit, managed rules, console IP allowlist)
 operators / Zendesk ──► CloudFront (CDN, TLS) ─┬─ /_next/static/*  ──► S3 (hashed assets, cached 1 year)
                                                └─ everything else  ──► ALB (only CloudFront IPs + secret header)
                                                                          │
                     ┌────────────────────────────────────────────────────┴──────────────┐
                     │ /api/v1/webhooks/*                          everything else       │
                     ▼                                                                   ▼
          EKS: api pods (HPA 3→30)  ◄──────── in-cluster ─────────  web pods (HPA 3→20)
          webhooks, operator API, SSE                               Next.js console + /api BFF
                     │  enqueue                                     (adds the operator token)
                     ▼
          ElastiCache Valkey (Multi-AZ, TLS)  ◄──── poll ────  worker pods = the AI agent (KEDA 2→20)
          queue ZSET, locks, dedup, pub/sub                     diagnostic agent + specialist fleet
                     │                                                    │      │
                     └──────────────► Aurora PostgreSQL 17 + pgvector ◄───┘      └──► Claude API, Stripe,
                                      writer + autoscaled readers (2→8)               Zendesk, internal API
```

The operator API is never exposed directly: the ALB forwards only `/api/v1/webhooks/*` to the API
pods. Everything else, including the console's own `/api/*` calls, goes to the web pods, whose BFF
adds the operator token and calls the API inside the cluster.

## How each tier scales

| Tier | Mechanism | Signal | Range (prod) |
|---|---|---|---|
| CDN | CloudFront | n/a (static assets served from edge caches) | global |
| Load balancer | ALB | AWS-managed | n/a |
| API pods | HPA | CPU 60 % | 3 → 30 |
| Web pods | HPA | CPU 60 % | 3 → 20 |
| **AI agent workers** | **KEDA** | **tickets due in the Redis queue** (`support_queue_depth{state="due"}`, 10 per pod) + CPU 70 % | 2 → 20 |
| Nodes | cluster-autoscaler | pending pods | 3 → 20 |
| Database reads | Aurora Auto Scaling | reader CPU 60 % / connections | 2 → 8 readers |
| Database writes | Aurora instance class (vertical); Serverless v2 in staging | n/a | n/a |
| Redis | one primary + 2 replicas (failover) | n/a: coordination store, far below one node's limits | n/a |

**Why the worker scales on the queue, not CPU.** The agent spends most of its time waiting on
Claude and SaaS APIs, so CPU says little about load. Each pod runs at most `WORKER_CONCURRENCY`
tickets at once; any further due tickets wait in Redis. That backlog is exactly "tickets waiting for
the AI", so it drives KEDA directly. The API and worker pods both export the gauge, KEDA reads
`max()` of it from Prometheus, and if Prometheus cannot be queried KEDA holds
`fallbackReplicas` instead of scaling to the minimum.

**Is horizontal database scaling needed?** Reads, yes: dashboards, agent stats, incident
clustering and audit history go to `DATABASE_READ_URL` (the Aurora reader endpoint, which
load-balances over every replica, autoscaled ones included). Writes per ticket are a handful of
rows, so one writer handles far more tickets than the Claude API rate limits allow; sharding would
add complexity without benefit. Reads that must see the latest state (ticket detail, the inbox
list, approvals) stay on the writer. Redis cluster mode stays off on purpose: the queue's Lua
scripts and pub/sub assume one keyspace.

**Safe under scale-out and rollout.**
- Per-ticket Redis locks keep two workers from running the same ticket.
- On SIGTERM a worker stops taking tickets and finishes the ones it is running
  (`terminationGracePeriodSeconds: 200`).
- Migrations run in an init container of every pod, serialized by a Postgres advisory lock. CI runs
  two migrators concurrently to prove the lock.
- Rolling updates use `maxUnavailable: 0`, a preStop delay while the ALB deregisters the pod, and
  ALB readiness gates.
- PDBs and zone/host topology spread keep a node or AZ loss from taking a tier down.

## Observability

- **Metrics** (`prom-client`): the API serves `/metrics` on port 8000 and the worker on 9464; the
  ServiceMonitor scrapes both. The main series:
  - Requests: `http_request_duration_seconds` (by route template).
  - Queue and workers: `support_queue_depth`, `support_tickets_processed_total`,
    `support_ticket_processing_seconds`, `support_worker_inflight`.
  - Agent: `support_agent_runs_total{decision,action}`, `support_agent_fallbacks_total`,
    `support_agent_tokens_total`, `support_specialist_runs_total`.
  - Actions and resources: `support_actions_executed_total`, `db_pool_connections`.
  - Business state: `support_business_state`.
- **Alerts** (PrometheusRule): API down or slow, worker down, 5xx rate, DB pool saturation, queue
  backlog, ticket failures, agent fallback rate, approvals piling up, autoscaler pinned at max.
  Alertmanager posts to Slack when `alertmanager_slack_webhook_url` is set.
- **Dashboard**: the chart ships a Grafana dashboard ("Support Copilot") through the
  kube-prometheus-stack sidecar.

## First-time setup

1. **Bootstrap** (once, by an admin; creates the state bucket, the ECR repositories `support-backend`
   and `support-frontend`, GitHub OIDC, and the deploy/terraform roles):
   ```bash
   cd infra/terraform/bootstrap && terraform init && terraform apply -var github_repository=<owner/repo>
   ```
2. **GitHub settings.** Add these repository variables: `AWS_ACCOUNT_ID`, `AWS_REGION`,
   `ECR_REGISTRY`, `SUPPORT_TF_STATE_BUCKET`. Add the environments `support-staging` and
   `support-production`, with required reviewers on production. Optionally add the secret
   `SUPPORT_ALERTMANAGER_SLACK_WEBHOOK_URL`.
3. **Environment values.** Edit `infra/terraform/envs/*/terraform.tfvars`: domain, hosted zone,
   admin ARNs, and **`console_allowed_cidrs`** (the console has no login of its own; only these
   networks can open it).
4. **Infrastructure.** Push to `main` (the `support-terraform.yml` workflow plans both environments,
   applies staging, then waits for approval before production), or run `terraform apply` in each
   `envs/*` directory.
5. **Third-party keys.** Fill the integrations secret once per environment:
   ```bash
   aws secretsmanager put-secret-value --secret-id support/production/integrations --secret-string \
     '{"ANTHROPIC_API_KEY":"sk-ant-...","STRIPE_SECRET_KEY":"rk_live_...","ZENDESK_EMAIL":"bot@example.com","ZENDESK_API_TOKEN":"...","INTERNAL_API_TOKEN":"..."}'
   ```
   Copy `ZENDESK_WEBHOOK_SECRET` from `support/<env>/app` into the Zendesk webhook's signing secret,
   and point the webhook at `https://<domain>/api/v1/webhooks/zendesk`.
6. **Application.** Push to `main`. `support-cd.yml` then:
   - builds both images once (immutable SHA tags) and gates them on a Trivy scan;
   - deploys to staging: syncs the static assets to S3, runs `helm upgrade --atomic`, and smoke
     tests through the CDN and inside the cluster;
   - after approval, promotes the same images to production.

Staging runs with the mock SaaS on (one in-memory pod, `strategy: Recreate`). Production sets
`mockSaas.enabled: false` and uses the real providers configured in `values-production.yaml`.

## Capacity knobs

| Want | Change |
|---|---|
| More tickets per worker pod | `worker.concurrency` (watch Claude rate limits and pod memory) |
| Faster worker scale-out | lower `worker.keda.backlogPerPod` (each pod then gets fewer queued tickets) |
| More API/web headroom | `*.autoscaling.maxReplicas`, `node_max_size` |
| More DB connections | raise the Aurora class first, then `DB_POOL_MAX` / `DB_READ_POOL_MAX` |
| More read capacity | `db_reader_max` (up to 15) |

Connection budget: (api max + worker max) × `DB_POOL_MAX` must stay under the writer's
`max_connections`. In production that is (30 + 20) × 10 = 500, well under the roughly 3,400 a
db.r7g.xlarge allows.
