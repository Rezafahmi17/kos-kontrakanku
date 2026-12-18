/**
 * Uji penerimaan Fitur 30 (CRUD + cari + paginasi), Fitur 31 (Hapus lembut & pulihkan),
 * Fitur 32 (Riwayat 3 versi & pulihkan versi lama), Fitur 33 (Impor massal CSV + validasi per baris + idempoten),
 * Fitur 93 (Kurs berlaku per tanggal & tolak tumpang tindih), Fitur 94 (Pohon wilayah rekursif & tolak siklus),
 * dan Fitur 95 (Penggabungan data ganda + pemindahan FK + arsip).
 */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const app = require('../src/app');
const db = require('../src/config/db');
const { runMigrations } = require('./migrate');

async function reqJson(baseUrl, pathname, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function loginDirect(baseUrl, email, password) {
  const r = await reqJson(baseUrl, '/api/auth/login', { method: 'POST', body: { email, password } });
  if (r.data.requires_2fa && r.data.dev_otp) {
    const v = await reqJson(baseUrl, '/api/auth/verify-2fa', {
      method: 'POST',
      body: { challenge_id: r.data.challenge_id, otp: r.data.dev_otp },
    });
    assert.strictEqual(v.status, 200);
    return v.data;
  }
  assert.strictEqual(r.status, 200, `Login gagal (${r.status}): ${r.data.message}`);
  return r.data;
}

async function main() {
  // 1. Jalankan migrasi 001..005 pada Neon + perbarui GRANT peran DB
  const mig = await runMigrations();
  const rolesSql = fs.readFileSync(path.join(__dirname, '../sql/db-roles-least-privilege.sql'), 'utf8');
  await db.rawQuery(rolesSql);
  console.log(`MIGRASI OK (${mig.totalFiles} berkas, baru: ${mig.newlyApplied.join(', ') || 'tidak ada'})`);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const ts = Date.now();
  const cleanupPropIds = [];
  const cleanupLocIds = [];
  const cleanupRateIds = [];
  const cleanupArchIds = [];

  try {
    const adminAuth = await loginDirect(
      baseUrl,
      process.env.SUPERADMIN_EMAIL || 'admin@simkos.com',
      process.env.SUPERADMIN_PASSWORD || 'admin123'
    );
    const token = adminAuth.token;

    // =========================================================================
    // FITUR 30: CRUD + Cari + Paginasi + Pesan kesalahan jelas
    // =========================================================================
    const badCreate = await reqJson(baseUrl, '/api/master/properties', {
      method: 'POST',
      token,
      body: { name: '', type: 'kos', address: '' },
    });
    assert.strictEqual(badCreate.status, 400);

    const c1 = await reqJson(baseUrl, '/api/master/properties', {
      method: 'POST',
      token,
      body: { name: `Kos Uji Awal ${ts}`, type: 'kos', address: 'Jl. Uji No. 1', city: 'Bandung' },
    });
    assert.strictEqual(c1.status, 201);
    const propId = c1.data.id;
    cleanupPropIds.push(propId);

    const searchRes = await reqJson(baseUrl, `/api/master/properties?q=${encodeURIComponent(`Kos Uji Awal ${ts}`)}&page=1&limit=2`, { token });
    assert.strictEqual(searchRes.status, 200);
    assert.strictEqual(searchRes.data.items.length, 1);
    assert.strictEqual(searchRes.data.page, 1);
    assert.strictEqual(searchRes.data.limit, 2);
    console.log('FITUR 30 PASSED: tambah, cari, paginasi, dan pesan validasi (400) berjalan normal.');

    // =========================================================================
    // FITUR 32: 3 kali perubahan -> 3 versi lama tercatat, lalu pulihkan versi 1
    // =========================================================================
    for (let i = 1; i <= 3; i += 1) {
      const upd = await reqJson(baseUrl, `/api/master/properties/${propId}`, {
        method: 'PUT',
        token,
        body: { name: `Kos Uji Revisi ${i} ${ts}`, type: 'kos', address: `Jl. Revisi ${i}`, city: 'Bandung', change_note: `Edit ke-${i}` },
      });
      assert.strictEqual(upd.status, 200);
    }
    const verList = await reqJson(baseUrl, `/api/master/properties/${propId}/versions`, { token });
    assert.strictEqual(verList.data.length, 3, 'Setelah 3 perubahan harus ada 3 versi lama');

    const restoreV1 = await reqJson(baseUrl, `/api/master/properties/${propId}/versions/1/restore`, { method: 'POST', token });
    assert.strictEqual(restoreV1.status, 200);
    const [afterV1] = await db.query('SELECT name FROM properties WHERE id=?', [propId]);
    assert.strictEqual(afterV1[0].name, `Kos Uji Awal ${ts}`, 'Nilai aktif harus kembali ke versi #1');
    console.log('FITUR 32 PASSED: 3 versi lama tercatat lengkap & versi #1 berhasil dipulihkan menjadi data aktif.');

    // =========================================================================
    // FITUR 31: Hapus lembut (tidak tampil tapi tetap ada di DB) & pulihkan
    // =========================================================================
    const delRes = await reqJson(baseUrl, `/api/master/properties/${propId}`, { method: 'DELETE', token });
    assert.strictEqual(delRes.status, 200);

    const hiddenCheck = await reqJson(baseUrl, `/api/master/properties?q=${encodeURIComponent(`Kos Uji Awal ${ts}`)}`, { token });
    assert.strictEqual(hiddenCheck.data.items.length, 0, 'Data terhapus lembut tidak boleh tampil di daftar normal');

    const [stillInDb] = await db.query('SELECT id, deleted_at FROM properties WHERE id=?', [propId]);
    assert.ok(stillInDb.length === 1 && stillInDb[0].deleted_at !== null, 'Data terhapus lembut harus masih ada di DB');

    const restoreRes = await reqJson(baseUrl, `/api/master/properties/${propId}/restore`, { method: 'POST', token });
    assert.strictEqual(restoreRes.status, 200);
    const visibleAgain = await reqJson(baseUrl, `/api/master/properties?q=${encodeURIComponent(`Kos Uji Awal ${ts}`)}`, { token });
    assert.strictEqual(visibleAgain.data.items.length, 1, 'Setelah dipulihkan data harus tampil kembali');
    console.log('FITUR 31 PASSED: hapus lembut sembunyikan data tanpa hapus DB, dan berhasil dipulihkan.');

    // =========================================================================
    // FITUR 33: Impor massal CSV campuran (benar + salah) & impor ulang tidak gandakan data
    // =========================================================================
    const csvPayload = [
      'import_code,name,type,address,city',
      `IC-${ts}-1,Kos Impor A ${ts},kos,Jl. Impor 1,Bandung`,
      `IC-${ts}-BAD,Kos Salah Tipe,tipe_ngawur,Jl. Impor 2,Bandung`,
      `IC-${ts}-2,Kontrakan Impor B ${ts},kontrakan,Jl. Impor 3,Jakarta`,
      `IC-${ts}-NOADDR,Kos Tanpa Alamat,kos,,Bandung`,
    ].join('\n');

    const imp1 = await reqJson(baseUrl, '/api/master/properties/import', {
      method: 'POST',
      token,
      body: { csv: csvPayload },
    });
    assert.strictEqual(imp1.status, 200);
    assert.strictEqual(imp1.data.inserted, 2);
    assert.strictEqual(imp1.data.failed, 2);
    assert.strictEqual(imp1.data.errors.length, 2);
    cleanupPropIds.push(...imp1.data.created_ids);

    // Impor ulang berkas yang sama -> 0 inserted, 2 skipped_duplicates!
    const imp2 = await reqJson(baseUrl, '/api/master/properties/import', {
      method: 'POST',
      token,
      body: { csv: csvPayload },
    });
    assert.strictEqual(imp2.status, 200);
    assert.strictEqual(imp2.data.inserted, 0);
    assert.strictEqual(imp2.data.skipped_duplicates, 2);
    console.log(`FITUR 33 PASSED: impor1 (masuk=${imp1.data.inserted}, gagal=${imp1.data.failed}), impor ulang (masuk=${imp2.data.inserted}, duplikat=${imp2.data.skipped_duplicates}).`);

    // =========================================================================
    // FITUR 93: Kurs berlaku per tanggal transaksi & tolak tumpang tindih periode
    // =========================================================================
    const c2025 = await reqJson(baseUrl, '/api/master/rates/convert?amount=100&from=USD&to=IDR&date=2025-06-15', { token });
    const c2026 = await reqJson(baseUrl, '/api/master/rates/convert?amount=100&from=USD&to=IDR&date=2026-06-15', { token });
    assert.strictEqual(c2025.status, 200);
    assert.strictEqual(c2026.status, 200);
    assert.strictEqual(c2025.data.converted, 1550000);
    assert.strictEqual(c2026.data.converted, 1620000);

    // Uji tambah kurs tumpang tindih pada pasangan USD->IDR -> ditolak 409!
    const overlapRate = await reqJson(baseUrl, '/api/master/rates', {
      method: 'POST',
      token,
      body: { from_code: 'USD', to_code: 'IDR', rate: 15800, valid_from: '2025-07-01', valid_to: '2025-10-01' },
    });
    assert.strictEqual(overlapRate.status, 409, 'Kurs tumpang tindih harus ditolak 409');
    console.log(`FITUR 93 PASSED: 2025=${c2025.data.converted}, 2026=${c2026.data.converted}, overlap ditolak (${overlapRate.status}).`);

    // =========================================================================
    // FITUR 94: Data wilayah bertingkat (CTE rekursif) & penolakan siklus
    // =========================================================================
    const locA = await reqJson(baseUrl, '/api/master/locations', {
      method: 'POST',
      token,
      body: { code: `uji_a_${ts}`, name: 'Wilayah A', level_type: 'provinsi' },
    });
    const locB = await reqJson(baseUrl, '/api/master/locations', {
      method: 'POST',
      token,
      body: { code: `uji_b_${ts}`, name: 'Wilayah B', level_type: 'kota', parent_id: locA.data.id },
    });
    const locC = await reqJson(baseUrl, '/api/master/locations', {
      method: 'POST',
      token,
      body: { code: `uji_c_${ts}`, name: 'Wilayah C', level_type: 'kecamatan', parent_id: locB.data.id },
    });
    cleanupLocIds.push(locC.data.id, locB.data.id, locA.data.id);

    const tree = await reqJson(baseUrl, `/api/master/locations/tree?root_id=${locA.data.id}`, { token });
    assert.strictEqual(tree.status, 200);
    assert.strictEqual(tree.data.length, 3, 'Satu kueri CTE harus mengembalikan A + turunan B dan C');

    // Uji siklus: jadikan A anak dari C (A -> B -> C -> A) -> ditolak 400!
    const cycleRes = await reqJson(baseUrl, `/api/master/locations/${locA.data.id}/parent`, {
      method: 'PUT',
      token,
      body: { parent_id: locC.data.id },
    });
    assert.strictEqual(cycleRes.status, 400, 'Siklus hierarki harus ditolak 400');
    console.log(`FITUR 94 PASSED: CTE rekursif kembalikan ${tree.data.length} tingkat, siklus A->C ditolak (${cycleRes.status}).`);

    // =========================================================================
    // FITUR 95: Penggabungan data ganda + pemindahan seluruh FK + arsip
    // =========================================================================
    const dupA = await reqJson(baseUrl, '/api/master/properties', {
      method: 'POST',
      token,
      body: { name: `Kos Kembar ${ts}`, type: 'kos', address: 'Jl. Kembar 9', city: 'Bandung' },
    });
    const dupB = await reqJson(baseUrl, '/api/master/properties', {
      method: 'POST',
      token,
      body: { name: `Kos Kembar ${ts}`, type: 'kos', address: 'Jl. Kembar 9', city: 'Bandung' },
    });
    cleanupPropIds.push(dupA.data.id, dupB.data.id);

    // Tambah kamar dan fasilitas pada dupB (source) agar terbukti dipindahkan ke dupA (target)
    await db.query("INSERT INTO rooms (property_id, name, price) VALUES (?, 'Kamar Pindahan', 800000)", [dupB.data.id]);
    await db.query("INSERT INTO property_facilities (property_id, name) VALUES (?, 'WiFi Kencang')", [dupB.data.id]);

    const dupsFound = await reqJson(baseUrl, '/api/master/properties/duplicates', { token });
    assert.ok(dupsFound.data.some((d) => d.id_a === dupA.data.id && d.id_b === dupB.data.id), 'Kandidat ganda harus terdeteksi');

    const mergeRes = await reqJson(baseUrl, '/api/master/properties/merge', {
      method: 'POST',
      token,
      body: { source_id: dupB.data.id, target_id: dupA.data.id, note: 'Gabung uji otomatis' },
    });
    assert.strictEqual(mergeRes.status, 200);
    assert.strictEqual(mergeRes.data.moved_counts.rooms, 1);
    assert.strictEqual(mergeRes.data.moved_counts.facilities, 1);
    cleanupArchIds.push(mergeRes.data.archive_id);

    const [oldRefs] = await db.query('SELECT COUNT(*)::int AS c FROM rooms WHERE property_id=?', [dupB.data.id]);
    const [newRefs] = await db.query('SELECT COUNT(*)::int AS c FROM rooms WHERE property_id=?', [dupA.data.id]);
    assert.strictEqual(oldRefs[0].c, 0, 'Tidak boleh ada rujukan tersisa ke data lama');
    assert.strictEqual(newRefs[0].c, 1, 'Rujukan kamar harus pindah ke data tujuan');
    console.log(`FITUR 95 PASSED: duplikat digabung (#${dupB.data.id} -> #${dupA.data.id}), rujukan lama=0, arsip #${mergeRes.data.archive_id} tersimpan.`);
  } finally {
    if (cleanupPropIds.length) {
      await db.rawQuery('DELETE FROM properties WHERE id = ANY($1::int[])', [cleanupPropIds]).catch(() => {});
    }
    for (const lid of cleanupLocIds) {
      await db.query('DELETE FROM locations WHERE id=?', [lid]).catch(() => {});
    }
    if (cleanupRateIds.length) {
      await db.rawQuery('DELETE FROM exchange_rates WHERE id = ANY($1::int[])', [cleanupRateIds]).catch(() => {});
    }
    if (cleanupArchIds.length) {
      await db.rawQuery('DELETE FROM merged_data_archives WHERE id = ANY($1::int[])', [cleanupArchIds]).catch(() => {});
    }
    server.close();
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
