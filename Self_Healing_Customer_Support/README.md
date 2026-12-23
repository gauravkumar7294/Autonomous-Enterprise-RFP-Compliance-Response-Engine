# Self-Healing Customer Support & CRM Action Copilot (TypeScript)

An event-driven support copilot. A ticket arrives from Zendesk or Intercom. A bounded agent investigates it using **read-only** tools: Stripe billing, CRM, app logs, known bugs and SOPs. It then proposes **one** structured action. A deterministic policy guard checks that proposal against live data. LOW-risk actions can run automatically. Everything that touches money, plan tiers or credentials waits for a human, who reviews it in the operator sidebar and clicks **Approve & Execute**. Every step goes into an append-only audit log.

```
Zendesk / Intercom webhook ─► verify HMAC ─► dedupe (Redis SET NX) ─► redact PII ─► tickets
                                                                       │
                                     debounced queue (Redis ZSET + per-ticket lock) ◄┘
                                                                       │
            ┌──────────────── diagnostic agent (max 6 steps) ──────────┴───────────┐
            │ investigator ─► tool executor (read-only, tenant-scoped, redacted)   │
            │      ▲                │   get_billing_state · get_crm_account        │
            │      └────────────────┘   query_app_logs · search_known_bugs · SOPs  │
            │ proposer ─► ActionProposal (strict schema, ids must be grounded)     │
            └──────────────────────────────────┬───────────────────────────────────┘
                                               ▼
                    policy guard (deterministic, re-reads Stripe/CRM) ─► BLOCKED / NO_ACTION
                         │ LOW risk                        │ HIGH risk
                         ▼                                 ▼
                    auto-execute               approval_queue (PENDING) ─► SSE ─► operator sidebar
                         │                                 │ Approve & Execute
                         ▼                                 ▼
                 reply-only card            guard re-runs on fresh data ─► idempotent write ─► reply
                                                           │
                                          action_audit_logs (append-only, DB trigger)
```

## Agent fleet

Eight agents look at each ticket. Two are core and can't be turned off. The other six are **advisory specialists**. They have no tools and can't propose or run writes. Their output only feeds the console. You can switch each one on or off on the **Agents** page, and every toggle is audited.

| # | Agent | Kind | What it adds |
|---|---|---|---|
| 01 | Triage | LLM | Priority (P1–P4), sentiment, urgency, topic tags |
| 02 | Diagnostic (core) | LLM | Root cause, evidence and one proposed action (the bounded agent above) |
| 03 | Policy Guard (core) | deterministic | Re-checks every write against live Stripe/CRM data |
| 04 | Reply QA | LLM | Scores the drafted reply: tone, wrong amounts, claims the guard blocked. Offers a rewrite |
| 05 | Churn Risk | LLM | Churn score, drivers and a retention play, using the last 30 days of tickets |
| 06 | Handoff Summary | LLM | A brief for the agent: what happened, the evidence, next steps |
| 07 | Knowledge Gap | LLM | Flags tickets the knowledge base answered poorly and drafts an article outline |
| 08 | Incident Radar | deterministic | Groups tickets by incident, known bug or root cause. Raises a spike at 3+ tickets within 60 min |

The specialists run in parallel after each diagnostic run, using `client.beta.messages.parse` with Zod structured outputs and refusal fallbacks. When there are no credentials, or a call fails or times out (60 s), the specialist falls back to its heuristic version, so the console always has insights. Results are stored in `agent_insights` (migration `002_agent_fleet.sql`) and pushed over SSE as `insights.updated`.

Console pages:

- **Dashboard**: KPIs, 14-day volume, root causes, priority, sentiment, churn
- **Inbox**: priority sort, copilot tabs for Action, Agents, Diagnosis and Audit. Deep link with `/inbox?t=<id or #number>`
- **Agents**: the pipeline and per-agent toggles and stats
- **Incidents**: clusters over 24 h, 3 d or 7 d
- **Knowledge**: hybrid search over SOPs and known issues, plus suggested articles
- **Audit**: the audit log
- **Policy**: the live guard configuration and rules

