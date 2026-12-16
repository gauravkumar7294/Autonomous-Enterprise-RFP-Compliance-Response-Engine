# Quick FDE commands (Git Bash / WSL / macOS / Linux). On plain Windows use the npm scripts directly.
.PHONY: up down install migrate seed sample dev test test-db eval eval-e2e typecheck

up:            ## start Postgres (pgvector) + Redis
	docker compose up -d postgres redis

down:
	docker compose down

install:
	npm install

migrate:
	npm run migrate

seed:          ## ingest samples/knowledge (needs OPENAI_API_KEY)
	npm run seed

sample:        ## generate samples/globex_security_questionnaire.xlsx
	npm run sample:rfp

dev:           ## API + worker + web (Slack app: npm run dev:slack)
	npx --yes concurrently -n api,worker,web "npm run dev:api" "npm run dev:worker" "npm run dev:web"

test:
	npm test

test-db:       ## includes pgvector integration tests
	RUN_DB_TESTS=1 npm test

eval:
	npm run eval

eval-e2e:
	npm run eval:e2e -w evals

typecheck:
	npm run typecheck
