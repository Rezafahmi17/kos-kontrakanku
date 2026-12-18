-- Migrasi 011: Logika di Dalam Basis Data
-- Mencakup Fitur 63, 64, 65, 66, 67, 68, 69, 70, 71, 111, dan 112.

-- =====================================================================
-- 1. Fitur 63: Stored Function perhitungan aturan bisnis (denda & total bersih)
-- =====================================================================
CREATE OR REPLACE FUNCTION fn_calculate_late_fee(
  p_base_amount NUMERIC,
  p_due_date DATE,
  p_as_of_date DATE DEFAULT CURRENT_DATE,
  p_daily_rate NUMERIC DEFAULT 0.01,
  p_max_cap_rate NUMERIC DEFAULT 0.20
) RETURNS NUMERIC(14,2)
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_days INT;
  v_raw NUMERIC;
  v_cap NUMERIC;
BEGIN
  IF p_base_amount IS NULL OR p_base_amount <= 0 OR p_due_date IS NULL OR p_as_of_date IS NULL THEN
    RETURN 0.00;
  END IF;
  v_days := (p_as_of_date - p_due_date);
  IF v_days <= 0 THEN
    RETURN 0.00;
  END IF;
  v_raw := ROUND(p_base_amount * p_daily_rate * v_days, 2);
  v_cap := ROUND(p_base_amount * p_max_cap_rate, 2);
  RETURN LEAST(v_raw, v_cap);
END;
$$;

CREATE OR REPLACE FUNCTION fn_calculate_net_invoice(
  p_subtotal NUMERIC,
  p_discount NUMERIC DEFAULT 0,
  p_tax_rate NUMERIC DEFAULT 0
) RETURNS NUMERIC(14,2)
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_after_disc NUMERIC;
BEGIN
  v_after_disc := GREATEST(COALESCE(p_subtotal, 0) - COALESCE(p_discount, 0), 0);
  RETURN ROUND(v_after_disc * (1 + GREATEST(COALESCE(p_tax_rate, 0), 0)), 2);
END;
$$;

