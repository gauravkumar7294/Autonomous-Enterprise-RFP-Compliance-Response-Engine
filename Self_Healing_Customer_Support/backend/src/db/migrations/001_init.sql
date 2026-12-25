-- Support Action Copilot: tickets, agent runs (reasoning traces), approvals, audit trail, knowledge.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE tickets (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source              text NOT NULL CHECK (source IN ('zendesk', 'intercom', 'mock')),
  external_ticket_id  text NOT NULL,
  customer_id         text,                        -- resolved from the requester email via the CRM
  requester_email     text NOT NULL,
  subject             text NOT NULL,               -- redacted
  latest_message      text NOT NULL,               -- redacted
  messages            jsonb NOT NULL DEFAULT '[]', -- [{at, body (redacted)}]
  status              text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'DIAGNOSING', 'DIAGNOSED', 'AWAITING_APPROVAL', 'RESOLVED', 'ESCALATED', 'FAILED')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, external_ticket_id)
);
CREATE INDEX tickets_status_updated ON tickets (status, updated_at DESC);

CREATE TABLE agent_runs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id           uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  model               text NOT NULL,
  root_cause_summary  text NOT NULL,
  category            text NOT NULL,
  confidence          real NOT NULL,
  diagnostic_trace    jsonb NOT NULL,              -- every tool call, input and (redacted) output
  proposed_action     jsonb NOT NULL,
  guard_verdict       jsonb NOT NULL,
  draft_reply         text NOT NULL,
  internal_note       text NOT NULL DEFAULT '',
  flags               jsonb NOT NULL DEFAULT '{}',
  steps               int NOT NULL,
  stop_reason         text NOT NULL,
  usage               jsonb NOT NULL DEFAULT '{}',
  latency_ms          int NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_runs_ticket ON agent_runs (ticket_id, created_at DESC);

CREATE TABLE approval_queue (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id              uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  ticket_id           uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  action_type         text NOT NULL,
  action_payload      jsonb NOT NULL,
  risk_level          text NOT NULL CHECK (risk_level IN ('LOW', 'HIGH')),
  status              text NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED', 'SUPERSEDED')),
  guard_verdict       jsonb NOT NULL,
  reply_draft         text NOT NULL,
  final_reply         text,
  idempotency_key     text NOT NULL UNIQUE,
  execution_result    jsonb,
  reviewed_by         text,
  review_note         text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  reviewed_at         timestamptz,
  executed_at         timestamptz
);
CREATE INDEX approval_queue_pending ON approval_queue (status, created_at) WHERE status = 'PENDING';
-- At most one open proposal per ticket: a newer run supersedes the older card.
CREATE UNIQUE INDEX approval_queue_one_pending_per_ticket ON approval_queue (ticket_id) WHERE status = 'PENDING';

-- Immutable audit trail of every AI proposal, guard decision and human decision.
CREATE TABLE action_audit_logs (
  id                  bigserial PRIMARY KEY,
  ticket_id           uuid REFERENCES tickets(id) ON DELETE SET NULL,
  run_id              uuid,
  approval_id         uuid,
  actor               text NOT NULL,               -- 'agent:<model>' | 'operator:<name>' | 'system'
  event               text NOT NULL,
  payload             jsonb NOT NULL DEFAULT '{}',
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX action_audit_logs_ticket ON action_audit_logs (ticket_id, id);

CREATE FUNCTION forbid_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'action_audit_logs is append-only';
END $$;
CREATE TRIGGER action_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON action_audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_audit_mutation();

CREATE TABLE sop_knowledge_base (
  id          text PRIMARY KEY,
  title       text NOT NULL,
  category    text NOT NULL,
  content     text NOT NULL,
  embedding   vector(1536) NOT NULL,
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', title || ' ' || content)) STORED
);
CREATE INDEX sop_kb_embedding ON sop_knowledge_base USING hnsw (embedding vector_cosine_ops);
CREATE INDEX sop_kb_tsv ON sop_knowledge_base USING gin (tsv);

CREATE TABLE known_issues (
  id          text PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('github_issue', 'postmortem', 'resolved_ticket')),
  title       text NOT NULL,
  status      text NOT NULL,
  url         text NOT NULL,
  content     text NOT NULL,
  workaround  text,
  embedding   vector(1536) NOT NULL,
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', id || ' ' || title || ' ' || content)) STORED
);
CREATE INDEX known_issues_embedding ON known_issues USING hnsw (embedding vector_cosine_ops);
CREATE INDEX known_issues_tsv ON known_issues USING gin (tsv);
