-- Migrasi 015: Integrasi Layanan & API
-- Mencakup Fitur 129, 130, 131, 132, 133, 134, 135, 136, 137, dan 138.

-- 1. Fitur 130: Kunci API per pengguna (hanya menyimpan hash SHA-256, bukan kunci asli)
CREATE TABLE IF NOT EXISTS api_keys (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  key_prefix VARCHAR(24) NOT NULL,
  key_hash VARCHAR(64) NOT NULL UNIQUE,
  scopes VARCHAR(120) NOT NULL DEFAULT 'read,write',
  rate_limit_per_min INT NOT NULL DEFAULT 30 CHECK (rate_limit_per_min >= 1),
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  revoked_at TIMESTAMPTZ NULL,
  last_used_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys (user_id, revoked);

-- 2. Fitur 132: Webhook keluar bertanda tangan HMAC-SHA256 dengan percobaan ulang backoff
CREATE TABLE IF NOT EXISTS outbound_webhooks (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE CASCADE,
  target_url TEXT NOT NULL,
  secret VARCHAR(128) NOT NULL,
  event_types VARCHAR(200) NOT NULL DEFAULT 'property.created,invoice.created',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id BIGSERIAL PRIMARY KEY,
  webhook_id INT NOT NULL REFERENCES outbound_webhooks(id) ON UPDATE CASCADE ON DELETE CASCADE,
  event_name VARCHAR(80) NOT NULL,
  payload_json JSONB NOT NULL,
  signature_hmac VARCHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'retrying', 'delivered', 'failed')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  backoff_seconds INT NOT NULL DEFAULT 0,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  http_status INT NULL,
  last_error TEXT NULL,
  delivered_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_webhook_deliv_queue ON webhook_deliveries (status, next_retry_at);

-- 3. Fitur 133: Antrean surel keluar (pola outbox tahan pekerja ganda)
CREATE TABLE IF NOT EXISTS email_outbox (
  id BIGSERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  idempotency_key VARCHAR(120) UNIQUE NULL,
  to_email VARCHAR(160) NOT NULL,
  subject VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'retrying', 'sent', 'failed')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  last_error TEXT NULL,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_outbox_queue ON email_outbox (status, next_retry_at);

-- 4. Fitur 134: Cache layanan publik (kurs mata uang / peta / cuaca)
CREATE TABLE IF NOT EXISTS public_api_cache (
  cache_key VARCHAR(120) PRIMARY KEY,
  provider_name VARCHAR(80) NOT NULL,
  payload_json JSONB NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

-- 5. Fitur 135: Impor terjadwal idempoten dari API luar + log laporan per baris
CREATE TABLE IF NOT EXISTS external_partner_listings (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE CASCADE,
  external_id VARCHAR(80) NOT NULL,
  name VARCHAR(160) NOT NULL,
  city VARCHAR(80) NOT NULL,
  property_type VARCHAR(20) NOT NULL CHECK (property_type IN ('kos', 'kontrakan')),
  price NUMERIC(14,2) NOT NULL CHECK (price >= 0),
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, external_id)
);

CREATE TABLE IF NOT EXISTS external_import_runs (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  source_url TEXT NOT NULL,
  total_rows INT NOT NULL DEFAULT 0,
  inserted_count INT NOT NULL DEFAULT 0,
  updated_count INT NOT NULL DEFAULT 0,
  invalid_count INT NOT NULL DEFAULT 0,
  errors_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'completed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Fitur 136: Antrean pekerjaan latar (background jobs) dengan status & batas retry
CREATE TABLE IF NOT EXISTS background_jobs (
  id BIGSERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  user_id INT NOT NULL,
  job_type VARCHAR(60) NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_json JSONB NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'retrying', 'completed', 'failed')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  last_error TEXT NULL,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ NULL,
  finished_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_background_jobs_queue ON background_jobs (status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_background_jobs_user ON background_jobs (user_id, created_at DESC);
