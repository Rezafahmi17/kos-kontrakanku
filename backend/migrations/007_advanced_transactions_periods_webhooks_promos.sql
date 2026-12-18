-- Migrasi 007: Tenggat & keterlambatan (43), penutupan periode + trigger + stored procedure (44),
-- cetak faktur (97), webhook pembayaran HMAC (98), retur sebagian (99), transaksi berulang (100),
-- penahanan stok kamar sementara (101), dan promosi/diskon terkonfigurasi (102).

-- 1. Kolom tenggat, tanggal dokumen, dan diskon promosi pada rental_invoices + returned_qty pada rincian
ALTER TABLE rental_invoices ADD COLUMN IF NOT EXISTS doc_date DATE NOT NULL DEFAULT CURRENT_DATE;
ALTER TABLE rental_invoices ADD COLUMN IF NOT EXISTS due_date DATE NULL;
ALTER TABLE rental_invoices ADD COLUMN IF NOT EXISTS subtotal_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE rental_invoices ADD COLUMN IF NOT EXISTS promo_code VARCHAR(40) NULL;
ALTER TABLE rental_invoices ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0);

ALTER TABLE rental_invoice_items ADD COLUMN IF NOT EXISTS returned_qty INT NOT NULL DEFAULT 0 CHECK (returned_qty >= 0);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_item_returned_le_qty' AND conrelid = 'rental_invoice_items'::regclass) THEN
    ALTER TABLE rental_invoice_items ADD CONSTRAINT chk_item_returned_le_qty CHECK (returned_qty <= qty);
  END IF;
END $$;

