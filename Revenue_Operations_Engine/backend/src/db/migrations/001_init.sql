-- Revenue Operations Engine: core schema.
CREATE TYPE lead_tier AS ENUM ('TIER_1_HOT', 'TIER_2_WARM', 'TIER_3_NURTURE');
CREATE TYPE lead_status AS ENUM ('ENRICHING', 'SCORED', 'CONTACTED', 'IN_SEQUENCE', 'NURTURE', 'ENGAGED',
  'MEETING_BOOKED', 'NEEDS_HUMAN_REVIEW', 'UNSUBSCRIBED', 'FAILED');
CREATE TYPE channel AS ENUM ('WHATSAPP', 'EMAIL');
CREATE TYPE message_sender AS ENUM ('AGENT', 'PROSPECT', 'HUMAN');
CREATE TYPE booking_status AS ENUM ('CONFIRMED', 'RESCHEDULED', 'CANCELLED');

CREATE TABLE leads (
  id                  uuid PRIMARY KEY,
  email               text NOT NULL UNIQUE,
  phone               text UNIQUE,
  full_name           text NOT NULL,
  title               text,
  company_name        text NOT NULL,
  company_domain      text,
  timezone            text NOT NULL DEFAULT 'UTC',
  icp_score           int CHECK (icp_score BETWEEN 0 AND 100),
  tier                lead_tier,
  hubspot_contact_id  text,
  hubspot_deal_id     text,
  source              text NOT NULL,
  status              lead_status NOT NULL,
  sequence_step       int NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX leads_status_idx ON leads (status);

CREATE TABLE enrichment_profiles (
  lead_id              uuid PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  industry             text,
  employee_count       int,
  funding_stage        text,
  seniority            text,
  tech_stack           jsonb NOT NULL DEFAULT '[]',
  recent_news_summary  text NOT NULL DEFAULT '',
  pain_points          jsonb NOT NULL DEFAULT '[]',
  sources              jsonb NOT NULL DEFAULT '[]'
);

CREATE TABLE conversations (
  id             uuid PRIMARY KEY,
  lead_id        uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  channel        channel NOT NULL,
  thread_id      text NOT NULL,
  ai_paused      boolean NOT NULL DEFAULT false,
  paused_reason  text,
  last_intent    text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lead_id, channel)
);

CREATE TABLE messages (
  id               uuid PRIMARY KEY,
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender           message_sender NOT NULL,
  content          text NOT NULL,
  metadata         jsonb NOT NULL DEFAULT '{}',
  sent_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages (conversation_id, sent_at);

CREATE TABLE bookings (
  id               uuid PRIMARY KEY,
  lead_id          uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  cal_booking_uid  text NOT NULL UNIQUE,
  start_time       timestamptz NOT NULL,
  end_time         timestamptz NOT NULL,
  meeting_url      text,
  status           booking_status NOT NULL
);

CREATE TABLE hitl_tasks (
  id               uuid PRIMARY KEY,
  lead_id          uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  reason           text NOT NULL,
  intent           text NOT NULL,
  confidence       real NOT NULL,
  draft_reply      text NOT NULL,
  status           text NOT NULL DEFAULT 'PENDING',
  resolved_by      text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- Webhook idempotency: the first delivery claims the key; retries get the stored result back.
CREATE TABLE idempotency_keys (
  key         text PRIMARY KEY,
  result      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
