# Shortcuts (Git Bash / WSL / macOS / Linux). On plain Windows run the npm / docker compose commands directly.
.PHONY: up down logs seed-mock-saas dev infra test eval eval-offline scenarios typecheck

up:              ## full stack in Docker: console :3000, API :8000, worker, postgres+pgvector, redis
	docker compose up -d --build
	docker compose run --rm seed

down:
	docker compose down

logs:
	docker compose logs -f api worker

seed-mock-saas:  ## migrations + embed SOPs/known bugs into pgvector + reset the mock Stripe/CRM/logs world
	npm run seed

infra:           ## only postgres + redis in Docker (for `make dev`)
	docker compose up -d postgres redis

dev: infra       ## API, worker and console as host processes with hot reload
	npm run migrate
	npx --yes concurrently -k -n api,worker,web "npm run dev:api" "npm run dev:worker" "npm run dev:web"

test:            ## backend unit/integration tests + 100-ticket safety gate (offline, no services)
	npm test

eval:            ## trajectory eval; uses Claude when credentials are present, else the offline model
	npm run eval

eval-offline:    ## trajectory eval with the deterministic offline model (no API key)
	npm run eval -- --model=heuristic

scenarios:       ## regenerate evals/scenarios.json (the 100 historical tickets)
	npm run eval:scenarios

typecheck:
	npm run typecheck
