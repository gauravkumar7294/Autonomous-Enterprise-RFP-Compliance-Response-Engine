# Shortcuts (Git Bash / WSL / macOS / Linux). On plain Windows use the docker compose / npm commands.
.PHONY: up down seed logs test workflow-test eval eval-offline eval-oracle sample typecheck dev

up:              ## full stack: postgres, temporal (+UI :8233), api :8000, worker, web :3000
	docker compose up -d --build

down:
	docker compose down

seed:            ## migrations + mock-ERP fixtures (30 POs, 8 vendors, paid-invoice history)
	docker compose run --rm seed

logs:
	docker compose logs -f api worker

test:            ## unit tests (Linux container: Temporal/vitest native addons)
	docker compose --profile test run --rm test

workflow-test:   ## Temporal workflow tests on the time-skipping test server
	docker compose --profile test run --rm workflow-test

eval:            ## 30-case eval with the configured extractor (vision model if ANTHROPIC_API_KEY is set)
	docker compose --profile test run --rm eval

eval-offline:    ## no API key needed: text-layer extractor
	EVAL_ARGS=--extractor=heuristic docker compose --profile test run --rm eval

eval-oracle:     ## perfect extraction: checks the reconciler's decisions only
	EVAL_ARGS=--extractor=oracle docker compose --profile test run --rm eval

sample:          ## regenerate evals/synthetic_docs + evals/ground_truth.json on the host
	npm run sample:docs

typecheck:
	npm run typecheck

dev:             ## host processes against `docker compose up -d postgres temporal`
	npx --yes concurrently -n api,worker,web "npm run dev:api" "npm run dev:worker" "npm run dev:web"
