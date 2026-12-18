-- Migrasi 005: Hapus lembut (31), riwayat versi (32), impor idempoten (33), kurs berlaku (93), wilayah rekursif (94), arsip gabung ganda (95)

-- 1. Hapus lembut & kode impor unik pada properties
ALTER TABLE properties ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS deleted_by INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS import_code VARCHAR(60) NULL;
CREATE INDEX IF NOT EXISTS idx_properties_deleted ON properties (deleted_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_properties_import_code ON properties (import_code) WHERE import_code IS NOT NULL;

-- 2. Riwayat versi data induk properti (Fitur 32)
CREATE TABLE IF NOT EXISTS property_versions (
  id SERIAL PRIMARY KEY,
  property_id INT NOT NULL REFERENCES properties(id) ON UPDATE CASCADE ON DELETE CASCADE,
  version_no INT NOT NULL,
  snapshot_json JSONB NOT NULL,
  changed_by INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  change_note VARCHAR(255) NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_property_version UNIQUE (property_id, version_no)
);
CREATE INDEX IF NOT EXISTS idx_property_versions_prop ON property_versions (property_id, version_no DESC);

-- 3. Tabel kurs mata uang & konversi satuan berlaku per tanggal (Fitur 93)
CREATE TABLE IF NOT EXISTS exchange_rates (
  id SERIAL PRIMARY KEY,
  from_code VARCHAR(16) NOT NULL,
  to_code VARCHAR(16) NOT NULL,
  rate NUMERIC(18,6) NOT NULL CHECK (rate > 0),
  valid_from DATE NOT NULL,
  valid_to DATE NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_rate_dates CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX IF NOT EXISTS idx_exchange_rates_pair ON exchange_rates (from_code, to_code, valid_from, valid_to);

CREATE OR REPLACE FUNCTION fn_check_exchange_rate_overlap() RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM exchange_rates er
    WHERE er.id <> COALESCE(NEW.id, -1)
      AND UPPER(er.from_code) = UPPER(NEW.from_code)
      AND UPPER(er.to_code) = UPPER(NEW.to_code)
      AND daterange(er.valid_from, COALESCE(er.valid_to, 'infinity'::date), '[]')
          && daterange(NEW.valid_from, COALESCE(NEW.valid_to, 'infinity'::date), '[]')
  ) THEN
    RAISE EXCEPTION 'Periode kurs tumpang tindih untuk pasangan % -> %', NEW.from_code, NEW.to_code
      USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_no_overlapping_rates ON exchange_rates;
CREATE TRIGGER trg_no_overlapping_rates
BEFORE INSERT OR UPDATE ON exchange_rates
FOR EACH ROW EXECUTE FUNCTION fn_check_exchange_rate_overlap();

-- Seed kurs awal secara idempoten (hanya jika tabel masih kosong)
INSERT INTO exchange_rates (from_code, to_code, rate, valid_from, valid_to)
SELECT v.from_code, v.to_code, v.rate, v.valid_from::date, v.valid_to::date
FROM (VALUES
  ('USD', 'IDR', 15500.000000, '2025-01-01', '2025-12-31'),
  ('USD', 'IDR', 16200.000000, '2026-01-01', NULL),
  ('TAHUN', 'BULAN', 12.000000, '2024-01-01', NULL)
) AS v(from_code, to_code, rate, valid_from, valid_to)
WHERE NOT EXISTS (
  SELECT 1 FROM exchange_rates er
  WHERE er.from_code = v.from_code AND er.to_code = v.to_code AND er.valid_from = v.valid_from::date
);

-- 4. Tabel wilayah/lokasi bertingkat (adjacency list + proteksi siklus) (Fitur 94)
CREATE TABLE IF NOT EXISTS locations (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  level_type VARCHAR(30) NOT NULL DEFAULT 'kota',
  parent_id INT NULL REFERENCES locations(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_loc_not_self CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX IF NOT EXISTS idx_locations_parent ON locations (parent_id);

CREATE OR REPLACE FUNCTION fn_prevent_location_cycle() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.id IS NOT NULL AND NEW.parent_id = NEW.id THEN
    RAISE EXCEPTION 'Siklus hierarki lokasi tidak diperbolehkan' USING ERRCODE = '23514';
  END IF;
  IF NEW.id IS NOT NULL AND EXISTS (
    WITH RECURSIVE desc_tree AS (
      SELECT id FROM locations WHERE parent_id = NEW.id
      UNION
      SELECT l.id FROM locations l JOIN desc_tree d ON l.parent_id = d.id
    )
    SELECT 1 FROM desc_tree WHERE id = NEW.parent_id
  ) THEN
    RAISE EXCEPTION 'Siklus hierarki lokasi tidak diperbolehkan' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_location_cycle ON locations;
CREATE TRIGGER trg_prevent_location_cycle
BEFORE INSERT OR UPDATE OF parent_id ON locations
FOR EACH ROW EXECUTE FUNCTION fn_prevent_location_cycle();

-- Seed contoh pohon wilayah (Provinsi -> Kota -> Kecamatan -> Kawasan)
INSERT INTO locations (code, name, level_type, parent_id)
VALUES ('prov-jabar', 'Jawa Barat', 'provinsi', NULL)
ON CONFLICT (code) DO NOTHING;

INSERT INTO locations (code, name, level_type, parent_id)
SELECT 'kota-bandung', 'Bandung', 'kota', id FROM locations WHERE code = 'prov-jabar'
ON CONFLICT (code) DO NOTHING;

INSERT INTO locations (code, name, level_type, parent_id)
SELECT 'kec-bojongsoang', 'Bojongsoang', 'kecamatan', id FROM locations WHERE code = 'kota-bandung'
ON CONFLICT (code) DO NOTHING;

INSERT INTO locations (code, name, level_type, parent_id)
SELECT 'area-sukabirus', 'Kawasan Sukabirus', 'kawasan', id FROM locations WHERE code = 'kec-bojongsoang'
ON CONFLICT (code) DO NOTHING;

-- 5. Arsip penggabungan data ganda (Fitur 95)
CREATE TABLE IF NOT EXISTS merged_data_archives (
  id SERIAL PRIMARY KEY,
  entity_type VARCHAR(40) NOT NULL DEFAULT 'properties',
  source_id INT NOT NULL,
  target_id INT NOT NULL,
  source_snapshot JSONB NOT NULL,
  moved_counts JSONB NOT NULL,
  merged_by INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  note VARCHAR(255) NULL,
  merged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_merged_archives_target ON merged_data_archives (entity_type, target_id);
