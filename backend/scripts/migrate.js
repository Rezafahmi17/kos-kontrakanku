/**
 * Runner migrasi skema bernomor versi (Fitur 25).
 * Menjalankan seluruh berkas SQL di backend/migrations secara berurutan dan mencatat versinya di schema_migrations.
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const db = require('../src/config/db');

const MIGRATIONS_DIR = path.join(__dirname, '../migrations');

async function runMigrations(client = null) {
  const exec = client ? client.query.bind(client) : db.rawQuery;
  await exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(120) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.sql$/i.test(f))
    .sort();

  const appliedRes = await exec('SELECT version FROM schema_migrations');
  const applied = new Set(appliedRes.rows.map((r) => r.version));

  const newlyApplied = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    await exec(sql);
    await exec('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
    newlyApplied.push(file);
  }
  return { totalFiles: files.length, newlyApplied, allFiles: files };
}

if (require.main === module) {
  runMigrations()
    .then((r) => {
      console.log(`Migrasi selesai. Total berkas: ${r.totalFiles}, baru diterapkan: ${r.newlyApplied.length ? r.newlyApplied.join(', ') : '(sudah terbaru)'}`);
      return db.pool.end();
    })
    .catch((err) => {
      console.error('Migrasi gagal:', err);
      process.exit(1);
    });
}

module.exports = { runMigrations };