-- =====================================================================
-- 2. Fitur 70: Function validasi format NIK (16 digit) & kode properti + CHECK constraint
-- =====================================================================
CREATE OR REPLACE FUNCTION fn_is_valid_nik(p_nik TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_prov INT;
  v_dd INT;
  v_mm INT;
BEGIN
  IF p_nik IS NULL OR p_nik !~ '^[0-9]{16}$' THEN
    RETURN FALSE;
  END IF;
  IF p_nik = '0000000000000000' THEN
    RETURN FALSE;
  END IF;
  v_prov := SUBSTRING(p_nik FROM 1 FOR 2)::int;
  v_dd := SUBSTRING(p_nik FROM 7 FOR 2)::int;
  v_mm := SUBSTRING(p_nik FROM 9 FOR 2)::int;
  IF v_prov < 11 OR v_prov > 99 THEN
    RETURN FALSE;
  END IF;
  IF NOT ((v_dd BETWEEN 1 AND 31) OR (v_dd BETWEEN 41 AND 71)) THEN
    RETURN FALSE;
  END IF;
  IF v_mm < 1 OR v_mm > 12 THEN
    RETURN FALSE;
  END IF;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION fn_is_valid_property_code(p_code TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF p_code IS NULL THEN
    RETURN FALSE;
  END IF;
  RETURN p_code ~ '^(KOS|KTR)-[A-Z0-9]{4,8}$';
END;
$$;

ALTER TABLE users ADD COLUMN IF NOT EXISTS nik VARCHAR(20) NULL;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS property_code VARCHAR(20) NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_nik_valid') THEN
    ALTER TABLE users ADD CONSTRAINT chk_users_nik_valid CHECK (nik IS NULL OR fn_is_valid_nik(nik));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_properties_code_valid') THEN
    ALTER TABLE properties ADD CONSTRAINT chk_properties_code_valid CHECK (property_code IS NULL OR fn_is_valid_property_code(property_code));
  END IF;
END $$;

-- =====================================================================
-- 3. Fitur 66: Tabel stok perlengkapan & Trigger validasi / penjaga stok
-- =====================================================================
CREATE TABLE IF NOT EXISTS facility_stocks (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE CASCADE,
  property_id INT NOT NULL REFERENCES properties(id) ON UPDATE CASCADE ON DELETE CASCADE,
  item_name VARCHAR(120) NOT NULL,
  stock_qty INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (property_id, item_name)
);

CREATE OR REPLACE FUNCTION fn_guard_facility_stock()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.stock_qty < 0 THEN
    RAISE EXCEPTION 'Stok perlengkapan "%" tidak boleh bernilai negatif (nilai: %)', NEW.item_name, NEW.stock_qty
      USING ERRCODE = 'P0422';
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_facility_stock ON facility_stocks;
CREATE TRIGGER trg_guard_facility_stock
BEFORE INSERT OR UPDATE ON facility_stocks
FOR EACH ROW EXECUTE FUNCTION fn_guard_facility_stock();

CREATE OR REPLACE FUNCTION fn_guard_invoice_item_and_subtotal()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.qty IS NULL OR NEW.qty <= 0 THEN
    RAISE EXCEPTION 'Jumlah (qty) rincian tagihan harus lebih dari 0'
      USING ERRCODE = 'P0400';
  END IF;
  IF NEW.unit_price IS NULL OR NEW.unit_price < 0 THEN
    RAISE EXCEPTION 'Harga satuan rincian tagihan tidak boleh negatif'
      USING ERRCODE = 'P0400';
  END IF;
  NEW.subtotal := ROUND(NEW.qty * NEW.unit_price, 2);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_invoice_item ON rental_invoice_items;
CREATE TRIGGER trg_guard_invoice_item
BEFORE INSERT OR UPDATE ON rental_invoice_items
FOR EACH ROW EXECUTE FUNCTION fn_guard_invoice_item_and_subtotal();

-- =====================================================================
-- 4. Fitur 67: Trigger penghitung otomatis total dokumen & nomor urut
-- =====================================================================
CREATE OR REPLACE FUNCTION fn_auto_invoice_number()
RETURNS TRIGGER AS $$
DECLARE
  v_prefix VARCHAR(32);
  v_seq INT;
BEGIN
  IF NEW.invoice_number IS NULL OR BTRIM(NEW.invoice_number) = '' THEN
    v_prefix := 'INV-' || TO_CHAR(COALESCE(NEW.doc_date, CURRENT_DATE), 'YYYYMM');
    INSERT INTO doc_sequences (prefix, last_number)
    VALUES (v_prefix, 1)
    ON CONFLICT (prefix)
    DO UPDATE SET last_number = doc_sequences.last_number + 1
    RETURNING last_number INTO v_seq;
    NEW.invoice_number := v_prefix || '-' || LPAD(v_seq::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_auto_invoice_number ON rental_invoices;
CREATE TRIGGER trg_auto_invoice_number
BEFORE INSERT ON rental_invoices
FOR EACH ROW EXECUTE FUNCTION fn_auto_invoice_number();

CREATE OR REPLACE FUNCTION fn_recalc_invoice_total()
RETURNS TRIGGER AS $$
DECLARE
  v_inv_id INT;
  v_sum NUMERIC(14,2);
  v_disc NUMERIC(14,2);
  v_net NUMERIC(14,2);
BEGIN
  v_inv_id := COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF NOT EXISTS (SELECT 1 FROM rental_invoices WHERE id = v_inv_id) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT COALESCE(SUM(subtotal), 0)::numeric(14,2)
  INTO v_sum
  FROM rental_invoice_items
  WHERE invoice_id = v_inv_id;

  SELECT COALESCE(discount_amount, 0)::numeric(14,2)
  INTO v_disc
  FROM rental_invoices
  WHERE id = v_inv_id;

  v_net := fn_calculate_net_invoice(v_sum, v_disc, 0);

  UPDATE rental_invoices
  SET subtotal_amount = v_sum,
      total_amount = v_net,
      updated_at = NOW()
  WHERE id = v_inv_id;

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_recalc_invoice_total ON rental_invoice_items;
CREATE TRIGGER trg_recalc_invoice_total
AFTER INSERT OR UPDATE OR DELETE ON rental_invoice_items
FOR EACH ROW EXECUTE FUNCTION fn_recalc_invoice_total();

-- =====================================================================
-- 5. Fitur 64 & 65: Stored Procedure proses utama + parameter OUT & kesalahan terstruktur (RAISE/SIGNAL)
-- =====================================================================
CREATE OR REPLACE PROCEDURE sp_create_rental_invoice_checked(
  p_org_id INT,
  p_property_id INT,
  p_customer_id INT,
  p_actor_id INT,
  p_item_name VARCHAR,
  p_qty INT,
  p_unit_price NUMERIC,
  p_doc_date DATE,
  p_raise_on_error BOOLEAN,
  OUT o_code VARCHAR,
  OUT o_message TEXT,
  OUT o_invoice_id INT,
  OUT o_invoice_number VARCHAR
)
LANGUAGE plpgsql AS $$
DECLARE
  v_ym VARCHAR(7);
  v_period_status VARCHAR(20);
  v_prop_exists BOOLEAN;
BEGIN
  o_invoice_id := NULL;
  o_invoice_number := NULL;

  -- Validasi 1: Properti harus ada dan aktif
  SELECT EXISTS(
    SELECT 1 FROM properties WHERE id = p_property_id AND org_id = p_org_id AND deleted_at IS NULL
  ) INTO v_prop_exists;

  IF NOT v_prop_exists THEN
    o_code := 'ERR_PROPERTY_NOT_FOUND';
    o_message := 'Properti tidak ditemukan atau sudah tidak aktif';
    IF p_raise_on_error THEN
      RAISE EXCEPTION USING ERRCODE = 'P0404', MESSAGE = o_code || ':' || o_message;
    END IF;
    RETURN;
  END IF;

  -- Validasi 2: Nominal & jumlah harus sah
  IF p_qty IS NULL OR p_qty <= 0 OR p_unit_price IS NULL OR p_unit_price < 0 OR BTRIM(COALESCE(p_item_name, '')) = '' THEN
    o_code := 'ERR_INVALID_AMOUNT';
    o_message := 'Nama rincian wajib diisi, jumlah harus lebih dari 0, dan harga satuan tidak boleh negatif';
    IF p_raise_on_error THEN
      RAISE EXCEPTION USING ERRCODE = 'P0400', MESSAGE = o_code || ':' || o_message;
    END IF;
    RETURN;
  END IF;

  -- Validasi 3: Periode akuntansi tidak boleh tertutup
  v_ym := TO_CHAR(COALESCE(p_doc_date, CURRENT_DATE), 'YYYY-MM');
  SELECT status INTO v_period_status FROM accounting_periods WHERE period_ym = v_ym LIMIT 1;
  IF v_period_status = 'closed' THEN
    o_code := 'ERR_PERIOD_CLOSED';
    o_message := 'Periode ' || v_ym || ' sudah ditutup sehingga transaksi baru ditolak';
    IF p_raise_on_error THEN
      RAISE EXCEPTION USING ERRCODE = 'P0423', MESSAGE = o_code || ':' || o_message;
    END IF;
    RETURN;
  END IF;

  -- Buat kepala tagihan (nomor urut diisi otomatis oleh trigger trg_auto_invoice_number)
  INSERT INTO rental_invoices
    (org_id, invoice_number, property_id, customer_id, created_by, status, subtotal_amount, discount_amount, total_amount, doc_date, due_date)
  VALUES
    (p_org_id, '', p_property_id, p_customer_id, p_actor_id, 'draft', 0, 0, 0, COALESCE(p_doc_date, CURRENT_DATE), COALESCE(p_doc_date, CURRENT_DATE) + INTERVAL '7 days')
  RETURNING id, invoice_number INTO o_invoice_id, o_invoice_number;

  -- Tambah rincian (subtotal & total kepala otomatis dihitung oleh trigger Fitur 67)
  INSERT INTO rental_invoice_items (invoice_id, item_name, qty, unit_price, subtotal)
  VALUES (o_invoice_id, p_item_name, p_qty, p_unit_price, 0);

  -- Catat status awal & mutasi saldo
  INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor_id, note)
  VALUES (o_invoice_id, NULL, 'draft', p_actor_id, 'Dibuat via prosedur sp_create_rental_invoice_checked');

  INSERT INTO balance_mutations (org_id, account_key, invoice_id, mutation_type, delta, note, actor_id)
  VALUES (p_org_id, 'org:' || p_org_id::text, o_invoice_id, 'credit', ROUND(p_qty * p_unit_price, 2), 'Tagihan ' || o_invoice_number, p_actor_id);

  o_code := 'OK';
  o_message := 'Tagihan berhasil dibuat melalui prosedur tersimpan';
END;
$$;

-- =====================================================================
-- 6. Fitur 68: Rekap harian terjadwal idempoten (tidak menggandakan rekap)
-- =====================================================================
CREATE TABLE IF NOT EXISTS daily_recap_snapshots (
  org_id INT NOT NULL REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE CASCADE,
  recap_date DATE NOT NULL,
  tx_count INT NOT NULL DEFAULT 0,
  total_revenue NUMERIC(14,2) NOT NULL DEFAULT 0,
  late_fee_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, recap_date)
);

CREATE TABLE IF NOT EXISTS db_scheduled_events (
  event_name VARCHAR(80) PRIMARY KEY,
  interval_seconds INT NOT NULL DEFAULT 86400 CHECK (interval_seconds >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ NULL,
  run_count INT NOT NULL DEFAULT 0
);

INSERT INTO db_scheduled_events (event_name, interval_seconds, is_active)
VALUES ('evt_daily_recap', 86400, TRUE)
ON CONFLICT (event_name) DO NOTHING;

CREATE OR REPLACE PROCEDURE sp_run_daily_recap(p_target_date DATE DEFAULT CURRENT_DATE)
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO daily_recap_snapshots (org_id, recap_date, tx_count, total_revenue, late_fee_total, updated_at)
  SELECT
    o.id AS org_id,
    p_target_date AS recap_date,
    COUNT(i.id)::int AS tx_count,
    COALESCE(SUM(i.total_amount), 0)::numeric(14,2) AS total_revenue,
    COALESCE(SUM(fn_calculate_late_fee(i.total_amount, i.due_date, p_target_date)), 0)::numeric(14,2) AS late_fee_total,
    NOW() AS updated_at
  FROM organizations o
  LEFT JOIN rental_invoices i
    ON i.org_id = o.id
   AND i.status <> 'cancelled'
   AND COALESCE(i.doc_date, i.created_at::date) = p_target_date
  GROUP BY o.id
  ON CONFLICT (org_id, recap_date)
  DO UPDATE SET
    tx_count = EXCLUDED.tx_count,
    total_revenue = EXCLUDED.total_revenue,
    late_fee_total = EXCLUDED.late_fee_total,
    updated_at = NOW();

  UPDATE db_scheduled_events
  SET last_run_at = NOW(), run_count = run_count + 1
  WHERE event_name = 'evt_daily_recap';
END;
$$;

-- =====================================================================
-- 7. Fitur 69: Prosedur batch dengan kursor (CURSOR + LOOP) & idempoten
-- =====================================================================
CREATE TABLE IF NOT EXISTS invoice_late_fees (
  invoice_id INT NOT NULL REFERENCES rental_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE,
  fee_date DATE NOT NULL,
  days_late INT NOT NULL CHECK (days_late > 0),
  fee_amount NUMERIC(14,2) NOT NULL CHECK (fee_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (invoice_id, fee_date)
);

CREATE OR REPLACE PROCEDURE sp_batch_assess_late_fees(
  p_as_of_date DATE,
  OUT o_processed INT,
  OUT o_total_fee NUMERIC
)
LANGUAGE plpgsql AS $$
DECLARE
  cur_overdue CURSOR FOR
    SELECT id, total_amount, due_date
    FROM rental_invoices
    WHERE status NOT IN ('completed', 'cancelled')
      AND due_date IS NOT NULL
      AND due_date < p_as_of_date
      AND total_amount > 0
    ORDER BY id ASC;
  v_rec RECORD;
  v_fee NUMERIC(14,2);
  v_days INT;
  v_inserted INT;
BEGIN
  o_processed := 0;
  o_total_fee := 0.00;

  OPEN cur_overdue;
  LOOP
    FETCH cur_overdue INTO v_rec;
    EXIT WHEN NOT FOUND;

    v_days := (p_as_of_date - v_rec.due_date);
    v_fee := fn_calculate_late_fee(v_rec.total_amount, v_rec.due_date, p_as_of_date);

    IF v_fee > 0 THEN
      INSERT INTO invoice_late_fees (invoice_id, fee_date, days_late, fee_amount)
      VALUES (v_rec.id, p_as_of_date, v_days, v_fee)
      ON CONFLICT (invoice_id, fee_date) DO NOTHING;

      GET DIAGNOSTICS v_inserted = ROW_COUNT;
      IF v_inserted > 0 THEN
        o_processed := o_processed + 1;
        o_total_fee := o_total_fee + v_fee;
      END IF;
    END IF;
  END LOOP;
  CLOSE cur_overdue;
END;
$$;

-- =====================================================================
-- 8. Fitur 111: View berlapis pembatas kolom & baris per peran (pagar keamanan)
-- =====================================================================
CREATE OR REPLACE VIEW v_public_owner_directory AS
SELECT
  u.id AS owner_id,
  u.name AS owner_name,
  u.role AS account_type,
  COUNT(p.id)::int AS active_property_count
FROM users u
LEFT JOIN properties p ON p.tenant_id = u.id AND p.deleted_at IS NULL
WHERE u.status = 'active' AND u.role = 'tenant'
GROUP BY u.id, u.name, u.role;

CREATE OR REPLACE VIEW v_customer_invoice_summary AS
SELECT
  i.id AS invoice_id,
  i.invoice_number,
  i.customer_id,
  i.status,
  i.doc_date,
  i.due_date,
  i.total_amount,
  fn_calculate_late_fee(i.total_amount, i.due_date, CURRENT_DATE) AS estimated_late_fee
FROM rental_invoices i
WHERE i.status <> 'cancelled';

-- Pastikan peran simkos_public_role TIDAK bisa membaca tabel dasar users & rental_invoices langsung,
-- tetapi HANYA bisa membaca view aman v_public_owner_directory
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simkos_public_role') THEN
    REVOKE ALL ON TABLE users, rental_invoices FROM simkos_public_role;
    GRANT SELECT ON v_public_owner_directory TO simkos_public_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simkos_customer_role') THEN
    GRANT SELECT ON v_public_owner_directory, v_customer_invoice_summary TO simkos_customer_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simkos_tenant_role') THEN
    GRANT SELECT ON v_public_owner_directory, v_customer_invoice_summary, daily_recap_snapshots, invoice_late_fees, facility_stocks TO simkos_tenant_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simkos_admin_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON facility_stocks, daily_recap_snapshots, invoice_late_fees, db_scheduled_events TO simkos_admin_role;
    GRANT SELECT ON v_public_owner_directory, v_customer_invoice_summary TO simkos_admin_role;
  END IF;
END $$;
