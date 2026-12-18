-- Migrasi 004: Tabel acuan (Fitur 29), constraint penjaga data lanjutan (Fitur 27), dan view isolasi data (Fitur 18)

-- 1. Tabel acuan menggantikan kategori/status/metode teks bebas
CREATE TABLE IF NOT EXISTS ref_property_types (
  code VARCHAR(20) PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(150) NULL
);

CREATE TABLE IF NOT EXISTS ref_room_statuses (
  code VARCHAR(20) PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(150) NULL
);

CREATE TABLE IF NOT EXISTS ref_booking_statuses (
  code VARCHAR(20) PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(150) NULL
);

CREATE TABLE IF NOT EXISTS ref_payment_methods (
  code VARCHAR(50) PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(150) NULL
);

INSERT INTO ref_property_types (code, name, description) VALUES
  ('kos', 'Kosan', 'Hunian kamar sewa per bulan'),
  ('kontrakan', 'Kontrakan', 'Rumah atau unit utuh disewakan')
ON CONFLICT (code) DO NOTHING;

INSERT INTO ref_room_statuses (code, name, description) VALUES
  ('available', 'Tersedia', 'Kamar kosong siap dipesan'),
  ('occupied', 'Terisi', 'Kamar sedang ditempati penyewa')
ON CONFLICT (code) DO NOTHING;

INSERT INTO ref_booking_statuses (code, name, description) VALUES
  ('pending', 'Menunggu Konfirmasi', 'Pesanan baru menunggu persetujuan pemilik'),
  ('approved', 'Disetujui', 'Pesanan aktif dan kamar dialokasikan'),
  ('rejected', 'Ditolak', 'Pesanan ditolak oleh pemilik'),
  ('cancelled', 'Dibatalkan', 'Pesanan dibatalkan sebelum selesai'),
  ('completed', 'Selesai', 'Masa sewa telah berakhir')
ON CONFLICT (code) DO NOTHING;

INSERT INTO ref_payment_methods (code, name, description) VALUES
  ('Transfer Bank', 'Transfer Bank', 'Pembayaran via transfer rekening bank'),
  ('QRIS', 'QRIS', 'Pembayaran menggunakan kode QRIS'),
  ('E-Wallet', 'E-Wallet', 'Pembayaran melalui dompet digital'),
  ('Tunai', 'Tunai', 'Pembayaran tunai langsung ke pengelola')
ON CONFLICT (code) DO NOTHING;

-- Pastikan nilai lama yang ada pada payments.method terdata di ref_payment_methods sebelum pasang FK
INSERT INTO ref_payment_methods (code, name)
SELECT DISTINCT method, method FROM payments WHERE method IS NOT NULL
ON CONFLICT (code) DO NOTHING;

