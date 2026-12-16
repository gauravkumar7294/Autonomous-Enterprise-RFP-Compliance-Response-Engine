-- Users + roles, AI usage metering, automation settings, and AI-generated fields.

CREATE TABLE IF NOT EXISTS users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email          TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  password_hash  TEXT NOT NULL,
  role           TEXT NOT NULL DEFAULT 'REVIEWER' CHECK (role IN ('ADMIN','REVIEWER','VIEWER')),
  active         BOOLEAN NOT NULL DEFAULT true,
  -- Bumped on password change / deactivation to invalidate outstanding tokens.
  token_version  INT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (lower(email));

CREATE TABLE IF NOT EXISTS ai_usage (
  id             BIGSERIAL PRIMARY KEY,
  provider       TEXT NOT NULL,
  model          TEXT NOT NULL,
  feature        TEXT NOT NULL,
  input_tokens   INT NOT NULL DEFAULT 0,
  output_tokens  INT NOT NULL DEFAULT 0,
  ok             BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage (created_at);

CREATE TABLE IF NOT EXISTS app_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_by  TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE rfp_projects        ADD COLUMN IF NOT EXISTS insights JSONB;
ALTER TABLE rfp_projects        ADD COLUMN IF NOT EXISTS insights_at TIMESTAMPTZ;
ALTER TABLE rfp_projects        ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS summary TEXT;
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS ai_suggestions JSONB;

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at DESC);
