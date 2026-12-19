# Multi-Modal Supply Chain & Invoice Reconciliation Agent

An agent that reads vendor invoices and bills of lading (born-digital PDFs, skewed scans, handwritten
receiving notes, strikethroughs, signatures), runs a deterministic **3-way match** against the purchase
order, auto-approves clean invoices into the ERP, and parks everything else in front of an analyst with
the evidence boxed on the page. Built entirely in **TypeScript**.

```
 e-mail (SendGrid / Postmark) ─┐
 S3 drop (direct / SNS / EB) ──┼─► ingest ─► documentIntakeWorkflow (Temporal, one per file)
 dashboard upload ─────────────┘              render (MuPDF) → classify → extract (Claude vision) → ground boxes
                                              │
                                              ▼ signalWithStart, keyed by PO number
                                     reconcilePoWorkflow  (one per PO, durable, waits for the BOL)
                                              │ 3-way match (pure, Decimal arithmetic, fail-closed)
                         ┌────────────────────┴─────────────────────┐
                    MATCHED                                      EXCEPTION
           post payment to ERP (idempotent)        ticket → Slack / Linear / Jira, reminders every 24 h
                  AUTO_APPROVED                    workflow waits for the analyst's signal (days if needed)
                                                   Approve short-pay / Approve full / Reject → ERP → RESOLVED
```

## The design in TypeScript

| Python design             | This implementation                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------- |
| FastAPI                   | Fastify 5 + Zod (`backend/src/main.ts`, `api/v1/*`)                                  |
| Temporal (Python SDK)     | Temporal TypeScript SDK (`workflows/workflows.ts`, `activities.ts`, `worker.ts`)    |
| Instructor + Pydantic     | Claude structured outputs with Zod schemas (`schemas/extraction.ts`, `vlmExtractor.ts`) |
| pdf2image                 | MuPDF (WASM): page images, text layer, word boxes (`pdfProcessor.ts`)               |
| Azure DI / Docling        | Optional Azure DI `prebuilt-read` OCR for word boxes on scans (`layoutProvider.ts`) |
| SQLAlchemy + Alembic      | `pg` + SQL migrations with an advisory lock (`db/migrations`, `db/migrate.ts`)      |
| pytest                    | Vitest (unit) + `@temporalio/testing` time-skipping (workflows)                     |
| Next.js frontend          | Next.js 16 + Tailwind 4 (`frontend/`)                                               |

## AP Copilot (Claude agent)

The dashboard (product name **Clearmatch**) has an **AP Copilot** drawer: "Ask Copilot" in the header, or
"Explain with Copilot" on a reconciliation. It is a Claude agent (`claude-opus-5-5`, adaptive thinking,
beta Tool Runner, streamed over SSE from `POST /api/v1/agent/chat`) with **read-only** tools: queue
summary, reconciliations, PO lookup, vendor history, intake documents. It can draft a decision
(`propose_decision`), but it never submits one. The analyst confirms the draft in the UI, and the
confirmation goes through the normal decision endpoint and audit trail. Vendor document text reaches the
model labelled as untrusted data. Code: `backend/src/agent/`, `frontend/src/components/Copilot.tsx`.
Turn it off with `AGENT_ENABLED=false`. Without `ANTHROPIC_API_KEY` it reports itself unavailable.

## Production

AWS, all as code. Full runbook: [docs/PRODUCTION.md](docs/PRODUCTION.md).

- **Terraform** (`infra/terraform`): VPC across 3 AZs, EKS, **CloudFront CDN + WAF**, **ALB**, **Aurora
  PostgreSQL with auto-scaled read replicas** (reads routed to the reader endpoint), S3, Secrets Manager,
  KEDA, cluster-autoscaler, kube-prometheus-stack (**Prometheus + Grafana + Alertmanager**).
- **Helm** (`deploy/helm/recon`): api / worker / web, HPA on api and web, KEDA scaling of Temporal
  workers on queue backlog, PDBs, NetworkPolicies, ServiceMonitor, alert rules, Grafana dashboard.
- **GitHub Actions** (`.github/workflows/recon-*.yml` at the repository root): CI (typecheck, tests,
  migrations, image build + Trivy, Helm lint + kubeconform, Terraform validate, IaC scan) and CD
  (build once → staging → approval → production), plus a Terraform plan/apply pipeline.

