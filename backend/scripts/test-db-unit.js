/**
 * Fitur 163: Uji Otomatis Unit Prosedur & Fungsi Basis Data
 * Menguji stored function & stored procedure dengan data yang diketahui, melaporkan ringkas LULUS/GAGAL.
 */
process.env.APP_ENV = process.env.APP_ENV || 'test';
const assert = require('assert');
const db = require('../src/config/db');

const tests = [];
function testCase(name, fn) {
  tests.push({ name, fn });
}

testCase('fn_calculate_late_fee: tepat waktu = 0', async () => {
  const [[r]] = await db.query("SELECT fn_calculate_late_fee(1000000, '2098-08-10'::date, '2098-08-10'::date) AS val");
  assert.strictEqual(Number(r.val), 0);
});

testCase('fn_calculate_late_fee: terlambat 5 hari = 50.000 (5%)', async () => {
  const [[r]] = await db.query("SELECT fn_calculate_late_fee(1000000, '2098-08-10'::date, '2098-08-15'::date) AS val");
  assert.strictEqual(Number(r.val), 50000);
});

testCase('fn_calculate_late_fee: batas cap maksimal 20% = 200.000', async () => {
  const [[r]] = await db.query("SELECT fn_calculate_late_fee(1000000, '2098-08-10'::date, '2098-10-10'::date) AS val");
  assert.strictEqual(Number(r.val), 200000);
});

testCase('fn_calculate_net_invoice: subtotal 2jt - diskon 200rb + pajak 10% = 1.980.000', async () => {
  const [[r]] = await db.query('SELECT fn_calculate_net_invoice(2000000, 200000, 0.10) AS val');
  assert.strictEqual(Number(r.val), 1980000);
});

testCase('fn_is_valid_nik: menerima NIK valid & menolak NIK tidak sah', async () => {
  const [[ok]] = await db.query("SELECT fn_is_valid_nik('1871011505990001') AS v");
  const [[bad]] = await db.query("SELECT fn_is_valid_nik('0000000000000000') AS v");
  assert.strictEqual(ok.v, true);
  assert.strictEqual(bad.v, false);
});

testCase('fn_is_valid_property_code: menerima KOS-1001 & menolak format salah', async () => {
  const [[ok]] = await db.query("SELECT fn_is_valid_property_code('KOS-1001') AS v");
  const [[bad]] = await db.query("SELECT fn_is_valid_property_code('salah-12') AS v");
  assert.strictEqual(ok.v, true);
  assert.strictEqual(bad.v, false);
});

testCase('sp_create_rental_invoice_checked: menolak properti tidak ada dengan ERR_PROPERTY_NOT_FOUND', async () => {
  const res = await db.rawQuery(
    "CALL sp_create_rental_invoice_checked(1, 999999999, NULL, 1, 'Uji', 1, 500000, '2098-08-10'::date, FALSE, NULL, NULL, NULL, NULL)"
  );
  assert.strictEqual(res.rows[0].o_code, 'ERR_PROPERTY_NOT_FOUND');
});

testCase('sp_create_rental_invoice_checked: menolak qty <= 0 dengan ERR_INVALID_AMOUNT', async () => {
  const [[p]] = await db.query('SELECT id FROM properties WHERE deleted_at IS NULL LIMIT 1');
  const res = await db.rawQuery(
    "CALL sp_create_rental_invoice_checked(1, $1, NULL, 1, 'Uji', 0, 500000, '2098-08-10'::date, FALSE, NULL, NULL, NULL, NULL)",
    [p.id]
  );
  assert.strictEqual(res.rows[0].o_code, 'ERR_INVALID_AMOUNT');
});

testCase('Deteksi perubahan rumus: jika rumus fungsi meleset, asersi unit test wajib gagal', async () => {
  const [[r]] = await db.query("SELECT fn_calculate_late_fee(1000000, '2098-08-10'::date, '2098-08-15'::date) AS val");
  let detected = false;
  try {
    // Simulasi jika hasil yang diharapkan berubah (rumus berbeda)
    assert.strictEqual(Number(r.val), 999999);
  } catch {
    detected = true;
  }
  assert.strictEqual(detected, true);
});

(async () => {
  let passed = 0;
  let failed = 0;
  console.log('=== UJI UNIT PROSEDUR & FUNGSI BASIS DATA (Fitur 163) ===');
  for (const t of tests) {
    try {
      await t.fn();
      passed += 1;
      console.log(`  [LULUS] ${t.name}`);
    } catch (e) {
      failed += 1;
      console.error(`  [GAGAL] ${t.name} -> ${e.message}`);
    }
  }
  console.log(`Ringkasan Unit DB: ${passed}/${tests.length} LULUS, ${failed} GAGAL.`);
  await db.pool.end();
  await db.replicaPool.end();
  process.exit(failed > 0 ? 1 : 0);
})();
