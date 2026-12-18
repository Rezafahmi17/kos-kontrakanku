-- Migrasi 010: Audit, Log, Kepatuhan, Trigger Otomatis, Hash Chain, Retensi/Arsip, Keputusan, & Peringatan Keamanan
-- Mencakup Fitur 54, 55, 56, 57, 58, 59, 60, 61, 62, 108, 109, dan 110.

-- 1. Fitur 54 & 109: Tabel audit perubahan (nilai lama & baru + rantai hash SHA-256)
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  actor_id INT NULL,
  db_user VARCHAR(100) NOT NULL DEFAULT current_user,
  table_name VARCHAR(80) NOT NULL,
  record_id VARCHAR(80) NULL,
  action VARCHAR(16) NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  old_values JSONB NULL,
  new_values JSONB NULL,
  prev_hash VARCHAR(64) NOT NULL DEFAULT 'GENESIS',
  row_hash VARCHAR(64) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_lookup ON audit_logs (table_name, record_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_time ON audit_logs (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);

-- 2. Fitur 56: Perluas tabel activity_logs (halaman, aksi, metode, IP, meta, waktu)
ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS page_path VARCHAR(200) NULL;
ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS http_method VARCHAR(12) NULL;
ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS ip_address VARCHAR(64) NULL;
ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS meta_json JSONB NULL;
CREATE INDEX IF NOT EXISTS idx_activity_logs_user_time ON activity_logs (user_id, created_at DESC);

-- 3. Fitur 57: Log kesalahan aplikasi & basis data terstruktur
CREATE TABLE IF NOT EXISTS error_logs (
  id BIGSERIAL PRIMARY KEY,
  severity VARCHAR(16) NOT NULL DEFAULT 'error' CHECK (severity IN ('info', 'warning', 'error', 'critical')),
  message TEXT NOT NULL,
  location VARCHAR(255) NOT NULL DEFAULT 'unknown',
  route_path VARCHAR(200) NULL,
  http_method VARCHAR(12) NULL,
  user_id INT NULL,
  error_code VARCHAR(60) NULL,
  stack_trace TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_error_logs_sev_time ON error_logs (severity, created_at DESC);

-- 4. Fitur 60: Deteksi & peringatan aktivitas mencurigakan
CREATE TABLE IF NOT EXISTS security_alerts (
  id BIGSERIAL PRIMARY KEY,
  rule_code VARCHAR(60) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'high' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  user_id INT NULL,
  ip_address VARCHAR(64) NULL,
  summary TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_security_alerts_time ON security_alerts (status, created_at DESC);

-- 5. Fitur 62: Jejak persetujuan & keputusan dokumen penting (immutable)
CREATE TABLE IF NOT EXISTS decision_logs (
  id BIGSERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  doc_type VARCHAR(60) NOT NULL,
  doc_id VARCHAR(80) NOT NULL,
  decision VARCHAR(20) NOT NULL CHECK (decision IN ('approved', 'rejected', 'cancelled')),
  actor_id INT NOT NULL,
  reason TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_decision_logs_doc ON decision_logs (doc_type, doc_id, decided_at ASC);

-- 6. Fitur 108: Catatan pemberitahuan keamanan kepada pengguna (tanpa sandi/token)
CREATE TABLE IF NOT EXISTS security_notices (
  id BIGSERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  event_type VARCHAR(50) NOT NULL CHECK (event_type IN ('new_device_login', 'password_changed', 'permission_changed')),
  title VARCHAR(180) NOT NULL,
  message TEXT NOT NULL,
  ip_address VARCHAR(64) NULL,
  user_agent VARCHAR(255) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_security_notices_user ON security_notices (user_id, created_at DESC);

-- 7. Fitur 61: Tabel arsip untuk retensi log lama
CREATE TABLE IF NOT EXISTS audit_logs_archive (
  id BIGINT PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1,
  actor_id INT NULL,
  db_user VARCHAR(100) NOT NULL,
  table_name VARCHAR(80) NOT NULL,
  record_id VARCHAR(80) NULL,
  action VARCHAR(16) NOT NULL,
  old_values JSONB NULL,
  new_values JSONB NULL,
  prev_hash VARCHAR(64) NOT NULL,
  row_hash VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_archive_time ON audit_logs_archive (created_at DESC);

CREATE TABLE IF NOT EXISTS activity_logs_archive (
  id BIGINT PRIMARY KEY,
  user_id INT NULL,
  action VARCHAR(255) NOT NULL,
  target_table VARCHAR(80) NULL,
  target_id INT NULL,
  page_path VARCHAR(200) NULL,
  http_method VARCHAR(12) NULL,
  ip_address VARCHAR(64) NULL,
  meta_json JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_activity_archive_time ON activity_logs_archive (created_at DESC);

-- 8. Fitur 109: Trigger BEFORE INSERT rantai hash SHA-256 pada audit_logs
CREATE OR REPLACE FUNCTION fn_audit_hash_chain()
RETURNS TRIGGER AS $$
DECLARE
  v_prev VARCHAR(64);
BEGIN
  PERFORM pg_advisory_xact_lock(9054109);
  SELECT row_hash INTO v_prev FROM audit_logs ORDER BY id DESC LIMIT 1;
  IF v_prev IS NULL THEN
    SELECT row_hash INTO v_prev FROM audit_logs_archive ORDER BY id DESC LIMIT 1;
  END IF;
  NEW.prev_hash := COALESCE(v_prev, 'GENESIS');
  NEW.row_hash := encode(
    sha256(
      convert_to(
        NEW.prev_hash || '|' || NEW.table_name || '|' || COALESCE(NEW.record_id, '') || '|' ||
        NEW.action || '|' || COALESCE(NEW.old_values::text, '') || '|' || COALESCE(NEW.new_values::text, ''),
        'UTF8'
      )
    ),
    'hex'
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_hash_chain ON audit_logs;
CREATE TRIGGER trg_audit_hash_chain
BEFORE INSERT ON audit_logs
FOR EACH ROW EXECUTE FUNCTION fn_audit_hash_chain();

-- 9. Fitur 54, 58, 62: Trigger blokir UPDATE/DELETE pada tabel log/audit/keputusan (append-only)
CREATE OR REPLACE FUNCTION fn_block_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF current_setting('app.archive_mode', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Tabel % bersifat hanya-tambah (append-only) dan tidak boleh diubah atau dihapus', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION fn_block_log_mutation();

DROP TRIGGER IF EXISTS trg_decision_logs_immutable ON decision_logs;
CREATE TRIGGER trg_decision_logs_immutable
BEFORE UPDATE OR DELETE ON decision_logs
FOR EACH ROW EXECUTE FUNCTION fn_block_log_mutation();

DROP TRIGGER IF EXISTS trg_error_logs_immutable ON error_logs;
CREATE TRIGGER trg_error_logs_immutable
BEFORE UPDATE OR DELETE ON error_logs
FOR EACH ROW EXECUTE FUNCTION fn_block_log_mutation();

DROP TRIGGER IF EXISTS trg_activity_logs_immutable ON activity_logs;
CREATE TRIGGER trg_activity_logs_immutable
BEFORE UPDATE OR DELETE ON activity_logs
FOR EACH ROW EXECUTE FUNCTION fn_block_log_mutation();

-- 10. Fitur 55: Trigger audit otomatis pada tabel penting (tetap mencatat perubahan SQL langsung)
CREATE OR REPLACE FUNCTION fn_audit_row_change()
RETURNS TRIGGER AS $$
DECLARE
  v_actor_text TEXT;
  v_actor_id INT;
  v_org_id INT := 1;
  v_record_id TEXT;
  v_old JSONB := NULL;
  v_new JSONB := NULL;
BEGIN
  v_actor_text := NULLIF(current_setting('app.current_user_id', true), '');
  IF v_actor_text ~ '^\d+$' THEN
    v_actor_id := v_actor_text::int;
  ELSE
    v_actor_id := NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_new := to_jsonb(NEW) - 'password';
    v_record_id := COALESCE(v_new->>'id', NULL);
    IF (v_new->>'org_id') ~ '^\d+$' THEN v_org_id := (v_new->>'org_id')::int; END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD) - 'password';
    v_new := to_jsonb(NEW) - 'password';
    IF v_old = v_new THEN
      RETURN NEW;
    END IF;
    v_record_id := COALESCE(v_new->>'id', v_old->>'id', NULL);
    IF (v_new->>'org_id') ~ '^\d+$' THEN v_org_id := (v_new->>'org_id')::int; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    v_old := to_jsonb(OLD) - 'password';
    v_record_id := COALESCE(v_old->>'id', NULL);
    IF (v_old->>'org_id') ~ '^\d+$' THEN v_org_id := (v_old->>'org_id')::int; END IF;
  END IF;

  INSERT INTO audit_logs (org_id, actor_id, db_user, table_name, record_id, action, old_values, new_values)
  VALUES (v_org_id, v_actor_id, current_user, TG_TABLE_NAME, v_record_id, TG_OP, v_old, v_new);

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_audit_properties ON properties;
CREATE TRIGGER trg_audit_properties
AFTER INSERT OR UPDATE OR DELETE ON properties
FOR EACH ROW EXECUTE FUNCTION fn_audit_row_change();

DROP TRIGGER IF EXISTS trg_audit_rooms ON rooms;
CREATE TRIGGER trg_audit_rooms
AFTER INSERT OR UPDATE OR DELETE ON rooms
FOR EACH ROW EXECUTE FUNCTION fn_audit_row_change();

DROP TRIGGER IF EXISTS trg_audit_rental_invoices ON rental_invoices;
CREATE TRIGGER trg_audit_rental_invoices
AFTER INSERT OR UPDATE OR DELETE ON rental_invoices
FOR EACH ROW EXECUTE FUNCTION fn_audit_row_change();

DROP TRIGGER IF EXISTS trg_audit_users ON users;
CREATE TRIGGER trg_audit_users
AFTER INSERT OR UPDATE OR DELETE ON users
FOR EACH ROW EXECUTE FUNCTION fn_audit_row_change();

-- 11. Fitur 61: Prosedur retensi & pengarsipan log lama secara atomik
CREATE OR REPLACE PROCEDURE sp_archive_old_logs(p_retention_days INT DEFAULT 90)
LANGUAGE plpgsql AS $$
DECLARE
  v_cutoff TIMESTAMPTZ := NOW() - make_interval(days => GREATEST(p_retention_days, 1));
BEGIN
  PERFORM set_config('app.archive_mode', 'on', true);

  INSERT INTO audit_logs_archive
    (id, org_id, actor_id, db_user, table_name, record_id, action, old_values, new_values, prev_hash, row_hash, created_at, archived_at)
  SELECT
    id, org_id, actor_id, db_user, table_name, record_id, action, old_values, new_values, prev_hash, row_hash, created_at, NOW()
  FROM audit_logs
  WHERE created_at < v_cutoff
  ON CONFLICT (id) DO NOTHING;

  DELETE FROM audit_logs WHERE created_at < v_cutoff;

  INSERT INTO activity_logs_archive
    (id, user_id, action, target_table, target_id, page_path, http_method, ip_address, meta_json, created_at, archived_at)
  SELECT
    id, user_id, action, target_table, target_id, page_path, http_method, ip_address, meta_json, created_at, NOW()
  FROM activity_logs
  WHERE created_at < v_cutoff
  ON CONFLICT (id) DO NOTHING;

  DELETE FROM activity_logs WHERE created_at < v_cutoff;

  PERFORM set_config('app.archive_mode', 'off', true);
END;
$$;

-- 12. Fitur 58: Hak minimum pada role database (hanya SELECT & INSERT pada tabel log/audit, REVOKE UPDATE/DELETE/TRUNCATE)
DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['simkos_public_role', 'simkos_customer_role', 'simkos_tenant_role', 'simkos_admin_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs, activity_logs, error_logs, decision_logs FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT ON audit_logs, activity_logs, error_logs, decision_logs TO %I', r);
      EXECUTE format('GRANT SELECT ON audit_logs_archive, activity_logs_archive, security_alerts, security_notices TO %I', r);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE audit_logs_id_seq, error_logs_id_seq, decision_logs_id_seq TO %I', r);
    END IF;
  END LOOP;
END $$;
