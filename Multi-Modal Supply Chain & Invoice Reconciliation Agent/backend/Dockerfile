# syntax=docker/dockerfile:1.7
# Backend image: one image, three processes (api, worker, migrations), chosen by the container command.
# Build from the repo root:  docker build -f backend/Dockerfile -t recon-backend .

FROM node:24-bookworm-slim AS base
# CA certificates: TLS to Temporal Cloud, S3, the Claude API, and the Temporal test-server download.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY evals/package.json evals/
COPY frontend/package.json frontend/

# Everything needed to run the tests and the eval suite (dev dependencies included).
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
# Writable dir for STORAGE_DRIVER=local (docker compose). A new named volume inherits this ownership.
RUN mkdir -p /data/storage && chown node:node /data/storage
USER node
# 8000: API (+ /metrics). 9464: worker Prometheus exporter.
EXPOSE 8000 9464
ENTRYPOINT ["/usr/bin/tini", "--"]
# node runs directly (not via npm) so SIGTERM reaches the app and graceful shutdown works.
CMD ["node", "--import", "tsx", "src/main.ts"]
# worker:     ["node", "--import", "tsx", "src/workflows/worker.ts"]
# migrations: ["node", "--import", "tsx", "src/db/migrate.ts"]
# seed:       ["node", "--import", "tsx", "src/scripts/seedErp.ts"]
