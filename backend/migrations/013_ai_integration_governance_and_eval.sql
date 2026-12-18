-- Migrasi 013: Integrasi Kecerdasan Buatan yang Aman & Terukur
-- Mencakup Fitur 118, 119, 120, 121, 122, 123, 124, 125, 126, dan 127.

-- 1. Fitur 118: Pencatatan setiap pemanggilan layanan AI (termasuk saat gagal / diblokir kuota)
CREATE TABLE IF NOT EXISTS ai_call_logs (
  id BIGSERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  user_id INT NOT NULL,
  feature_code VARCHAR(40) NOT NULL,
  model_version VARCHAR(60) NOT NULL DEFAULT 'simkos-nlp-v1.1',
  prompt_masked TEXT NOT NULL,
  response_text TEXT NULL,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  total_tokens INT NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  latency_ms INT NOT NULL DEFAULT 0,
  status VARCHAR(25) NOT NULL CHECK (status IN ('success', 'failed', 'quota_blocked', 'rejected_unsafe')),
  error_message TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_call_logs_user_day ON ai_call_logs (user_id, created_at DESC);

-- 2. Fitur 121: Ringkasan otomatis dokumen/laporan dengan hash konten & tanda kurang tepat
CREATE TABLE IF NOT EXISTS ai_document_summaries (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  doc_type VARCHAR(60) NOT NULL,
  doc_id VARCHAR(80) NOT NULL,
  content_hash VARCHAR(64) NOT NULL,
  summary_text TEXT NOT NULL,
  model_version VARCHAR(60) NOT NULL DEFAULT 'simkos-nlp-v1.1',
  created_by INT NOT NULL,
  flagged_inaccurate BOOLEAN NOT NULL DEFAULT FALSE,
  flag_note TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (doc_type, doc_id, content_hash)
);

-- 3. Fitur 122: Pelabelan otomatis kategori & sentimen dengan koreksi manusia terpisah
CREATE TABLE IF NOT EXISTS ai_label_reviews (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  source_type VARCHAR(40) NOT NULL DEFAULT 'complaint',
  source_id VARCHAR(80) NULL,
  source_text TEXT NOT NULL,
  suggested_category VARCHAR(40) NOT NULL,
  suggested_sentiment VARCHAR(20) NOT NULL CHECK (suggested_sentiment IN ('positif', 'netral', 'negatif')),
  final_category VARCHAR(40) NULL,
  final_sentiment VARCHAR(20) NULL CHECK (final_sentiment IS NULL OR final_sentiment IN ('positif', 'netral', 'negatif')),
  is_accepted BOOLEAN NULL,
  reviewed_by INT NULL,
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Fitur 123: Dokumen & vektor embedding tersimpan untuk pencarian semantik (cosine similarity)
CREATE TABLE IF NOT EXISTS ai_semantic_documents (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  doc_type VARCHAR(40) NOT NULL DEFAULT 'faq',
  doc_id VARCHAR(80) NULL,
  title VARCHAR(180) NOT NULL,
  content TEXT NOT NULL,
  embedding JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_semantic_org ON ai_semantic_documents (org_id, doc_type);

-- 5. Fitur 124: Kuota harian per pengguna & log perubahan kuota oleh pengelola
CREATE TABLE IF NOT EXISTS ai_user_quotas (
  user_id INT PRIMARY KEY REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  daily_call_limit INT NOT NULL DEFAULT 50 CHECK (daily_call_limit >= 0),
  daily_token_limit INT NOT NULL DEFAULT 50000 CHECK (daily_token_limit >= 0),
  updated_by INT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_quota_change_logs (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  old_call_limit INT NOT NULL,
  new_call_limit INT NOT NULL,
  old_token_limit INT NOT NULL,
  new_token_limit INT NOT NULL,
  changed_by INT NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Fitur 126: Persetujuan manusia (Human-in-the-Loop) untuk keluaran AI berisiko
CREATE TABLE IF NOT EXISTS ai_pending_actions (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  requested_by INT NOT NULL,
  action_type VARCHAR(40) NOT NULL CHECK (action_type IN ('update_room_price', 'send_external_notice', 'update_stock')),
  target_table VARCHAR(60) NOT NULL,
  target_id VARCHAR(80) NOT NULL,
  proposed_payload JSONB NOT NULL,
  ai_rationale TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by INT NULL,
  decision_reason TEXT NULL,
  decided_at TIMESTAMPTZ NULL,
  executed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Fitur 127: Evaluasi mutu jawaban dengan kumpulan uji (>= 20 soal) & perbandingan antarversi
CREATE TABLE IF NOT EXISTS ai_eval_cases (
  id SERIAL PRIMARY KEY,
  case_code VARCHAR(30) UNIQUE NOT NULL,
  category VARCHAR(40) NOT NULL,
  question TEXT NOT NULL,
  expected_keywords JSONB NOT NULL,
  reference_answer TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_eval_runs (
  id SERIAL PRIMARY KEY,
  version_label VARCHAR(40) NOT NULL,
  total_cases INT NOT NULL,
  passed_cases INT NOT NULL,
  avg_score NUMERIC(6,2) NOT NULL,
  details_json JSONB NOT NULL,
  created_by INT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