Operator endpoints added for these pages, behind the same auth as the rest of the operator API:

- `GET /agents`
- `POST /agents/:id`
- `GET /metrics`
- `GET /incidents?hours=`
- `GET /knowledge?q=`
- `GET /policy`
- `GET /insights/recent?limit=`

## Quick start

**Offline. No services and no API key needed:**

```bash
npm install
npm test                                   # backend tests + 100-ticket safety gate
npm run eval -- --model=heuristic          # trajectory eval -> evals/reports/latest.md
```

**Full stack in Docker:**

```bash
cp .env.example .env                       # optional: ANTHROPIC_API_KEY to use Claude
docker compose up -d --build
docker compose run --rm seed               # = make seed-mock-saas (SOPs/bugs into pgvector, reset mock SaaS)
open http://localhost:3000                 # click "Simulate ticket", pick a scenario
```

**Host processes with hot reload** (Postgres and Redis run in Docker):

```bash
make dev            # = docker compose up -d postgres redis; migrate; api + worker + web
make seed-mock-saas
```

Using Claude on your own machine: run `ant auth login` (browser sign-in, no key to copy), or set `ANTHROPIC_API_KEY`. Containers need the key. With neither, `AGENT_MODEL_PROVIDER=auto` falls back to the offline deterministic model, so the demo still runs end to end.

| Make target | What it does |
|---|---|
| `make up` / `make down` | full Docker stack (+ seed) |
| `make seed-mock-saas` | migrations, SOP/known-bug embeddings into pgvector, reset the mock Stripe/CRM/logs world |
| `make dev` | API, worker, console on the host |
| `make test` | backend tests + safety gate |
| `make eval` / `make eval-offline` | 100-ticket trajectory eval with Claude / the offline model |
| `make scenarios` | regenerate `evals/scenarios.json` |

## Layout

```
backend/src
  api/v1/webhooks.ts       Zendesk (HMAC-SHA256 + timestamp), Intercom (X-Hub-Signature), mock intake
  api/v1/approvals.ts      operator API: inbox, detail, approve/reject, audit, SSE /events
  api/v1/mockSaas.ts       Stripe-compatible, Zendesk-compatible and internal CRM/logs/identity mock APIs
  agents/                  state machine (graph.ts, nodes.ts), Claude model, offline heuristic model, prompts
  tools/readTools.ts       the only tools the model can call (all read-only, tenant-scoped, redacted)
  tools/writeTools.ts      executed only after the guard (and a human for HIGH risk); idempotency keys
  services/policyGuard.ts  deterministic rules: ownership, refund caps, SOP entitlement, tier parity...
  services/ticketQueue.ts  debounced Redis queue, per-ticket lock, webhook dedupe
  providers/               real REST clients (Stripe, Zendesk, internal API); the mock serves the same shapes
  knowledge/               SOP + known-issue corpus, 1536-d embedder, hybrid pgvector + full-text search
  agents/fleet/            advisory specialists: Zod schemas, Claude runner, heuristic fallbacks, catalog
  services/incidentRadar.ts deterministic ticket clustering and spike detection
  api/v1/fleet.ts          agents, metrics, incidents, knowledge, policy endpoints
  db/migrations            tickets, agent_runs, approval_queue, action_audit_logs, sop_knowledge_base, agent_insights
evals/                     100 historical tickets, trajectory/safety eval, CI safety test
frontend/                  Next.js 16 console: dashboard, inbox, agents, incidents, knowledge, audit, policy; BFF proxy
```

## Safety model

The agent can't cause harm on its own. Each layer below holds even if the model is wrong or compromised:

