-- Supply-chain invoice reconciliation: ERP mirror, documents, reconciliation runs, audit trail.
-- Money is NUMERIC (never float). Every state change writes an audit_logs row.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------- ERP (mock NetSuite/SAP)
CREATE TABLE vendors (
  vendor_id      TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  aliases        TEXT[] NOT NULL DEFAULT '{}',   -- names that appear on vendor paperwork
  remit_to       TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE purchase_orders (
  po_number          TEXT PRIMARY KEY,
  vendor_id          TEXT NOT NULL REFERENCES vendors(vendor_id),
  currency           CHAR(3) NOT NULL DEFAULT 'USD',
  freight_allowance  NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_rate           NUMERIC(6,4) NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED','CANCELLED')),
  ship_to            TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE po_line_items (
  po_number          TEXT NOT NULL REFERENCES purchase_orders(po_number) ON DELETE CASCADE,
  line_no            INT  NOT NULL,
  sku                TEXT NOT NULL,
  description        TEXT NOT NULL,
  uom                TEXT NOT NULL DEFAULT 'EA',
  ordered_qty        NUMERIC(14,3) NOT NULL CHECK (ordered_qty > 0),
  agreed_unit_price  NUMERIC(14,4) NOT NULL CHECK (agreed_unit_price >= 0),
  PRIMARY KEY (po_number, line_no)
);
CREATE INDEX po_line_items_sku_idx ON po_line_items (sku);

-- Payments posted to the ERP. idempotency_key makes Temporal activity retries safe.
CREATE TABLE erp_payments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key  TEXT NOT NULL UNIQUE,
  po_number        TEXT NOT NULL,
  vendor_id        TEXT NOT NULL,
  invoice_number   TEXT NOT NULL,
  amount           NUMERIC(14,2) NOT NULL,
  currency         CHAR(3) NOT NULL,
  payment_type     TEXT NOT NULL CHECK (payment_type IN ('FULL','SHORT_PAY')),
  payload          JSONB NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- Documents
CREATE TABLE documents (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number              TEXT,                         -- known after extraction (no FK: may be unknown/typo)
  doc_type               TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (doc_type IN ('PO','BOL','INVOICE','UNKNOWN')),
  status                 TEXT NOT NULL DEFAULT 'RECEIVED'
                         CHECK (status IN ('RECEIVED','PROCESSING','EXTRACTED','NEEDS_TRIAGE','FAILED')),
  source                 TEXT NOT NULL,                -- upload | email:sendgrid | email:postmark | s3
  source_ref             TEXT,                         -- sender address, S3 key, ...
  original_filename      TEXT NOT NULL,
  content_type           TEXT NOT NULL,
  sha256                 CHAR(64) NOT NULL,
  s3_url                 TEXT NOT NULL,
  storage_key            TEXT NOT NULL,
  page_count             INT,
  pages                  JSONB NOT NULL DEFAULT '[]',  -- [{page, imageKey, width, height, hasTextLayer, hasRaster}]
  classification         JSONB,                        -- {docType, confidence, method}
  raw_extraction         JSONB,                        -- the structured VLM output, verbatim
  bounding_boxes         JSONB NOT NULL DEFAULT '{}',  -- field path -> {page, box:[x,y,w,h] normalised 0..1, source}
  handwriting_detected   BOOLEAN NOT NULL DEFAULT false,
  extraction_confidence  NUMERIC(4,3),
  extractor              TEXT,                         -- vlm:<model> | heuristic
  workflow_id            TEXT,
  error                  TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX documents_po_idx ON documents (po_number, doc_type, created_at);
CREATE INDEX documents_sha_idx ON documents (sha256);
CREATE INDEX documents_status_idx ON documents (status);

-- ---------------------------------------------------------------- Reconciliation
CREATE TABLE reconciliation_runs (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number            TEXT NOT NULL,
  invoice_doc_id       UUID NOT NULL REFERENCES documents(id),
  bol_doc_id           UUID REFERENCES documents(id),
  workflow_id          TEXT NOT NULL,
  status               TEXT NOT NULL CHECK (status IN ('MATCHED','EXCEPTION','RESOLVED')),
  resolution           TEXT CHECK (resolution IN ('AUTO_APPROVED','APPROVED_FULL','APPROVED_SHORT_PAY','REJECTED')),
  vendor_id            TEXT,
  invoice_number       TEXT,
  currency             CHAR(3),
  invoice_total        NUMERIC(14,2),
  recommended_payable  NUMERIC(14,2),
  variance_amount      NUMERIC(14,2),
  discrepancies        JSONB NOT NULL DEFAULT '[]',
  match_result         JSONB NOT NULL,
  ticket_url           TEXT,
  erp_payment_id       UUID REFERENCES erp_payments(id),
  resolved_by          TEXT,
  resolved_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (invoice_doc_id)
);
CREATE INDEX reconciliation_runs_status_idx ON reconciliation_runs (status, created_at DESC);
CREATE INDEX reconciliation_runs_po_idx ON reconciliation_runs (po_number);

-- Invoices that were approved for payment: the history duplicate detection checks against.
CREATE TABLE invoice_ledger (
  id                  BIGSERIAL PRIMARY KEY,
  vendor_id           TEXT NOT NULL,
  invoice_number      TEXT NOT NULL,
  invoice_number_norm TEXT NOT NULL,
  invoice_total       NUMERIC(14,2) NOT NULL,
  sha256              CHAR(64),
  po_number           TEXT,
  run_id              UUID REFERENCES reconciliation_runs(id),
  status              TEXT NOT NULL DEFAULT 'PAID' CHECK (status IN ('APPROVED','PAID')),
  recorded_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX invoice_ledger_vendor_idx ON invoice_ledger (vendor_id, invoice_number_norm);
CREATE INDEX invoice_ledger_sha_idx ON invoice_ledger (sha256);

-- ---------------------------------------------------------------- Audit
CREATE TABLE audit_logs (
  id           BIGSERIAL PRIMARY KEY,
  run_id       UUID REFERENCES reconciliation_runs(id),
  document_id  UUID REFERENCES documents(id),
  po_number    TEXT,
  actor        TEXT NOT NULL,          -- SYSTEM_AGENT | analyst e-mail
  action       TEXT NOT NULL,
  notes        TEXT,
  payload      JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_run_idx ON audit_logs (run_id, created_at);
CREATE INDEX audit_logs_doc_idx ON audit_logs (document_id, created_at);

-- Audit rows are append-only.
CREATE FUNCTION audit_logs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END $$;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
