-- Phone number for SMS one-time codes (optional; E.164, e.g. +14155550123).
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;

-- One row per password-reset request. Only a hash of the code is stored.
CREATE TABLE IF NOT EXISTS password_reset_codes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   TEXT,                       -- NULL when the provider verifies codes itself (e.g. Twilio Verify)
  channel     TEXT NOT NULL,              -- console | sms | email | whatsapp
  attempts    INT  NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_reset_user ON password_reset_codes (user_id, created_at DESC);
