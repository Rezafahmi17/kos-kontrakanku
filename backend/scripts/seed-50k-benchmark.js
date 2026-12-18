/**
 * Fitur 72: Pembangkit data uji 50.000+ baris pada tabel berpartisi rental_ledger_entries
 * Data masuk akal (kota, kode properti, kategori, status, nominal wajar) dan mematuhi semua constraint.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const db = require('../src/config/db');

async function seed50k() {
  const [[cur]] = await db.query('SELECT COUNT(*)::int AS c FROM rental_ledger_entries');
  if (cur.c >= 50000) {
    console.log(`rental_ledger_entries sudah memiliki ${cur.c} baris (>= 50.000). Melewati pengisian ulang.`);
    return cur.c;
  }

  const t0 = Date.now();
  await db.rawQuery(`
    INSERT INTO rental_ledger_entries (org_id, property_code, city, category, status, amount, entry_date)
    SELECT
      1 AS org_id,
      CASE WHEN gs % 2 = 0 THEN 'KOS-' ELSE 'KTR-' END || LPAD(((gs % 250) + 1)::text, 4, '0') AS property_code,
      (ARRAY['Bandar Lampung', 'Metro', 'Lampung Selatan', 'Pringsewu', 'Pesawaran'])[1 + (gs % 5)] AS city,
      CASE WHEN gs % 2 = 0 THEN 'kos' ELSE 'kontrakan' END AS category,
      (ARRAY['paid', 'paid', 'paid', 'pending', 'overdue', 'cancelled'])[1 + (gs % 6)] AS status,
      (500000 + ((gs * 37) % 2500000))::numeric(14,2) AS amount,
      CASE
        WHEN gs <= 500 THEN DATE '2024-01-01' + ((gs % 360) * INTERVAL '1 day')
        WHEN gs <= 15000 THEN DATE '2025-01-01' + ((gs % 364) * INTERVAL '1 day')
        ELSE DATE '2026-01-01' + ((gs % 364) * INTERVAL '1 day')
      END::date AS entry_date
    FROM generate_series(1, 50500) AS gs
  `);

  await db.rawQuery('ANALYZE rental_ledger_entries');
  const [[after]] = await db.query('SELECT COUNT(*)::int AS c FROM rental_ledger_entries');
  console.log(`Selesai mengisi ${after.c} baris data uji valid dalam ${Date.now() - t0} ms.`);
  return after.c;
}

if (require.main === module) {
  seed50k()
    .then(() => db.pool.end())
    .catch((e) => {
      console.error('Gagal seed 50k:', e);
      process.exit(1);
    });
}

module.exports = { seed50k };
