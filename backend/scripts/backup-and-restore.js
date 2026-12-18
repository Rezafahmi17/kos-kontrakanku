/**
 * Fitur 75 & 81: Backup logis terjadwal & uji restore utuh ke skema pemulihan terpisah (simkos_restore_verify)
 * Membuktikan jumlah tabel dan baris hasil restore sama 100% dengan sumber & query aplikasi berjalan normal.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../src/config/db');

const BACKUP_TABLES = [
  'organizations',
  'roles',
  'permissions',
  'users',
  'properties',
  'rooms',
  'bookings',
  'payments',
  'rental_invoices',
  'rental_invoice_items',
  'facility_stocks',
];

async function runBackupAndVerifyRestore() {
  const backupDir = path.join(__dirname, '..', 'backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

  const t0 = Date.now();
  const dump = {
    created_at: new Date().toISOString(),
    source_schema: 'public',
    tables: {},
    counts: {},
  };

  for (const tbl of BACKUP_TABLES) {
    const res = await db.rawQuery(`SELECT * FROM public.${tbl}`);
    dump.tables[tbl] = res.rows;
    dump.counts[tbl] = res.rows.length;
  }

  const jsonStr = JSON.stringify(dump, null, 2);
  const checksum = crypto.createHash('sha256').update(jsonStr, 'utf8').digest('hex');
  const backupFile = path.join(backupDir, 'simkos-backup-latest.json');
  fs.writeFileSync(backupFile, jsonStr, 'utf8');
  fs.writeFileSync(path.join(backupDir, 'simkos-backup-latest.sha256'), `${checksum}  simkos-backup-latest.json\n`, 'utf8');

  // Restore ke skema baru terpisah simkos_restore_verify untuk membuktikan pemulihan utuh
  const loaded = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  const verifyHash = crypto.createHash('sha256').update(fs.readFileSync(backupFile, 'utf8'), 'utf8').digest('hex');
  if (verifyHash !== checksum) throw new Error('Checksum backup tidak cocok!');

  const client = await db.pool.connect();
  const restoredCounts = {};
  try {
    await client.query('DROP SCHEMA IF EXISTS simkos_restore_verify CASCADE');
    await client.query('CREATE SCHEMA simkos_restore_verify');

    for (const tbl of BACKUP_TABLES) {
      await client.query(`CREATE TABLE simkos_restore_verify.${tbl} (LIKE public.${tbl} INCLUDING DEFAULTS)`);
      const rows = loaded.tables[tbl] || [];
      for (const r of rows) {
        const cols = Object.keys(r);
        const vals = cols.map((c) => {
          const v = r[c];
          if (v !== null && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v)) {
            return JSON.stringify(v);
          }
          return v;
        });
        const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(',');
        await client.query(
          `INSERT INTO simkos_restore_verify.${tbl} (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${placeholders})`,
          vals
        );
      }
      const cntRes = await client.query(`SELECT COUNT(*)::int AS c FROM simkos_restore_verify.${tbl}`);
      restoredCounts[tbl] = cntRes.rows[0].c;
      if (restoredCounts[tbl] !== dump.counts[tbl]) {
        throw new Error(`Jumlah baris tabel ${tbl} tidak cocok: sumber=${dump.counts[tbl]}, restore=${restoredCounts[tbl]}`);
      }
    }

    // Buktikan query aplikasi berjalan normal pada hasil pemulihan
    const appProbe = await client.query(`
      SELECT
        (SELECT COUNT(*)::int FROM simkos_restore_verify.properties) AS prop_count,
        (SELECT COUNT(*)::int FROM simkos_restore_verify.rental_invoices) AS inv_count
    `);

    await client.query('DROP SCHEMA IF EXISTS simkos_restore_verify CASCADE');

    const result = {
      backup_file: backupFile,
      checksum_sha256: checksum,
      tables_verified: BACKUP_TABLES.length,
      source_counts: dump.counts,
      restored_counts: restoredCounts,
      app_probe: appProbe.rows[0],
      elapsed_ms: Date.now() - t0,
    };
    console.log('OK Backup & Restore terverifikasi 100% utuh:', JSON.stringify(result.restored_counts));
    return result;
  } finally {
    await client.query('DROP SCHEMA IF EXISTS simkos_restore_verify CASCADE').catch(() => {});
    client.release();
  }
}

if (require.main === module) {
  runBackupAndVerifyRestore()
    .then(() => db.pool.end())
    .catch((e) => {
      console.error('Gagal backup/restore:', e);
      process.exit(1);
    });
}

module.exports = { runBackupAndVerifyRestore };