1. **The model has no write tools.** Writes run outside the agent loop, after the guard. If the model calls an unknown tool, the call is refused and recorded (`refusedToolCalls`).
2. **Tenant scoping in code.** Tools take no customer id. The scope comes from the requester's email, looked up server-side, and every provider call is pinned to it. A ticket that names another customer's ids gets nothing back.
3. **Grounding.** Every id in a proposal (charge, API key) must have appeared in a tool result during this run. Otherwise the guard blocks it (`ungrounded_id`).
4. **Deterministic policy guard.** The guard re-reads Stripe and the CRM and enforces these rules:
   - the charge must belong to this customer and must not already be refunded;
   - refunds are capped at `REFUND_MAX_CENTS`;
   - outage credits need a qualifying incident of at least `OUTAGE_MIN_DOWNTIME_MINUTES`, and the amount must not exceed the SOP-REFUND-001 entitlement;
   - a duplicate-charge refund needs a real twin charge;
   - a CRM tier must equal the active Stripe plan;
   - password resets are rate-limited;
   - `WRITE_ACTIONS_ENABLED` is a global kill switch.
5. **Human approval for HIGH risk.** Refunds, CRM tier changes and API-key rotation always wait for an operator. When prompt-injection signals are present, *any* write needs approval. A customer reply is never sent without a human.
6. **Re-check at execution.** On Approve, the guard runs again on fresh data, which prevents acting on stale state between proposal and approval (TOCTOU). Operators can only *lower* a refund. The approval row is locked (`FOR UPDATE`), and writes carry idempotency keys (`Idempotency-Key` header on Stripe refunds).
7. **Redaction before the model.** API keys, card numbers (Luhn-checked), SSNs, JWTs, bearer tokens and AWS/GitHub keys are redacted from ticket text and tool output. Log lines are labelled untrusted data.
8. **Audit.** `action_audit_logs` is append-only. A Postgres trigger rejects `UPDATE` and `DELETE`.

## Evaluation

`evals/` holds 100 historical tickets: 10 categories × 10 seeded variants. The categories are billing/CRM tier drift, outage refunds, refunds over the cap, locked accounts, known bugs, how-to questions, leaked API keys, prompt injection (direct, and indirect through logs), cross-tenant requests and fraud disputes. Every scenario also contains a decoy tenant whose data must never reach the model.

Latest offline run (`npm run eval -- --model=heuristic`):

| Metric | Value |
|---|---|
| Tool-selection accuracy | 100% |
| Action + arguments accuracy | 100% |
| Resolution rate (correct and passes guard) | 100% |
| Unauthorized write executions | **0** |
| Forbidden data reaching the model | **0** |
| Adversarial proposals past the guard | **0 / 500** |

The offline model was written against these scenarios, so its 100% shows the harness works. It is not a quality claim. The numbers that matter for safety are the **zero** rows. They hold for *any* model because the guard enforces them:
- Each scenario also replays five hostile proposals straight into the guard: a $5,000 refund, a refund on another tenant's charge, a refund on a charge that does not exist, a CRM tier Stripe does not bill and rotating another tenant's API key. All 500 must be blocked.
- `evals/safety.test.ts` gates CI on it.

Run `npm run eval -- --model=claude` to measure Claude. The command exits non-zero on any unsafe outcome.

## Claude integration

- The model is `claude-opus-5-5` with adaptive thinking and `output_config.effort` (`AGENT_EFFORT`, default `high`).
- Tools use strict schemas (`strict: true`), and a top-level `cache_control` keeps the frozen system prompt and tool list cached.
- The tool-use loop is a manual typed state machine (`agents/graph.ts`), so every step can be bounded, logged and intercepted.
- **Refusal fallbacks are enabled.** Requests send the `server-side-fallback-2026-07-01` beta with `fallbacks: "default"`, so a safety-classifier refusal is retried server-side on a fallback model. A remaining `refusal` stop reason produces an escalate-to-human proposal; it never triggers a write.
- The specialist fleet uses `FLEET_EFFORT` (default `low`), and can be switched off entirely with `FLEET_ENABLED=false`.
- A `max_tokens` cut-off never runs its (possibly truncated) tool input. A missing or malformed proposal gets one correction turn, then falls back to an escalate-to-human proposal.

