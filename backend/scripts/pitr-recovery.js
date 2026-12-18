/**
 * Fitur 76: Simulasi Pemulihan ke Titik Waktu Tertentu (Point-in-Time Recovery / PITR)
 * Menggabungkan cadangan dasar (base snapshot) + catatan perubahan berurutan (audit_logs / WAL)
 * sampai tepat sebelum kesalahan terjadi.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const db = require('../src/config/db');

async function runPitrSimulation() {
  const tag = Date.now();
  const [[admin]] = await db.query("SELECT id, org_id FROM users WHERE role='super_admin' LIMIT 1");
  const orgId = Number(admin.org_id || 1);

  // 1. Buat data awal (T0) -> ambil base snapshot
  const [pIns] = await db.query(
    "INSERT INTO properties (org_id, tenant_id, name, type, address, city) VALUES (?, ?, ?, 'kos', 'Jl PITR 1', 'Bandar Lampung')",
    [orgId, admin.id, `Kos PITR Awal ${tag}`]
  );
  const propId = pIns.insertId;

  try {
    const [[baseRow]] = await db.query('SELECT id, name, address, city FROM properties WHERE id=?', [propId]);
    const [[tBase]] = await db.query('SELECT NOW() AS ts');

    // 2. Perubahan sah pada T1 (perubahan alamat resmi)
    await new Promise((r) => setTimeout(r, 80));
    await db.query("UPDATE properties SET name = ?, address = 'Jl PITR Sah No. 10' WHERE id = ?", [
      `Kos PITR Valid ${tag}`,
      propId,
    ]);
    await new Promise((r) => setTimeout(r, 80));

    // Catat titik waktu target tepat SEBELUM kesalahan (T_target)
    const [[tTarget]] = await db.query('SELECT NOW() AS ts');
    await new Promise((r) => setTimeout(r, 80));

    // 3. Simulasi kesalahan manusia pada T_mistake (salah timpa nama/alamat)
    await db.query("UPDATE properties SET name = 'RUSAK_TERTIMPA_SALAH', address = 'SALAH_TOTAL' WHERE id = ?", [propId]);

    const [[corrupted]] = await db.query('SELECT name, address FROM properties WHERE id=?', [propId]);
    assert.strictEqual(corrupted.name, 'RUSAK_TERTIMPA_SALAH');

    // 4. Jalankan PITR replay: mulai dari baseRow, terapkan log perubahan dengan created_at > tBase AND created_at <= tTarget
    const [walEvents] = await db.query(
      `SELECT id, action, new_values, created_at
       FROM audit_logs
       WHERE table_name = 'properties'
         AND record_id = ?
         AND created_at > ?::timestamptz
         AND created_at <= ?::timestamptz
       ORDER BY id ASC`,
      [String(propId), tBase.ts, tTarget.ts]
    );

    let recoveredState = { ...baseRow };
    for (const ev of walEvents) {
      if (ev.action === 'UPDATE' && ev.new_values) {
        recoveredState = {
          id: propId,
          name: ev.new_values.name,
          address: ev.new_values.address,
          city: ev.new_values.city,
        };
      }
    }

    // Terapkan hasil pemulihan PITR kembali ke tabel target
    await db.query('UPDATE properties SET name = ?, address = ? WHERE id = ?', [
      recoveredState.name,
      recoveredState.address,
      propId,
    ]);

    const [[afterPitr]] = await db.query('SELECT name, address FROM properties WHERE id=?', [propId]);
    assert.strictEqual(afterPitr.name, `Kos PITR Valid ${tag}`, 'Data harus kembali tepat ke kondisi sah sebelum kesalahan');
    assert.strictEqual(afterPitr.address, 'Jl PITR Sah No. 10');

    const proof = {
      prop_id: propId,
      t_base: tBase.ts,
      t_target_before_mistake: tTarget.ts,
      replayed_wal_events: walEvents.length,
      corrupted_state: corrupted,
      recovered_state: afterPitr,
    };
    console.log('OK PITR Recovery: Kesalahan pada data berhasil dipulihkan tepat ke detik sebelum kesalahan.');
    return proof;
  } finally {
    await db.query('DELETE FROM properties WHERE id=?', [propId]).catch(() => {});
  }
}

if (require.main === module) {
  runPitrSimulation()
    .then(() => db.pool.end())
    .catch((e) => {
      console.error('Gagal PITR:', e);
      process.exit(1);
    });
}

module.exports = { runPitrSimulation };
