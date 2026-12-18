-- Migrasi 012: Kinerja, Partisi Tabel Besar, Slow Query Log, & Pengukuran Replikasi
-- Mencakup Fitur 72, 73, 74, 75, 76, 77, 78, 114, 115, dan 116.

-- 1. Fitur 72 & 114: Tabel transaksi buku besar berpartisi per periode (PARTITION BY RANGE)
CREATE TABLE IF NOT EXISTS rental_ledger_entries (
  id BIGSERIAL,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE CASCADE,
  property_code VARCHAR(20) NOT NULL,
  city VARCHAR(80) NOT NULL,
  category VARCHAR(20) NOT NULL CHECK (category IN ('kos', 'kontrakan')),
  status VARCHAR(20) NOT NULL CHECK (status IN ('paid', 'pending', 'overdue', 'cancelled')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  entry_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, entry_date)
) PARTITION BY RANGE (entry_date);

CREATE TABLE IF NOT EXISTS rental_ledger_2024
  PARTITION OF rental_ledger_entries FOR VALUES FROM ('2024-01-01') TO ('2025-01-01');
CREATE TABLE IF NOT EXISTS rental_ledger_2025
  PARTITION OF rental_ledger_entries FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
CREATE TABLE IF NOT EXISTS rental_ledger_2026_q1
  PARTITION OF rental_ledger_entries FOR VALUES FROM ('2026-01-01') TO ('2026-04-01');
CREATE TABLE IF NOT EXISTS rental_ledger_2026_q2
  PARTITION OF rental_ledger_entries FOR VALUES FROM ('2026-04-01') TO ('2026-07-01');
CREATE TABLE IF NOT EXISTS rental_ledger_2026_q3
  PARTITION OF rental_ledger_entries FOR VALUES FROM ('2026-07-01') TO ('2026-10-01');
CREATE TABLE IF NOT EXISTS rental_ledger_2026_q4
  PARTITION OF rental_ledger_entries FOR VALUES FROM ('2026-10-01') TO ('2027-01-01');
CREATE TABLE IF NOT EXISTS rental_ledger_future
  PARTITION OF rental_ledger_entries FOR VALUES FROM ('2027-01-01') TO ('2099-12-31');

-- 2. Fitur 74: Tabel pemantauan query lambat & daftar tindak lanjut berprioritas
CREATE TABLE IF NOT EXISTS slow_query_logs (
  id BIGSERIAL PRIMARY KEY,
  query_label VARCHAR(120) NOT NULL DEFAULT 'runtime_query',
  sql_text TEXT NOT NULL,
  duration_ms NUMERIC(10,2) NOT NULL,
  threshold_ms NUMERIC(10,2) NOT NULL DEFAULT 100,
  priority VARCHAR(16) NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  follow_up_action TEXT NOT NULL DEFAULT 'Analisis rencana EXPLAIN dan pertimbangkan penambahan indeks komposit',
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_slow_query_logs_time ON slow_query_logs (created_at DESC);

-- 3. Fitur 116: Tabel catatan pengukuran jeda replikasi primary -> read replica
CREATE TABLE IF NOT EXISTS replication_lag_logs (
  id BIGSERIAL PRIMARY KEY,
  marker_code VARCHAR(80) NOT NULL,
  primary_written_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  replica_read_at TIMESTAMPTZ NULL,
  lag_ms NUMERIC(10,2) NOT NULL DEFAULT 0,
  replica_mode VARCHAR(40) NOT NULL DEFAULT 'dedicated_read_pool',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
