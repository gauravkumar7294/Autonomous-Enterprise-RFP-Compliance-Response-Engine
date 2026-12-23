# syntax=docker/dockerfile:1.7
# Build from the project root:  docker build -f backend/Dockerfile -t revops-engine .
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# Tests (dev dependencies included):  docker build --target test .
FROM deps AS test
COPY backend/ ./
RUN npx tsc --noEmit && npx vitest run

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production NODE_OPTIONS="--enable-source-maps"
RUN apt-get update && apt-get install -y --no-install-recommends tini ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev
COPY --chown=node:node backend/src ./src
COPY --chown=node:node backend/tsconfig.json ./
USER node
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD node -e "fetch('http://127.0.0.1:8000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
# Migrations run on boot (advisory-locked, safe with several replicas).
CMD ["node", "--import", "tsx", "src/main.ts"]