-- 2. Penutupan periode akuntansi + trigger pelindung + prosedur tersimpan pembukaan kembali (Fitur 44)
CREATE TABLE IF NOT EXISTS accounting_periods (
  period_ym VARCHAR(7) PRIMARY KEY,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_by INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  closed_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS period_logs (
  id SERIAL PRIMARY KEY,
  period_ym VARCHAR(7) NOT NULL REFERENCES accounting_periods(period_ym) ON UPDATE CASCADE ON DELETE CASCADE,
  actor_id INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  action VARCHAR(20) NOT NULL CHECK (action IN ('close', 'reopen')),
  reason VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION fn_guard_closed_period() RETURNS TRIGGER AS $$
DECLARE
  v_period VARCHAR(7);
BEGIN
  v_period := TO_CHAR(COALESCE(OLD.doc_date, OLD.created_at::date), 'YYYY-MM');
  IF EXISTS (SELECT 1 FROM accounting_periods WHERE period_ym = v_period AND status = 'closed') THEN
    RAISE EXCEPTION 'Periode % sudah ditutup dan dokumen tidak dapat diubah atau dihapus', v_period
      USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_closed_period ON rental_invoices;
CREATE TRIGGER trg_guard_closed_period
BEFORE UPDATE OR DELETE ON rental_invoices
FOR EACH ROW EXECUTE FUNCTION fn_guard_closed_period();

CREATE OR REPLACE PROCEDURE sp_close_period(p_period_ym VARCHAR, p_actor_id INT, p_reason VARCHAR)
LANGUAGE plpgsql AS $$
BEGIN
  IF TRIM(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'Alasan penutupan periode wajib diisi';
  END IF;
  INSERT INTO accounting_periods (period_ym, status, closed_by, closed_at, updated_at)
  VALUES (p_period_ym, 'closed', p_actor_id, NOW(), NOW())
  ON CONFLICT (period_ym) DO UPDATE
    SET status = 'closed', closed_by = p_actor_id, closed_at = NOW(), updated_at = NOW();
  INSERT INTO period_logs (period_ym, actor_id, action, reason)
  VALUES (p_period_ym, p_actor_id, 'close', p_reason);
END;
$$;

CREATE OR REPLACE PROCEDURE sp_reopen_period(p_period_ym VARCHAR, p_actor_id INT, p_reason VARCHAR)
LANGUAGE plpgsql AS $$
BEGIN
  IF TRIM(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'Alasan pembukaan kembali periode wajib diisi';
  END IF;
  UPDATE accounting_periods
  SET status = 'open', updated_at = NOW()
  WHERE period_ym = p_period_ym;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Periode % tidak ditemukan', p_period_ym;
  END IF;
  INSERT INTO period_logs (period_ym, actor_id, action, reason)
  VALUES (p_period_ym, p_actor_id, 'reopen', p_reason);
END;
$$;

-- 3. Simulasi pembayaran + webhook asinkron bertanda tangan HMAC (Fitur 98)
CREATE TABLE IF NOT EXISTS payment_intents (
  id SERIAL PRIMARY KEY,
  intent_code VARCHAR(60) NOT NULL UNIQUE,
  invoice_id INT NOT NULL REFERENCES rental_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE,
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id VARCHAR(120) PRIMARY KEY,
  intent_code VARCHAR(60) NOT NULL,
  event_type VARCHAR(40) NOT NULL,
  payload_json JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Retur & pengembalian dana sebagian (Fitur 99)
CREATE TABLE IF NOT EXISTS invoice_returns (
  id SERIAL PRIMARY KEY,
  invoice_id INT NOT NULL REFERENCES rental_invoices(id) ON UPDATE CASCADE ON DELETE CASCADE,
  item_id INT NOT NULL REFERENCES rental_invoice_items(id) ON UPDATE CASCADE ON DELETE CASCADE,
  return_qty INT NOT NULL CHECK (return_qty >= 1),
  refund_amount NUMERIC(14,2) NOT NULL CHECK (refund_amount >= 0),
  reason VARCHAR(255) NOT NULL,
  created_by INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Jadwal transaksi berulang + pencatatan eksekusi idempoten per periode (Fitur 100)
CREATE TABLE IF NOT EXISTS recurring_schedules (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  title VARCHAR(150) NOT NULL,
  property_id INT NULL REFERENCES properties(id) ON UPDATE CASCADE ON DELETE SET NULL,
  customer_id INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_by INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  item_name VARCHAR(150) NOT NULL,
  unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  active SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recurring_runs (
  schedule_id INT NOT NULL REFERENCES recurring_schedules(id) ON UPDATE CASCADE ON DELETE CASCADE,
  period_ym VARCHAR(7) NOT NULL,
  invoice_id INT NULL REFERENCES rental_invoices(id) ON UPDATE CASCADE ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('success', 'failed')),
  error_message VARCHAR(255) NULL,
  run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (schedule_id, period_ym)
);

-- 6. Penahanan stok kamar sementara berbatas waktu dengan proteksi konkurensi (Fitur 101)
CREATE TABLE IF NOT EXISTS room_holds (
  id SERIAL PRIMARY KEY,
  room_id INT NOT NULL REFERENCES rooms(id) ON UPDATE CASCADE ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'converted', 'released', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_room_active_hold ON room_holds (room_id) WHERE status = 'active';

-- 7. Diskon & promosi terkonfigurasi dengan periode & kuota pemakaian (Fitur 102)
CREATE TABLE IF NOT EXISTS promotions (
  id SERIAL PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  discount_type VARCHAR(20) NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  discount_value NUMERIC(14,2) NOT NULL CHECK (discount_value > 0),
  min_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (min_amount >= 0),
  max_discount NUMERIC(14,2) NULL CHECK (max_discount IS NULL OR max_discount >= 0),
  valid_from DATE NOT NULL,
  valid_to DATE NOT NULL,
  max_uses INT NOT NULL DEFAULT 100 CHECK (max_uses >= 1),
  used_count INT NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  active SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_promo_dates CHECK (valid_to >= valid_from),
  CONSTRAINT chk_promo_quota CHECK (used_count <= max_uses)
);

INSERT INTO promotions (code, name, discount_type, discount_value, min_amount, max_discount, valid_from, valid_to, max_uses)
VALUES
  ('HEMAT10', 'Diskon 10% Sewa (Maks 300rb)', 'percent', 10, 500000, 300000, '2025-01-01', '2027-12-31', 500),
  ('POTONG100K', 'Potongan Langsung Rp 100.000', 'fixed', 100000, 500000, NULL, '2025-01-01', '2027-12-31', 500)
ON CONFLICT (code) DO NOTHING;
