FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json* ./
COPY backend/package.json backend/
COPY evals/package.json evals/
COPY frontend/package.json frontend/
RUN npm ci --workspace backend --include-workspace-root
COPY tsconfig.base.json ./
COPY backend backend
EXPOSE 8000 3001
