# Autonomous Enterprise RFP & Compliance Response Engine (TypeScript)

Turns a 200-row security questionnaire into a completed, cited, SME-reviewed workbook. Answers are drafted **only** from approved, non-expired compliance documents. Every answer carries exact source citations and a confidence score. Low-confidence rows go to a human in Slack or the dashboard. Answers are written back into the client's **original** Excel template without breaking formulas, dropdowns, or formatting.

## Python → TypeScript mapping

| Original spec (Python) | This implementation (TypeScript) |
|---|---|
| FastAPI | **Fastify 5** (`backend/src/main.ts`) |
| LangGraph | **LangGraph.js** `StateGraph` + `Annotation.Root` (`backend/src/agents`) |
| Instructor + Pydantic | **Zod** + OpenAI `responses.parse` / `zodTextFormat` (`backend/src/schemas/agentOutputs.ts`) |
| Celery / ARQ + Redis | **BullMQ** + Redis (`backend/src/workers`) |
| SQLAlchemy + Alembic | `pg` + plain SQL migrations (`backend/src/db`) |
| openpyxl (read) | **exceljs** (`services/excelParser.ts`) |
| openpyxl (write) | **Surgical OOXML patcher**: JSZip + xmldom (`services/excelWriter.ts`), see below |
| LlamaParse / Unstructured | LlamaParse REST, with a local `unpdf` fallback (`services/docIngestor.ts`) |
| Cohere / BGE reranker | Cohere Rerank v2 REST (falls back to RRF order) |
| Slack Bolt (Python) | **@slack/bolt** JS (`services/slackApp.ts`) |
| pydantic BaseSettings | Zod-validated env (`core/config.ts`) |
| pytest | **Vitest** |

## Architecture

```
  Next.js dashboard ──► Fastify API ──► BullMQ (Redis) ──► Worker
        ▲                   │                                 │
        │                   ▼                                 ▼
        │            Postgres + pgvector ◄──── ingest ── parse RFP ── triage (cheap LLM)
        │            (vector + tsvector)                      │
        │                   ▲                                 ▼  per row
        │                   └──── hybrid retrieve ◄── LangGraph.js drafting graph
        │                                                     │
        └──────── review / edit ◄──── Slack Block Kit ◄── PENDING_SME (confidence < 0.75)
                                                              │
                                            approve all ──► surgical .xlsx write-back
```

### Drafting graph (`backend/src/agents/graph.ts`)

```
START → retrieve_docs → rerank_docs ─(no chunks)─► no_context ─► finalize → END
                              └──► draft_answer → verify_answer ─(grounded | max attempts)─► finalize
                                        ▲               │
                                        └── ungrounded ─┘  (retry with the auditor's feedback)
```

- **retrieve_docs**: one SQL statement runs pgvector cosine ANN and Postgres full-text search side by side and fuses them with Reciprocal Rank Fusion. Documents are filtered by `effective_at <= asOf < expires_at` **before** ranking, so an expired 2023 policy can never be cited. `asOf` can be replayed for audits.
- **rerank_docs**: a Cohere cross-encoder narrows the top 15 down to the top 4.
- **draft_answer**: returns a strict Zod schema with `answer_text`, `citations[{chunk_id, document, section, page, quote}]`, `confidence_score` and `needs_sme_review`. The answer follows the format the questionnaire expects (Yes/No, Yes/No + explanation, or free text).
- **verify_answer**: a deterministic check rejects cited chunk IDs that weren't in the retrieved context. An LLM judge then checks faithfulness. If the draft is ungrounded, it loops back once with the auditor's feedback.
- **finalize**: if the answer is still ungrounded after retries, confidence is capped at 0.4. Auto-approval requires all of: grounded, confidence ≥ `CONFIDENCE_THRESHOLD`, and the model not asking for an SME.

### Why a surgical Excel writer

Round-tripping a client's workbook through a spreadsheet library (exceljs, openpyxl, and others) silently drops anything the library doesn't model: charts, pivot caches, some data validations, macros, custom XML. `excelWriter.ts` instead opens the `.xlsx` zip and rewrites **only** the target `<c>` cells as inline strings. Each cell keeps its style index, so the rest of the package stays byte-identical. If an overwritten cell held a formula, the calc chain is dropped so Excel rebuilds it. Tests assert that `styles.xml` is unchanged and that formulas, dropdowns and hidden sheets survive.

### Messy-sheet parsing

