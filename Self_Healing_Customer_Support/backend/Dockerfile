# syntax=docker/dockerfile:1.7
# Backend image: one image, several processes (api, worker, migrate, seed), chosen by the command.
# Build from the repo root:  docker build -f backend/Dockerfile -t copilot-backend .

FROM node:24-bookworm-slim AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY evals/package.json evals/
COPY frontend/package.json frontend/

# Tests + eval suite (dev dependencies included).
FROM base AS dev
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace backend --workspace evals --include-workspace-root
COPY tsconfig.base.json ./
COPY backend backend
COPY evals evals
WORKDIR /app/backend
CMD ["node", "../node_modules/vitest/vitest.mjs", "run"]

FROM base AS deps
# Production dependencies only (tsx is a runtime dependency: it runs the TypeScript sources).
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace backend --include-workspace-root --omit=dev

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NODE_OPTIONS="--enable-source-maps" \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Amazon RDS CA bundle: DB_SSL=require verifies Aurora's certificate (rejectUnauthorized: true).
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem
WORKDIR /app
COPY --from=deps --chown=node:node /app /app
COPY --chown=node:node tsconfig.base.json ./
COPY --chown=node:node backend backend
WORKDIR /app/backend
USER node
EXPOSE 8000
ENTRYPOINT ["/usr/bin/tini", "--"]
# node runs directly (not via npm) so SIGTERM reaches the app and shutdown is graceful.
CMD ["node", "--import", "tsx", "src/main.ts"]
# worker:  ["node", "--import", "tsx", "src/worker.ts"]
# migrate: ["node", "--import", "tsx", "src/db/migrate.ts"]
# seed:    ["node", "--import", "tsx", "src/scripts/seed.ts"]
