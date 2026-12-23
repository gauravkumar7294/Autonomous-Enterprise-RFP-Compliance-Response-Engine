# syntax=docker/dockerfile:1.7
# Operator console (Next.js standalone). Build from the repo root:
#   docker build -f frontend/Dockerfile -t copilot-web .
# Runtime env: BACKEND_URL (API base, server-side only) and OPERATOR_TOKEN (never sent to browsers).

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY evals/package.json evals/
COPY frontend/package.json frontend/
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace frontend --include-workspace-root
COPY tsconfig.base.json ./
COPY frontend frontend
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w frontend

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /app/frontend/.next/standalone ./
COPY --from=build --chown=node:node /app/frontend/.next/static ./frontend/.next/static
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "frontend/server.js"]
