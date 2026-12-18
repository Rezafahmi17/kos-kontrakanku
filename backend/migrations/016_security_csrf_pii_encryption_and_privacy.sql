-- Migrasi 016: Keamanan Aplikasi & Data (CSRF per sesi, enkripsi kolom PII, persetujuan & hak hapus data)
-- Mencakup Fitur 140, 141, 142, 143, 144, 145, 146, 147, 148, dan 149.

-- 1. Fitur 140: Token CSRF acak unik per sesi pada tabel user_sessions
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS csrf_token VARCHAR(64) NULL;

-- 2. Fitur 143 & 149: Kolom data pribadi terenkripsi (AES-256-GCM, kunci disimpan di luar database)
ALTER TABLE users ADD COLUMN IF NOT EXISTS nik_encrypted TEXT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS bank_account_encrypted TEXT NULL;

-- 3. Fitur 148: Persetujuan kebijakan privasi (versi kebijakan & waktu) + permintaan hak hapus data (status & tenggat)
CREATE TABLE IF NOT EXISTS user_privacy_consents (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  policy_version VARCHAR(30) NOT NULL,
  consented_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_address VARCHAR(64) NULL,
  user_agent VARCHAR(255) NULL
);
CREATE INDEX IF NOT EXISTS idx_privacy_consents_user ON user_privacy_consents (user_id, consented_at DESC);

CREATE TABLE IF NOT EXISTS data_deletion_requests (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'completed', 'rejected')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deadline_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  processed_by INT NULL,
  processed_at TIMESTAMPTZ NULL,
  processor_note TEXT NULL
);
CREATE INDEX IF NOT EXISTS idx_data_deletion_user ON data_deletion_requests (user_id, status);