`excelParser.ts` handles: banner rows above the header, header detection by label (`Question` / `Requirement` / `Control`, `Response` / `Answer`, `Comments` / `Evidence`), a fallback that uses column statistics when there are no labels, merged section titles, hidden helper tabs, rows that are already answered, and the context to the left of each question (e.g. `DP-01 | Encryption`), which is fed to retrieval. A cheap LLM pass then drops section headers and instructions. With no API key, a regex fallback does this instead.

## Demo mode (no backend needed)

The dashboard ships with a fictional demo dataset: 6 client questionnaires, 10 knowledge-base documents (one expired, two expiring soon), cited passages, and an activity feed. If the API at `NEXT_PUBLIC_API_URL` can't be reached, the UI switches to this dataset automatically and shows a **Demo data** badge in the top bar.

```bash
npm install
npm run dev:web                   # open http://localhost:3000
```

Everything in the demo works: uploads (drafting runs row by row), approve/edit/re-draft, export, CSV download, and knowledge-base upload/expiry/delete. Demo state is saved in `localStorage`. **Reset** in the badge restores the seed data. Set `NEXT_PUBLIC_DEMO_MODE=1` to always use demo data, or `=0` to turn the fallback off.

## Quick start

```bash
cp .env.example .env              # add OPENAI_API_KEY, JWT_SECRET (+ ANTHROPIC_API_KEY if LLM_PROVIDER=anthropic)
docker compose up -d postgres redis
npm install
npm run migrate
npm run seed                      # ingest samples/knowledge (6 docs, one deliberately expired)
npm run sample:rfp                # writes samples/globex_security_questionnaire.xlsx

npm run dev:api                   # :8000
npm run dev:worker
npm run dev:web                   # :3000
npm run dev:slack                 # optional, :3001
```

Open http://localhost:3000 (sign-in is off for now, see [Users & roles](#users--roles)). Upload `samples/globex_security_questionnaire.xlsx`. Then review the "Needs review" rows and download the completed workbook.

Full stack in Docker: `docker compose up --build` (add `--profile slack` to include the Slack app).

### Slack setup
1. Create a Slack app with bot scopes `chat:write` and `chat:write.public`, then install it to your workspace.
2. Under Interactivity, set the Request URL to `https://<public-host>/slack/events` (port 3001; use ngrok locally).
3. Set `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` and `SLACK_REVIEW_CHANNEL` in `.env`.

**Approve** finalizes the draft. **Edit** opens a modal; submitting it saves and approves the edited answer. Both update the original message in place and are written to `audit_log`. When the last row is resolved, the export runs automatically.

## AI features & automation

| Feature | Where | Model tier |
|---|---|---|
| Answer drafting + grounding verifier | worker (LangGraph) | chat |
| Row triage (is this a question? which category?) | RFP upload | fast |
| **Compliance Copilot**: chat over the knowledge base, cited answers, follow-ups (⌘J) | top bar, every page | chat |
| **AI rewrite**: shorten, expand, formal, plain English, lead with Yes/No, translate. Grounded in the cited sources; flags any added facts | review panel | chat |
| **AI insights**: executive summary, deal risks linked to rows, knowledge gaps with the document to add, win themes | review page | chat |
| **Auto-tag**: reads an uploaded document, fills title/type/version/dates and writes a summary | knowledge base | fast |

Automations (Settings → Automation, admin only; each writes to `audit_log`):
- re-draft every row still needing review when a new document finishes indexing;
- auto-tag and summarize uploaded documents;
- generate insights when drafting finishes;
- export the workbook once no rows await review;
- a daily expiry watchdog (08:00) that alerts Slack about documents expiring within N days.

