-- Specialist agent fleet: advisory, read-only outputs per ticket run (triage, reply QA, churn risk,
-- handoff summary, knowledge gaps) and operator on/off switches. No fleet output can trigger a write.

CREATE TABLE agent_insights (
  id          bigserial PRIMARY KEY,
  ticket_id   uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  run_id      uuid REFERENCES agent_runs(id) ON DELETE CASCADE,
  agent       text NOT NULL,
  model       text NOT NULL,
  output      jsonb NOT NULL,
  latency_ms  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_insights_ticket ON agent_insights (ticket_id, created_at DESC);
CREATE INDEX agent_insights_agent ON agent_insights (agent, created_at DESC);

CREATE TABLE agent_settings (
  agent       text PRIMARY KEY,
  enabled     boolean NOT NULL,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