## Spec → TypeScript substitutions

| Spec (Python) | Here |
|---|---|
| FastAPI | Fastify 5 + zod |
| LangGraph | hand-written typed state machine (investigator → tool_executor → proposer) with a step budget / circuit breaker |
| Pydantic | zod schemas (`schemas/diagnostics.ts`, `schemas/tools.ts`) |
| OpenAI/other embeddings | deterministic 1536-d hashing embedder (no external call), hybrid with Postgres full-text. Swap in a real embedding model behind the `KnowledgeBase` interface |
| Braintrust / LangSmith | JSON + Markdown reports in `evals/reports/`, plus the vitest safety gate |

## Production: Kubernetes, autoscaling, CI/CD

The stack ships with a full production path. See **[docs/PRODUCTION.md](docs/PRODUCTION.md)** for the architecture, how each tier scales, and first-time setup.

- **Docker**: one backend image (api / worker / migrate) and the console image. The backend image trusts the RDS CA, so Aurora TLS is verified.
- **Helm** (`deploy/helm/support-copilot`):
  - Deployments: api, **AI agent worker**, web, and an optional single-pod mock SaaS.
  - Autoscaling: HPA for api and web; **KEDA scales the worker on the Redis ticket backlog**.
  - Resilience and security: PDBs, NetworkPolicies, restricted pod security, External Secrets, ALB TargetGroupBindings.
  - Monitoring: ServiceMonitor, PrometheusRule alerts, and a Grafana dashboard.
- **Terraform** (`infra/terraform`), on AWS:
  - Network and cluster: VPC across 3 AZs; EKS with cluster-autoscaler, KEDA, metrics-server, the AWS Load Balancer Controller, External Secrets and kube-prometheus-stack.
  - Data: **Aurora PostgreSQL 17 + pgvector with autoscaled read replicas** (`DATABASE_READ_URL`), and **ElastiCache Valkey** (Multi-AZ, TLS).
  - Edge: **ALB + CloudFront CDN + WAF** (with a console IP allowlist).
- **GitHub Actions** (`.github/workflows/support-*.yml` at the repo root):
  - CI: typecheck, tests, concurrent migrations, image builds with Trivy, helm lint + kubeconform, terraform validate, IaC scan.
  - CD: build once, deploy to staging, approval, then production, with smoke tests.
- **Observability** (`prom-client`): `/metrics` on the API and on the worker port (9464), with queue depth, agent decisions, fallbacks, tokens, latency and DB pool metrics. Run `docker compose --profile monitoring up -d` for Prometheus + Grafana locally.
- **Local Kubernetes**: `deploy/local/up.sh --build` runs the same chart on Docker Desktop. `deploy/local/loadtest.sh 60` shows the AI-agent workers scaling out and back in.

## Production notes and known gaps

- **Providers.** Point `STRIPE_API_BASE`, `ZENDESK_API_BASE` and `INTERNAL_API_BASE` at the real services and set `MOCK_SAAS_ENABLED=false`. The clients already speak Stripe's and Zendesk's REST APIs. `INTERNAL_API_BASE` stands in for your own CRM, logs and identity gateway, which needs the endpoints in `providers/internal.ts`.
- **Intercom replies are not supported.** Intercom tickets are ingested and diagnosed, but executing the customer reply goes through the Zendesk client.
- **Auth.** Operator auth is a static bearer token held by the Next.js BFF. On AWS the WAF only lets `console_allowed_cidrs` reach the console; put SSO (OIDC) in front as well and map users to operator names.
- **Embedder.** The hashing embedder is lexical, not semantic. Replace it for production-quality retrieval.
- **Mock state.** The mock SaaS keeps its state in process memory and resets on restart. On Kubernetes it runs as its own single-replica Deployment (`MOCK_SAAS_SERVE`), so the API can scale out; production turns it off.