No Python is needed anywhere. That includes the synthetic PDF generator, which uses pdf-lib and MuPDF.

## Layout

```
backend/src
  api/v1/            ingest (upload, SendGrid, Postmark, S3 events), reconciliations, documents, mock ERP, agent (Copilot SSE)
  agent/             AP Copilot: system prompt + Tool Runner loop (copilot.ts), read-only tools (tools.ts)
  core/metrics.ts    Prometheus metrics (/metrics): HTTP, Copilot, DB pools, business state
  workflows/         Temporal workflows, activities, worker
  services/
    pdfProcessor     render pages at Claude's high-res tier size (no server-side resize → pixel boxes stay exact)
    classifier       keyword triage (PO / BOL / INVOICE); vision fallback; filename last
    vlmExtractor     Claude extraction: handwriting, strikethroughs, short-ship notes, signatures, pixel boxes
    heuristicExtractor  offline text-layer extractor (no API key; born-digital only, fails closed on scans)
    grounding        snaps every field to text-layer/OCR word boxes, else keeps the model's box
    extractionMapper confidence gates: anything below MIN_FIELD_CONFIDENCE becomes a blocking finding
    reconciler       the 3-way match (pure function)
    erpClient / ticketNotifier / ingestion / money (decimal.js) / normalise
  db/                schema (purchase_orders, po_line_items, documents, reconciliation_runs, audit_logs, …)
  fixtures/          30 deterministic POs + vendors + paid-invoice history for the mock ERP
evals/
  src/scenarios.ts   30 scenarios: what is messy about each, and the decision it must produce
  src/generateSyntheticDocs.ts   renders them to PDFs (scans are rasterised, skewed, noisy, image-only)
  src/runExtractionEval.ts       triage accuracy, field-level P/R/F1, false-approval rate
  synthetic_docs/, ground_truth.json
frontend/src/app
  page.tsx           exception queue + stats
  audit/[id]/        split screen: page images with bounding boxes ↔ 3-way table, findings, decision
  intake/            upload + document status / triage list
frontend/src/components/Copilot.tsx   Copilot drawer, streaming chat, decision-draft confirmation
infra/terraform/     bootstrap (state, ECR, GitHub OIDC) + envs/{staging,production} + modules/platform
deploy/helm/recon/   Kubernetes chart (HPA, KEDA, PDB, NetworkPolicy, ServiceMonitor, alerts, dashboard)
deploy/observability/  local Prometheus + Grafana provisioning (compose profile "observability")
docs/PRODUCTION.md   architecture, scaling and first-time setup
```

## The 3-way match

`services/reconciler.ts` is a pure function of `{po, invoice, bol, priorInvoices, policy}`. It uses Decimal
money and per-SKU grouping, and lists blocking findings first.

| Check          | Rule                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------ |
| Quantity       | billed ≤ received (BOL after handwritten notes / strikethroughs) and ≤ ordered                    |
| Price          | invoice unit price within ±2% of the PO price (`PRICE_TOLERANCE_PCT`)                            |
| Duplicates     | same file hash, same vendor + normalised invoice # (`NW-004512` = `NW-4512`), or same vendor + total with a near-identical number |
| Math           | Σ lines = subtotal; subtotal + tax + freight = total; each line = qty × price                    |
| Also           | PO exists/open, vendor & currency match, unordered items, freight ≤ allowance, receiver signature, hand-altered invoices |

**Fail closed.** These all become **blocking** findings, so they can never be auto-approved:
- a missing field
- a field read below 0.85 confidence
- a scanned page no vision model has reviewed
- a missing BOL

For short shipments the reconciler recommends a payable amount: payable quantity × PO price, plus
prorated tax, plus freight up to the allowance. Example message:
`Line 3 SKU-902: Billed for 100 units, BOL handwritten note confirms 92 received ("Rec'd 92/100 - 8 damaged"). Variance: -$480.00`

## Run it

Requires Docker. Everything below works on Windows, macOS and Linux.

```bash
cp .env.example .env              # optional: ANTHROPIC_API_KEY=... for the vision extractor
docker compose up -d --build      # postgres, temporal (UI :8233), api :8000, worker, web :3000
docker compose run --rm seed      # mock-ERP fixtures: 30 POs, vendors, paid history
docker compose --profile observability up -d   # optional: Prometheus :9090, Grafana :3001 (admin/admin)
```

