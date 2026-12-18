-- Migrasi 008: View dashboard (Fitur 47) dan tabel ringkasan terjadwal untuk laporan cepat (Fitur 50)

-- View 1: Ringkasan KPI dashboard per organisasi
CREATE OR REPLACE VIEW v_dashboard_kpi_summary AS
SELECT
  o.id AS org_id,
  o.name AS org_name,
  (SELECT COUNT(*)::int FROM properties p WHERE p.org_id = o.id AND p.deleted_at IS NULL) AS total_properties,
  (SELECT COUNT(*)::int FROM rooms r WHERE r.org_id = o.id) AS total_rooms,
  (SELECT COUNT(*)::int FROM rooms r WHERE r.org_id = o.id AND r.status = 'occupied') AS occupied_rooms,
  (SELECT COUNT(*)::int FROM rental_invoices i WHERE i.org_id = o.id AND i.status <> 'cancelled') AS active_invoices,
  (SELECT COALESCE(SUM(i.total_amount), 0)::numeric(14,2) FROM rental_invoices i WHERE i.org_id = o.id AND i.status <> 'cancelled') AS total_invoice_revenue,
  (SELECT COALESCE(SUM(pay.amount), 0)::numeric(14,2) FROM payments pay WHERE pay.org_id = o.id AND pay.status = 'paid') AS total_booking_payments
FROM organizations o;

-- View 2: Ringkasan pendapatan bulanan & kategori (digunakan dashboard + grafik + pivot)
CREATE OR REPLACE VIEW v_dashboard_monthly_revenue AS
SELECT
  i.org_id,
  TO_CHAR(COALESCE(i.doc_date, i.created_at::date), 'YYYY-MM') AS period_ym,
  COALESCE(p.type, 'umum') AS category,
  COUNT(i.id)::int AS tx_count,
  COALESCE(SUM(i.total_amount), 0)::numeric(14,2) AS total_amount,
  COALESCE(ROUND(AVG(i.total_amount), 2), 0)::numeric(14,2) AS avg_amount
FROM rental_invoices i
LEFT JOIN properties p ON p.id = i.property_id
WHERE i.status <> 'cancelled'
GROUP BY i.org_id, TO_CHAR(COALESCE(i.doc_date, i.created_at::date), 'YYYY-MM'), COALESCE(p.type, 'umum');

-- View 3: Peringkat properti berdasarkan total transaksi tagihan
CREATE OR REPLACE VIEW v_dashboard_property_ranking AS
SELECT
  i.org_id,
  COALESCE(p.id, 0) AS property_id,
  COALESCE(p.name, 'Umum / Non-Properti') AS property_name,
  COALESCE(p.type, 'umum') AS category,
  COUNT(i.id)::int AS tx_count,
  COALESCE(SUM(i.total_amount), 0)::numeric(14,2) AS total_amount,
  COALESCE(ROUND(AVG(i.total_amount), 2), 0)::numeric(14,2) AS avg_amount,
  RANK() OVER (PARTITION BY i.org_id ORDER BY COALESCE(SUM(i.total_amount), 0) DESC) AS rank_no
FROM rental_invoices i
LEFT JOIN properties p ON p.id = i.property_id
WHERE i.status <> 'cancelled'
GROUP BY i.org_id, COALESCE(p.id, 0), COALESCE(p.name, 'Umum / Non-Properti'), COALESCE(p.type, 'umum');

-- Fitur 50: Tabel ringkasan bulanan yang diperbarui terjadwal untuk laporan cepat
CREATE TABLE IF NOT EXISTS report_monthly_summaries (
  org_id INT NOT NULL REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE CASCADE,
  period_ym VARCHAR(7) NOT NULL,
  category VARCHAR(30) NOT NULL,
  tx_count INT NOT NULL DEFAULT 0,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  avg_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, period_ym, category)
);
CREATE INDEX IF NOT EXISTS idx_report_summaries_period ON report_monthly_summaries (org_id, period_ym DESC);

CREATE OR REPLACE PROCEDURE sp_refresh_monthly_summaries()
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM report_monthly_summaries;
  INSERT INTO report_monthly_summaries (org_id, period_ym, category, tx_count, total_amount, avg_amount, updated_at)
  SELECT org_id, period_ym, category, tx_count, total_amount, avg_amount, NOW()
  FROM v_dashboard_monthly_revenue;
END;
$$;
