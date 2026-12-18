/**
 * Fitur 161: Skrip pemasangan sekali jalan (idempoten)
 * Membangun skema, menjalankan seluruh migrasi bernomor 001..017, menyemai RBAC & akun Super Admin awal.
 * Aman dijalankan berulang (2x atau lebih) tanpa merusak data.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('../src/config/db');
const { seedRbac } = require('../src/utils/rbac');
const { runMigrations } = require('./migrate');

async function runSetupOnce() {
  const t0 = Date.now();
  console.log('[1/4] Memastikan skema dasar PostgreSQL tersedia...');
  const pgSchemaPath = path.join(__dirname, '..', 'schema.pg.sql');
  if (fs.existsSync(pgSchemaPath)) {
    const schemaSql = fs.readFileSync(pgSchemaPath, 'utf8');
    await db.rawQuery(schemaSql);
  } else {
    console.log('Menggunakan migrasi bernomor PostgreSQL (001..017).');
  }

  console.log('[2/4] Menjalankan seluruh migrasi bernomor versi...');
  await runMigrations();

  console.log('[3/4] Menyemai organisasi, peran, & izin dasar RBAC...');
  await seedRbac();

  console.log('[4/4] Memastikan akun Super Admin awal tersedia...');
  const adminEmail = process.env.DEFAULT_ADMIN_EMAIL || 'admin@simkos.id';
  const adminPass = process.env.DEFAULT_ADMIN_PASSWORD || 'AdminSimkos#2026';
  const [exists] = await db.query('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1', [adminEmail]);
  if (!exists.length) {
    const hash = await bcrypt.hash(adminPass, 10);
    await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (1, 'Super Admin SIMKOS', ?, ?, 'super_admin', 'active')",
      [adminEmail, hash]
    );
    console.log(`Akun pengelola awal dibuat: ${adminEmail}`);
  } else {
    console.log(`Akun pengelola awal sudah ada (id=${exists[0].id}), tidak ditimpa.`);
  }

  const [[tblCnt]] = await db.query(
    "SELECT COUNT(*)::int AS c FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
  );
  console.log(`OK Pemasangan selesai dalam ${Date.now() - t0} ms. Total tabel aktif: ${tblCnt.c}`);
  return { tables: tblCnt.c };
}

if (require.main === module) {
  runSetupOnce()
    .then(() => db.pool.end())
    .catch((e) => {
      console.error('Setup gagal:', e);
      process.exit(1);
    });
}

module.exports = { runSetupOnce };
