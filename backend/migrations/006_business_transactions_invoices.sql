-- Migrasi 006: Transaksi kepala & rincian (34), penomoran otomatis (35), mutasi saldo/stok (36),
-- alur status (37), persetujuan bertingkat (38), pembatalan pembalik (39), atomik (40),
-- idempotensi permintaan (41), dan lampiran dokumen transaksi (42).

-- 1. Penomoran dokumen otomatis berurutan tanpa bentrok (Fitur 35)
CREATE TABLE IF NOT EXISTS doc_sequences (
  prefix VARCHAR(30) PRIMARY KEY,
  last_number BIGINT NOT NULL DEFAULT 0
);

-- 2. Aturan persetujuan bertingkat berdasarkan nilai transaksi (Fitur 38)
CREATE TABLE IF NOT EXISTS approval_rules (
  id SERIAL PRIMARY KEY,
  doc_type VARCHAR(40) NOT NULL DEFAULT 'rental_invoice',
  min_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (min_amount >= 0),
  max_amount NUMERIC(14,2) NULL,
  required_levels SMALLINT NOT NULL CHECK (required_levels >= 1),
  description VARCHAR(150) NULL,
  CONSTRAINT chk_approval_range CHECK (max_amount IS NULL OR max_amount >= min_amount)
);

INSERT INTO approval_rules (doc_type, min_amount, max_amount, required_levels, description)
SELECT v.doc_type, v.min_amount, v.max_amount, v.required_levels, v.description
FROM (VALUES
  ('rental_invoice', 0.00, 4999999.99, 1, 'Transaksi kecil (< Rp 5.000.000): 1 tingkat persetujuan'),
  ('rental_invoice', 5000000.00, NULL, 2, 'Transaksi besar (>= Rp 5.000.000): 2 tingkat persetujuan')
) AS v(doc_type, min_amount, max_amount, required_levels, description)
WHERE NOT EXISTS (SELECT 1 FROM approval_rules WHERE doc_type = v.doc_type AND min_amount = v.min_amount);

-- 3. Kepala dokumen transaksi sewa (Fitur 34, 35, 37, 38)
CREATE TABLE IF NOT EXISTS rental_invoices (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  invoice_number VARCHAR(40) NOT NULL UNIQUE,
  property_id INT NULL REFERENCES properties(id) ON UPDATE CASCADE ON DELETE SET NULL,
  customer_id INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_by INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'completed', 'cancelled')),
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  required_approvals SMALLINT NOT NULL DEFAULT 1 CHECK (required_approvals >= 1),
  current_approvals SMALLINT NOT NULL DEFAULT 0 CHECK (current_approvals >= 0),
  note VARCHAR(255) NULL,
  cancelled_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rental_invoices_org ON rental_invoices (org_id, created_at DESC);

-- 4. Baris rincian transaksi (Fitur 34)
CREATE TABLE IF NOT EXISTS rental_invoice_items (
  id SERIAL PRIMARY KEY,
  invoice_id INT NOT NULL REFERENCES rental_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE,
  item_name VARCHAR(150) NOT NULL,
  qty INT NOT NULL CHECK (qty >= 1),
  unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  subtotal NUMERIC(14,2) NOT NULL CHECK (subtotal >= 0)
);
CREATE INDEX IF NOT EXISTS idx_invoice_items_inv ON rental_invoice_items (invoice_id);

-- 5. Riwayat perpindahan status dokumen (Fitur 37)
CREATE TABLE IF NOT EXISTS invoice_status_logs (
  id SERIAL PRIMARY KEY,
  invoice_id INT NOT NULL REFERENCES rental_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE,
  from_status VARCHAR(20) NULL,
  to_status VARCHAR(20) NOT NULL,
  actor_id INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  note VARCHAR(255) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_invoice_status_logs_inv ON invoice_status_logs (invoice_id, id DESC);

-- 6. Catatan persetujuan bertingkat (Fitur 38: pembuat tidak boleh menyetujui & 1 orang hanya 1 tingkat per dokumen)
CREATE TABLE IF NOT EXISTS invoice_approvals (
  id SERIAL PRIMARY KEY,
  invoice_id INT NOT NULL REFERENCES rental_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE,
  level_no SMALLINT NOT NULL CHECK (level_no >= 1),
  approver_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  decision VARCHAR(20) NOT NULL CHECK (decision IN ('approved', 'rejected')),
  note VARCHAR(255) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_invoice_level UNIQUE (invoice_id, level_no),
  CONSTRAINT uq_invoice_approver UNIQUE (invoice_id, approver_id)
);

-- 7. Mutasi saldo / stok unit kas properti (Fitur 36 & 39)
CREATE TABLE IF NOT EXISTS balance_mutations (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  account_key VARCHAR(80) NOT NULL,
  invoice_id INT NULL REFERENCES rental_invoices(id) ON UPDATE CASCADE ON DELETE SET NULL,
  mutation_type VARCHAR(30) NOT NULL CHECK (mutation_type IN ('credit', 'debit', 'reversal')),
  delta NUMERIC(14,2) NOT NULL,
  note VARCHAR(255) NULL,
  actor_id INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_balance_mutations_acc ON balance_mutations (org_id, account_key, id DESC);

-- 8. Kunci unik per permintaan untuk idempotensi (Fitur 41)
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key_value VARCHAR(120) PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  endpoint VARCHAR(120) NOT NULL,
  response_status INT NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Lampiran berkas pendukung pada dokumen transaksi (Fitur 42)
CREATE TABLE IF NOT EXISTS invoice_attachments (
  id SERIAL PRIMARY KEY,
  invoice_id INT NOT NULL REFERENCES rental_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE,
  filename VARCHAR(255) NOT NULL REFERENCES uploaded_files(filename) ON UPDATE CASCADE ON DELETE RESTRICT,
  original_name VARCHAR(200) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  size_bytes INT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
  uploaded_by INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_invoice_attachments_inv ON invoice_attachments (invoice_id);
