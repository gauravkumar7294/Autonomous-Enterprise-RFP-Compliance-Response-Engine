-- Schema for the RFP & Compliance Response Engine.
-- Relational + auditable: every answer traces back to chunks, documents, and reviewers.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- Knowledge base ----------
CREATE TABLE IF NOT EXISTS knowledge_documents (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename       TEXT NOT NULL,
  title          TEXT NOT NULL,
  doc_type       TEXT NOT NULL CHECK (doc_type IN ('SOC2','ISO27001','POLICY','ARCHITECTURE','PAST_RFP','DPA','OTHER')),
  domain         TEXT NOT NULL DEFAULT 'General',
  version        TEXT NOT NULL DEFAULT '1.0',
  effective_at   DATE,
  expires_at     DATE,                       -- NULL = does not expire
  storage_key    TEXT,
  status         TEXT NOT NULL DEFAULT 'PROCESSING' CHECK (status IN ('PROCESSING','INDEXED','FAILED')),
  error          TEXT,
  uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS document_chunks (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id         UUID NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  chunk_index    INT  NOT NULL,
  content        TEXT NOT NULL,
  section_title  TEXT,
  page_number    INT,
  domain         TEXT,
  embedding      vector(1536) NOT NULL,
  -- BM25-style keyword index. Section title is weighted higher than body text.
  search_vector  tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(section_title, '')), 'A') ||
    setweight(to_tsvector('english', content), 'B')
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_chunks_embedding ON document_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_chunks_search    ON document_chunks USING gin (search_vector);
CREATE INDEX IF NOT EXISTS idx_chunks_doc       ON document_chunks (doc_id);
CREATE INDEX IF NOT EXISTS idx_docs_expiry      ON knowledge_documents (expires_at);

-- ---------- RFP projects ----------
CREATE TABLE IF NOT EXISTS rfp_projects (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_name        TEXT NOT NULL,
  original_filename  TEXT NOT NULL,
  original_file_key  TEXT NOT NULL,
  output_file_key    TEXT,
  status             TEXT NOT NULL DEFAULT 'PARSING'
                     CHECK (status IN ('PARSING','DRAFTING','IN_REVIEW','EXPORTING','COMPLETED','FAILED')),
  error              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rfp_questions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        UUID NOT NULL REFERENCES rfp_projects(id) ON DELETE CASCADE,
  sheet_name        TEXT NOT NULL,
  row_number        INT  NOT NULL,
  question_cell     TEXT NOT NULL,             -- e.g. D14
  answer_cell       TEXT NOT NULL,             -- e.g. E14
  comment_cell      TEXT,                      -- optional citations/comments column
  question_text     TEXT NOT NULL,
  row_context       TEXT NOT NULL DEFAULT '',     -- text left of the question (control id, section)
  category          TEXT,                      -- Security | Legal | Architecture | Privacy | General
  answer_format     TEXT NOT NULL DEFAULT 'FREE_TEXT', -- YES_NO | YES_NO_EXPLAIN | FREE_TEXT
  draft_answer      TEXT,
  final_answer      TEXT,
  citations         JSONB NOT NULL DEFAULT '[]',
  confidence_score  REAL,
  guardrail_notes   TEXT,
  attempts          INT  NOT NULL DEFAULT 0,
  review_status     TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (review_status IN ('PENDING','DRAFTING','AUTO_APPROVED','PENDING_SME','APPROVED','EDITED','FAILED')),
  reviewed_by       TEXT,
  reviewed_at       TIMESTAMPTZ,
  slack_channel     TEXT,
  slack_ts          TEXT,
  UNIQUE (project_id, sheet_name, answer_cell)
);

CREATE INDEX IF NOT EXISTS idx_questions_project ON rfp_questions (project_id, review_status);

-- ---------- Audit trail ----------
CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGSERIAL PRIMARY KEY,
  entity      TEXT NOT NULL,
  entity_id   UUID NOT NULL,
  action      TEXT NOT NULL,
  actor       TEXT NOT NULL DEFAULT 'system',
  payload     JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
