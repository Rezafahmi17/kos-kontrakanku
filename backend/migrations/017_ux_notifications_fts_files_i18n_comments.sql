-- Migrasi 017: Pengalaman Pengguna & Fitur Pendukung
-- Mencakup Fitur 151, 152, 153, 154, 155, 156, 157, 158, dan 159.

-- 1. Fitur 151 & 152: Kategori notifikasi & preferensi notifikasi per pengguna
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS notif_type VARCHAR(40) NOT NULL DEFAULT 'general';

CREATE TABLE IF NOT EXISTS user_notification_preferences (
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  notif_type VARCHAR(40) NOT NULL CHECK (notif_type IN ('booking', 'payment', 'complaint', 'mention', 'promo', 'general')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, notif_type)
);

-- 2. Fitur 153: Indeks Pencarian Teks Penuh (GIN tsvector) pada tabel properti & buku besar 50rb+ baris
ALTER TABLE properties ADD COLUMN IF NOT EXISTS search_tsv tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('indonesian', COALESCE(name, '')), 'A') ||
    setweight(to_tsvector('indonesian', COALESCE(city, '')), 'B') ||
    setweight(to_tsvector('indonesian', COALESCE(address, '') || ' ' || COALESCE(description, '')), 'C')
  ) STORED;
CREATE INDEX IF NOT EXISTS idx_properties_search_tsv ON properties USING GIN (search_tsv);

ALTER TABLE rental_ledger_entries ADD COLUMN IF NOT EXISTS search_tsv tsvector
  GENERATED ALWAYS AS (
    to_tsvector('indonesian', COALESCE(property_code, '') || ' ' || COALESCE(city, '') || ' ' || COALESCE(category, '') || ' ' || COALESCE(status, ''))
  ) STORED;
CREATE INDEX IF NOT EXISTS idx_ledger_search_tsv ON rental_ledger_entries USING GIN (search_tsv);

-- 3. Fitur 155: Pengelolaan berkas dengan versi & kuota per pengguna
CREATE TABLE IF NOT EXISTS user_storage_quotas (
  user_id INT PRIMARY KEY REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  max_bytes BIGINT NOT NULL DEFAULT 10485760 CHECK (max_bytes > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS managed_files (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  owner_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  file_key VARCHAR(120) NOT NULL,
  title VARCHAR(180) NOT NULL,
  current_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_id, file_key)
);

CREATE TABLE IF NOT EXISTS managed_file_versions (
  id SERIAL PRIMARY KEY,
  file_id INT NOT NULL REFERENCES managed_files(id) ON UPDATE CASCADE ON DELETE CASCADE,
  version_no INT NOT NULL,
  stored_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  uploaded_by INT NOT NULL,
  note VARCHAR(255) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (file_id, version_no)
);

-- 4. Fitur 156: Catatan permintaan ekspor data pribadi (portabilitas)
CREATE TABLE IF NOT EXISTS data_export_logs (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  format VARCHAR(20) NOT NULL DEFAULT 'json',
  record_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Fitur 158: Antarmuka dua bahasa (ID & EN) tersimpan di database + pilihan bahasa per pengguna
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_lang VARCHAR(10) NOT NULL DEFAULT 'id';

CREATE TABLE IF NOT EXISTS ui_translations (
  t_key VARCHAR(100) NOT NULL,
  lang VARCHAR(10) NOT NULL,
  text_value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (t_key, lang)
);

INSERT INTO ui_translations (t_key, lang, text_value) VALUES
  ('nav.dashboard', 'id', 'Dashboard'),
  ('nav.dashboard', 'en', 'Dashboard'),
  ('nav.reports', 'id', 'Laporan & Analitik'),
  ('nav.reports', 'en', 'Reports & Analytics'),
  ('nav.invoices', 'id', 'Tagihan Sewa'),
  ('nav.invoices', 'en', 'Rental Invoices'),
  ('nav.audit', 'id', 'Audit & Kepatuhan'),
  ('nav.audit', 'en', 'Audit & Compliance'),
  ('nav.ai', 'id', 'Asisten AI'),
  ('nav.ai', 'en', 'AI Assistant'),
  ('nav.profile', 'id', 'Profil Saya'),
  ('nav.profile', 'en', 'My Profile'),
  ('nav.logout', 'id', 'Keluar Akun'),
  ('nav.logout', 'en', 'Sign Out'),
  ('action.save', 'id', 'Simpan'),
  ('action.save', 'en', 'Save'),
  ('action.cancel', 'id', 'Batal'),
  ('action.cancel', 'en', 'Cancel'),
  ('fallback.only_id', 'id', 'Teks khusus bahasa utama Indonesia')
ON CONFLICT (t_key, lang) DO NOTHING;

-- 6. Fitur 159: Komentar dokumen dengan penyebutan pengguna (@mention) & jejak penghapusan
CREATE TABLE IF NOT EXISTS document_comments (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  doc_type VARCHAR(60) NOT NULL,
  doc_id VARCHAR(80) NOT NULL,
  author_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  body TEXT NOT NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_by INT NULL,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_doc_comments_target ON document_comments (doc_type, doc_id, created_at ASC);

CREATE TABLE IF NOT EXISTS comment_mentions (
  id SERIAL PRIMARY KEY,
  comment_id INT NOT NULL REFERENCES document_comments(id) ON UPDATE CASCADE ON DELETE CASCADE,
  mentioned_user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
