-- ===================== Answer library =====================
-- Curated, reusable Q&A pairs. Human-approved answers are captured here automatically.
CREATE TABLE IF NOT EXISTS answer_library (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question            TEXT NOT NULL,
  answer              TEXT NOT NULL,
  category            TEXT NOT NULL DEFAULT 'General',
  tags                TEXT[] NOT NULL DEFAULT '{}',
  owner               TEXT,
  status              TEXT NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('APPROVED','NEEDS_REVIEW','ARCHIVED')),
  review_due          DATE,
  usage_count         INT  NOT NULL DEFAULT 0,
  last_used_at        TIMESTAMPTZ,
  source_question_id  UUID REFERENCES rfp_questions(id) ON DELETE SET NULL,
  source_project      TEXT,
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  question_key        TEXT GENERATED ALWAYS AS (md5(lower(btrim(question)))) STORED,
  search_vector       tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', question), 'A') || setweight(to_tsvector('english', answer), 'B')
  ) STORED
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_library_question_key ON answer_library (question_key);
CREATE INDEX IF NOT EXISTS idx_library_search ON answer_library USING gin (search_vector);
CREATE INDEX IF NOT EXISTS idx_library_status ON answer_library (status, review_due);

-- ===================== Collaboration =====================
ALTER TABLE rfp_questions ADD COLUMN IF NOT EXISTS assignee    TEXT;
ALTER TABLE rfp_questions ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_questions_assignee ON rfp_questions (assignee) WHERE assignee IS NOT NULL;

CREATE TABLE IF NOT EXISTS question_comments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id  UUID NOT NULL REFERENCES rfp_questions(id) ON DELETE CASCADE,
  author       TEXT NOT NULL,
  body         TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_comments_question ON question_comments (question_id, created_at);

-- ===================== Deal tracking & Go/No-Go =====================
ALTER TABLE rfp_projects ADD COLUMN IF NOT EXISTS due_at      DATE;
ALTER TABLE rfp_projects ADD COLUMN IF NOT EXISTS deal_value  NUMERIC(14,2);
ALTER TABLE rfp_projects ADD COLUMN IF NOT EXISTS outcome     TEXT CHECK (outcome IN ('WON','LOST','NO_DECISION'));
ALTER TABLE rfp_projects ADD COLUMN IF NOT EXISTS outcome_at  TIMESTAMPTZ;
ALTER TABLE rfp_projects ADD COLUMN IF NOT EXISTS go_no_go    JSONB;
ALTER TABLE rfp_projects ADD COLUMN IF NOT EXISTS go_no_go_at TIMESTAMPTZ;

-- ===================== Trust Center =====================
-- Knowledge documents published on the public Trust Center page.
CREATE TABLE IF NOT EXISTS trust_documents (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id       UUID NOT NULL UNIQUE REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  category     TEXT NOT NULL DEFAULT 'Compliance',
  access       TEXT NOT NULL DEFAULT 'NDA' CHECK (access IN ('PUBLIC','NDA')),
  sort         INT  NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Buyers asking for NDA-gated documents. Approval issues a time-limited download token.
CREATE TABLE IF NOT EXISTS trust_access_requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  email         TEXT NOT NULL,
  company       TEXT NOT NULL,
  reason        TEXT NOT NULL DEFAULT '',
  nda_accepted  BOOLEAN NOT NULL DEFAULT false,
  status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','DENIED')),
  token_hash    TEXT UNIQUE,
  expires_at    TIMESTAMPTZ,
  decided_by    TEXT,
  decided_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trust_requests_status ON trust_access_requests (status, created_at DESC);