-- 2. Pasang kunci asing ke tabel acuan + constraint CHECK penjaga data lanjutan secara idempoten
DO $$
BEGIN
  -- Lepas constraint CHECK lama pada properties.type / rooms.status / bookings.status agar nilai baru cukup ditambah di tabel acuan
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'properties_type_check' AND conrelid = 'properties'::regclass) THEN
    ALTER TABLE properties DROP CONSTRAINT properties_type_check;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rooms_status_check' AND conrelid = 'rooms'::regclass) THEN
    ALTER TABLE rooms DROP CONSTRAINT rooms_status_check;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_status_check' AND conrelid = 'bookings'::regclass) THEN
    ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;
  END IF;

  -- FK ke tabel acuan (ON UPDATE CASCADE agar perubahan kode acuan tersinkron, ON DELETE RESTRICT agar acuan terpakai tidak terhapus)
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_properties_type' AND conrelid = 'properties'::regclass) THEN
    ALTER TABLE properties ADD CONSTRAINT fk_properties_type
      FOREIGN KEY (type) REFERENCES ref_property_types(code) ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_rooms_status' AND conrelid = 'rooms'::regclass) THEN
    ALTER TABLE rooms ADD CONSTRAINT fk_rooms_status
      FOREIGN KEY (status) REFERENCES ref_room_statuses(code) ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_bookings_status' AND conrelid = 'bookings'::regclass) THEN
    ALTER TABLE bookings ADD CONSTRAINT fk_bookings_status
      FOREIGN KEY (status) REFERENCES ref_booking_statuses(code) ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_payments_method' AND conrelid = 'payments'::regclass) THEN
    ALTER TABLE payments ADD CONSTRAINT fk_payments_method
      FOREIGN KEY (method) REFERENCES ref_payment_methods(code) ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;

  -- Constraint CHECK lanjutan: harga/total tidak negatif, durasi >= 1, nominal bayar > 0, tanggal selesai >= mulai
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rooms_price_nonneg' AND conrelid = 'rooms'::regclass) THEN
    ALTER TABLE rooms ADD CONSTRAINT chk_rooms_price_nonneg CHECK (price >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_total_nonneg' AND conrelid = 'bookings'::regclass) THEN
    ALTER TABLE bookings ADD CONSTRAINT chk_bookings_total_nonneg CHECK (total >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_duration_pos' AND conrelid = 'bookings'::regclass) THEN
    ALTER TABLE bookings ADD CONSTRAINT chk_bookings_duration_pos CHECK (duration_months >= 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_dates' AND conrelid = 'bookings'::regclass) THEN
    ALTER TABLE bookings ADD CONSTRAINT chk_bookings_dates CHECK (end_date >= start_date);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payments_amount_pos' AND conrelid = 'payments'::regclass) THEN
    ALTER TABLE payments ADD CONSTRAINT chk_payments_amount_pos CHECK (amount > 0);
  END IF;
END
$$;

-- 3. View isolasi kepemilikan & tim
CREATE OR REPLACE VIEW v_owned_bookings AS
SELECT
  b.*,
  r.name AS room_name,
  p.name AS property_name,
  p.type AS property_type,
  p.tenant_id,
  p.whatsapp,
  b.customer_id AS owner_customer_id,
  p.tenant_id AS owner_tenant_id,
  t.manager_id AS tenant_manager_id,
  t.unit_name AS tenant_unit,
  c.name AS customer_name,
  c.email AS customer_email,
  c.phone AS customer_phone,
  (SELECT COALESCE(SUM(amount),0) FROM payments WHERE booking_id = b.id AND status = 'paid') AS paid_total,
  (SELECT COUNT(*) FROM payments WHERE booking_id = b.id AND status = 'pending') AS pending_payments
FROM bookings b
JOIN rooms r ON r.id = b.room_id
JOIN properties p ON p.id = b.property_id
JOIN users c ON c.id = b.customer_id
JOIN users t ON t.id = p.tenant_id;

CREATE OR REPLACE VIEW v_owned_payments AS
SELECT
  pay.*,
  b.code,
  b.total AS booking_total,
  b.customer_id,
  r.name AS room_name,
  p.name AS property_name,
  p.tenant_id,
  b.customer_id AS owner_customer_id,
  p.tenant_id AS owner_tenant_id,
  t.manager_id AS tenant_manager_id,
  t.unit_name AS tenant_unit,
  c.name AS customer_name
FROM payments pay
JOIN bookings b ON b.id = pay.booking_id
JOIN rooms r ON r.id = b.room_id
JOIN properties p ON p.id = b.property_id
JOIN users c ON c.id = b.customer_id
JOIN users t ON t.id = p.tenant_id;

CREATE OR REPLACE VIEW v_team_properties AS
SELECT
  p.id,
  p.org_id,
  p.tenant_id,
  p.name,
  p.type,
  p.address,
  p.city,
  p.created_at,
  t.name AS tenant_name,
  t.manager_id,
  t.unit_name,
  (SELECT COUNT(*) FROM rooms rm WHERE rm.property_id = p.id) AS total_rooms
FROM properties p
JOIN users t ON t.id = p.tenant_id;
