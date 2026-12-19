# syntax=docker/dockerfile:1.7
# Backend image: one image, three processes (api, worker, slack), chosen by the container command.
# Build from the repo root:  docker build -f backend/Dockerfile -t rfp-backend .

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY evals/package.json evals/
COPY frontend/package.json frontend/
# Production dependencies only (tsx is a runtime dependency: it runs the TypeScript sources).
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace backend --include-workspace-root --omit=dev

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NODE_OPTIONS="--enable-source-maps" \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Amazon RDS CA bundle, so Postgres connections can use sslmode=verify-full.
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem

WORKDIR /app
COPY --from=deps --chown=node:node /app /app
COPY --chown=node:node tsconfig.base.json ./
COPY --chown=node:node backend backend

WORKDIR /app/backend
# Writable dir for STORAGE_DRIVER=local (docker compose). A new named volume inherits this ownership.
RUN mkdir -p /data/storage && chown node:node /data/storage
# Non-root (uid 1000). The root filesystem can be read-only; tsx's compile cache goes to /tmp (an emptyDir in Kubernetes).
USER node
EXPOSE 8000 3001 9100
ENTRYPOINT ["/usr/bin/tini", "--"]
# node runs directly (not via npm) so SIGTERM reaches the app and graceful shutdown works.
CMD ["node", "--import", "tsx", "src/main.ts"]
# worker:     ["node", "--import", "tsx", "src/workers/worker.ts"]
# slack:      ["node", "--import", "tsx", "src/services/slackApp.ts"]
# migrations: ["node", "--import", "tsx", "src/db/migrate.ts"]