Open http://localhost:3000. Go to **Document intake** and drop in an invoice and its BOL from
`evals/synthetic_docs/case-13/`, the handwritten short-ship case. The run shows up in the queue, and the
Temporal UI at http://localhost:8233 shows the PO workflow waiting for your decision.

Without an API key the offline extractor is used. Born-digital documents work end-to-end. Scans go to
human review, because a scan cannot be read without the vision model.

Webhooks: `POST /api/v1/ingest/sendgrid?token=…`, `/ingest/postmark?token=…`, `/ingest/s3-event?token=…`
(token = `WEBHOOK_TOKEN`; the API refuses to start in production with the dev token).

## Tests and evals

```bash
docker compose --profile test run --rm test            # unit + API tests (reconciler, pipeline, extraction, Copilot route)
docker compose --profile test run --rm workflow-test   # 9 Temporal workflow tests (time-skipping)
docker compose --profile test run --rm eval            # 30 cases, extractor from .env
EVAL_ARGS=--extractor=oracle docker compose --profile test run --rm eval   # reconciler only
```

The eval suite also runs on the host with no native code: `npm run sample:docs`, then
`npm run eval -- --extractor=heuristic|vlm|oracle`. Add `--cases=case-13,case-16` for a subset. The
eval exits non-zero on **any false approval**. Results, with per-field scores and every field error, go to
`evals/results/`.

Latest results (`npm run eval`):

| Extractor              | False approvals | False rejections | Code recall | Field F1 | Notes |
| ---------------------- | --------------- | ---------------- | ----------- | -------- | ----- |
| oracle (perfect read)  | **0 / 19**      | 0 / 11           | 100%        | n/a      | reconciler decisions on all 30 cases |
| heuristic (offline)    | **0 / 19**      | 4 / 11           | 89.5%       | 90.4% (P 99.3%) | all misses are scans: fail closed to a human |
| vlm (claude-opus-5-5)  | not run yet     |                  |             |          | needs `ANTHROPIC_API_KEY` |

## Claude usage notes

- Extraction uses `claude-opus-5-5` with structured outputs (Zod schema) and effort `high`.
  Classification falls back to `claude-haiku-5-5` only when the keyword check is not confident.
- Page images are sized to the high-res vision tier (≤ 2576 px edge, ≤ 4784 image tokens), so the model's
  pixel boxes map 1:1 onto the stored PNGs.
- **Server-side refusal fallback is enabled** for Opus 5.x (`server-side-fallback-2026-07-01`, falling back
  to `claude-opus-4-8`). If a safety classifier declines a page, the request is retried server-side instead
  of failing the activity. Remove `FALLBACK` in `vlmExtractor.ts` to opt out.
- A `refusal` or `max_tokens` stop, or a schema error, is a non-retryable activity failure. That
  document goes to triage instead of being retried forever.

## Known gaps / before production

- **No authentication** on the API or the dashboard. The analyst e-mail on a decision is self-reported
  (Copilot-drafted decisions included). Put the app behind SSO (e.g. an OIDC proxy or ALB OIDC auth)
  and take the actor from the identity, not the form.
- The ERP is a mock (`/erp/v1`). `erpClient.ts` is the seam for the real one; payments already carry an
  idempotency key.
- Local compose stores files on a shared volume (`STORAGE_DRIVER=local`). Use `STORAGE_DRIVER=s3` in
  production. MinIO's Docker image is no longer published, so it is not in compose.
- The vision-model eval has not been run here; run `npm run eval -- --extractor=vlm` with a key.

## Windows notes

If Windows Application Control blocks native Node addons (`.node` files), the Temporal worker, Vitest
and Next's native SWC can't load on the host. Run them in Docker (above). On the host:
- tsx, tsc, the API, the evals and MuPDF all work, since they're WASM or JS.
- The frontend builds with `npm run build:wasm -w frontend` and
  `NEXT_TEST_WASM_DIR=<repo>/node_modules/@next/swc-wasm-nodejs`.

The npm scripts call `node ../node_modules/...` directly, because the `&` in this folder's name breaks
npm's `.cmd` shims.