**Switching provider.** Set `LLM_PROVIDER=anthropic` plus `ANTHROPIC_API_KEY` (from the Claude Console, stored in your deployment's secret manager), or `LLM_PROVIDER=openai`. All LLM calls go through `backend/src/core/ai/provider.ts`, so features don't change. On Claude, structured outputs are schema-validated, the system prompt is cached, and refusals on Opus 5.5 fall back server-side (`fallbacks: "default"`). Remove it in `anthropicProvider.ts` if you don't want it. Embeddings stay on OpenAI because Anthropic has no embeddings endpoint. Every call's tokens are logged to `ai_usage`, shown in Settings → AI & usage.

## Users & roles

> **Sign-in is currently turned off.** The app opens straight to the dashboard and every request acts as a built-in admin (the API logs a warning at startup). Only run it like this on a private network. To turn sign-in back on, set `AUTH_ENABLED=true` for the API and `NEXT_PUBLIC_REQUIRE_LOGIN=1` for the web app (rebuild the web app afterwards). Everything below then applies; nothing was removed.

Email/password sign-in (scrypt hashes, signed 12h sessions, 8 failed attempts / 15 min throttle). Every `/api/v1` route except sign-in requires a session.

| Role | Can |
|---|---|
| Admin | everything: users, knowledge base uploads/edits, automation settings, AI usage |
| Reviewer | upload questionnaires, approve/edit/re-draft answers, AI rewrite, insights, export |
| Viewer | read everything, use the Copilot |

**Demo accounts** (demo mode, or a dev database after `npm run seed:users`; the seed refuses to run with `NODE_ENV=production`). Password for all: `Demo@12345`

| Email | Role |
|---|---|
| `admin@demo.rfpengine.app` | Admin |
| `reviewer@demo.rfpengine.app` | Reviewer |
| `viewer@demo.rfpengine.app` | Viewer |

Set `NEXT_PUBLIC_SHOW_DEMO_LOGINS=1` to show these on the sign-in page against a real backend (sales demos). Delete the accounts or change their passwords before go-live.

**Forgot password** (`/forgot-password`): enter email → 6-digit one-time code → new password. Codes are stored only as an HMAC, expire after `OTP_TTL_MINUTES`, are single-use, and lock after 5 wrong guesses. Limits: 3 requests per email and 10 per IP per 15 min, 60 s between resends. Responses never reveal whether an email has an account, and a successful reset signs the user out everywhere. Delivery is pluggable (`backend/src/core/otp/`):
- `OTP_PROVIDER=console` (default): logs the code and shows it on screen. Development only.
- `OTP_PROVIDER=twilio`: stub ready for Twilio Verify. Follow the steps at the top of `twilioSender.ts`; nothing else changes. Users need a mobile number (Settings → Team → Add user, or the `phone` column) for SMS/WhatsApp.

Changing a user's role, deactivating them, or changing your password signs that user out of every session. The reviewer on every approval is the signed-in user (it is no longer taken from the request body).

## Tests & evals

```bash
npm test                              # unit: parser, surgical writer, chunker, graph routing (mocked LLM)
RUN_DB_TESTS=1 npm test -w backend    # + pgvector integration: hybrid/vector/keyword SQL, expiry filter, asOf replay
npm run eval                          # Recall@1/@4, MRR, stale-policy leakage per retrieval strategy
npm run eval:e2e -w evals             # + answer accuracy, citation accuracy, faithfulness, SME-routing P/R
```

The eval compares **vector without the expiry filter**, vector, BM25, hybrid RRF, and hybrid + rerank on `evals/golden_dataset.json`. It prints a markdown table and writes `evals/reports/*.json`. The golden set ships with 28 items over the sample corpus. In a client deployment, replace it with 50+ SME-approved pairs from their past RFPs.

## API

| Method | Path | |
|---|---|---|
| GET | `/api/v1/auth/setup-status` | `{needsSetup}`: true until the first admin exists |
| POST | `/api/v1/auth/setup` · `/auth/login` | `{name?, email, password}` → `{token, user}` |
| GET | `/api/v1/auth/me` | current user |
| POST | `/api/v1/auth/change-password` | `{current, next}` |
| POST | `/api/v1/auth/forgot-password` | `{email}` → `{channel, destination, expires_in_minutes, resend_after_seconds}` |
| POST | `/api/v1/auth/reset-password` | `{email, code, password}` |
| GET/POST/PATCH | `/api/v1/users[/:id]` | admin: list / add / change role or deactivate |
| GET/POST | `/api/v1/knowledge` | list / upload (multipart: `file`, `title`, `doc_type`, `domain`, `version`, `effective_at`, `expires_at`, `auto_tag`) (admin) |
| PATCH/DELETE | `/api/v1/knowledge/:id` | change expiry / delete |
| GET | `/api/v1/chunks/:id` | exact source chunk (citation drawer) |
| GET/POST | `/api/v1/rfps` | list / upload `.xlsx` (multipart: `file`, `client_name`) |
| GET | `/api/v1/rfps/:id` | project + all question rows |
| POST | `/api/v1/rfps/:id/export` | write approved answers now (partial export allowed) |
| GET | `/api/v1/rfps/:id/download` | completed workbook |
| POST | `/api/v1/questions/:id/review` | `{action: "approve"\|"edit", answer?}` (reviewer) |
| POST | `/api/v1/questions/:id/redraft` | re-run the graph for one row |
| POST | `/api/v1/questions/:id/assist` | AI rewrite `{action, text?, language?}` |
| POST | `/api/v1/rfps/:id/redraft-flagged` | re-queue every row needing review |
| GET/POST | `/api/v1/rfps/:id/insights` | read / generate AI insights |
| POST | `/api/v1/ai/copilot` | `{question, history?}` → cited answer |
| POST | `/api/v1/knowledge/:id/autotag` | `{apply}` AI metadata + summary (admin) |
| GET/PUT | `/api/v1/settings` | automation settings (PUT: admin) |
| GET | `/api/v1/ai/status` · `/ai/usage` | provider info · 30-day token usage (admin) |
| GET | `/api/v1/activity` | recent audit events, named |

All routes except `auth/setup-status`, `auth/setup`, `auth/login`, `auth/forgot-password` and `auth/reset-password` need `Authorization: Bearer <token>`.

## Production deployment (AWS)

The full production stack runs on AWS and is described in **[docs/PRODUCTION.md](docs/PRODUCTION.md)**: architecture, autoscaling, the capacity plan for ~10,000 users, cost, first-time setup and operations.

| | |
|---|---|
| `infra/terraform/` | Terraform: VPC (3 AZs), EKS, RDS PostgreSQL + pgvector, ElastiCache Redis, S3, ALB, CloudFront CDN, WAF, Secrets Manager, cluster add-ons |
| `deploy/helm/rfp-engine/` | Helm chart: api, worker, web, slack; HPA + KEDA autoscaling; PDBs; NetworkPolicies; Prometheus ServiceMonitor, alert rules and Grafana dashboard |
| `.github/workflows/` (repository root) | CI (tests, image scan, Helm, Terraform, IaC scan), CD (build once → staging → approval → production), Terraform plan/apply |
| `loadtest/` | k6 script to prove autoscaling before launch |

Process endpoints: the API serves `/livez`, `/readyz` and `/metrics` on its port; the worker serves the same on `WORKER_METRICS_PORT` (9100). Set `STORAGE_DRIVER=s3` and `S3_BUCKET` whenever more than one API/worker instance runs.

## Production notes

- **Idempotency**: state transitions are guarded `UPDATE … WHERE status=… RETURNING`, so BullMQ retries and concurrent workers can't double-draft a row or double-export a project.
- **Audit trail**: parse, draft, review and export events go to `audit_log` with the chunk IDs used. That gives you "why did we say this?" for every cell.
- **Storage**: `core/storage.ts` stores files on local disk (`STORAGE_DRIVER=local`, development) or in S3 (`STORAGE_DRIVER=s3`, production) behind the same two-function interface.
- **Auth**: built-in email/password + roles (see above). The server refuses to start in production with a missing or short `JWT_SECRET`. Not yet included: SSO/SAML, multi-tenant workspaces, billing. Add those before selling it as multi-customer SaaS; a single-tenant deployment per customer works today.
- **LlamaParse**: the REST endpoints in `docIngestor.ts` follow LlamaCloud's parsing API. Check them against your account's current API version. Markdown and text-based PDFs work without it.
- **Windows dev note**: if Windows Application Control blocks Next's native SWC binary, `@next/swc-wasm-nodejs` is installed as a fallback. Build with `NEXT_TEST_WASM_DIR=<repo>/node_modules/@next/swc-wasm-nodejs npx next build --webpack`. The Docker (Linux) build is unaffected.

## Layout

```
backend/src
  main.ts                 Fastify entry
  core/                   config, db pool, storage, OpenAI client
  db/                     SQL migrations + runner, audit helper
  schemas/agentOutputs.ts Zod structured-output contracts
  api/                    knowledge.ts, rfps.ts
  agents/                 state.ts, prompts.ts, nodes.ts, graph.ts (+ graph.test.ts)
  services/               excelParser, excelWriter, questionTriage, chunker, docIngestor,
                          retriever, rfpWorkflow, slackNotifier, slackApp
  workers/                queue.ts (BullMQ), worker.ts
  scripts/                seedKnowledge.ts, makeSampleRfp.ts
evals/                    golden_dataset.json, run_evals.ts, reports/
frontend/src              Next.js App Router: projects, knowledge base, side-by-side review + CitationDrawer
samples/                  fictional vendor knowledge base + generated messy questionnaire
```
