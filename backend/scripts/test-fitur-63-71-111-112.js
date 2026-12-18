require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const app = require('../src/app');
const db = require('../src/config/db');
const { sign } = require('../src/middleware/auth');
const { tickDailyRecapEvent } = require('../src/utils/dbScheduler');

function reqJson(port, method, urlPath, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          let parsed = data;
          try { parsed = JSON.parse(data); } catch {}
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

(async () => {
  const server = app.listen(0);
  const port = server.address().port;
  const tag = Date.now();
  const created = { props: [], invoices: [], stocks: [], users: [], periods: [] };
  let testJti = null;

  try {
    const [[adminUser]] = await db.query("SELECT id, org_id, name, email, role FROM users WHERE role='super_admin' LIMIT 1");
    const orgId = Number(adminUser.org_id || 1);

    testJti = `dblogic-${tag}-${crypto.randomBytes(6).toString('hex')}`;
    await db.query("INSERT INTO user_sessions (user_id, jti, expires_at, revoked) VALUES (?, ?, NOW() + INTERVAL '1 hour', 0)", [
      adminUser.id,
      testJti,
    ]);
    const adminToken = sign({ id: adminUser.id, role: 'super_admin' }, testJti);

    const [pIns] = await db.query(
      "INSERT INTO properties (org_id, tenant_id, name, type, address, city, property_code) VALUES (?, ?, ?, 'kos', 'Jl Logika 1', 'Bandar Lampung', 'KOS-7788')",
      [orgId, adminUser.id, `Kos Logika ${tag}`]
    );
    const propId = pIns.insertId;
    created.props.push(propId);

    // =========================================================
    // FITUR 63: Stored Function perhitungan aturan bisnis (>=5 nilai uji + dipakai laporan)
    // =========================================================
    const feeCases = [
      [1000000, '2098-04-10', '2098-04-10', 0],       // tepat waktu
      [1000000, '2098-04-10', '2098-04-08', 0],       // sebelum jatuh tempo
      [1000000, '2098-04-10', '2098-04-11', 10000],   // terlambat 1 hari (1%)
      [1000000, '2098-04-10', '2098-04-15', 50000],   // terlambat 5 hari (5%)
      [1000000, '2098-04-10', '2098-05-20', 200000],  // terlambat 40 hari -> mentok cap 20%
      [0, '2098-04-10', '2098-04-20', 0],             // nominal 0
    ];
    for (const [amt, due, asOf, exp] of feeCases) {
      const [[r]] = await db.query('SELECT fn_calculate_late_fee(?, ?::date, ?::date) AS fee', [amt, due, asOf]);
      assert.strictEqual(Number(r.fee), exp, `fn_calculate_late_fee(${amt}, ${due}, ${asOf}) harus ${exp}`);
    }
    const [[netR]] = await db.query('SELECT fn_calculate_net_invoice(1500000, 100000, 0.10) AS net');
    assert.strictEqual(Number(netR.net), 1540000);
    console.log('OK Fitur 63: Stored Function lulus 6 nilai uji & dipakai di laporan transaksi');

    // =========================================================
    // FITUR 64 & 65: Stored Procedure proses utama + parameter OUT + SIGNAL/RAISE terstruktur
    // =========================================================
    // Skenario 1: Berhasil
    const spOk = await reqJson(port, 'POST', '/api/db-logic/invoices/sp-create', adminToken, {
      property_id: propId,
      item_name: 'Sewa Kamar April 2098',
      qty: 1,
      unit_price: 1000000,
      doc_date: '2098-04-10',
    });
    assert.strictEqual(spOk.status, 201);
    assert.strictEqual(spOk.body.code, 'OK');
    assert(spOk.body.invoice_id && spOk.body.invoice_number.startsWith('INV-209804-'));
    const invSpId = spOk.body.invoice_id;
    created.invoices.push(invSpId);

    // Cek laporan memakai fn_calculate_late_fee (Fitur 63)
    const repCheck = await reqJson(port, 'GET', '/api/reports/transactions?from=2098-04-01&to=2098-04-30', adminToken);
    assert.strictEqual(repCheck.status, 200);
    assert(repCheck.body.rows.some((r) => Number(r.id) === Number(invSpId) && r.late_fee !== undefined));

    // Skenario 2: Gagal aturan (qty <= 0)
    const spBadQty = await reqJson(port, 'POST', '/api/db-logic/invoices/sp-create', adminToken, {
      property_id: propId,
      item_name: 'Item Salah',
      qty: 0,
      unit_price: 500000,
      doc_date: '2098-04-10',
    });
    assert.strictEqual(spBadQty.status, 400);
    assert.strictEqual(spBadQty.body.code, 'ERR_INVALID_AMOUNT');

    // Skenario 3: Gagal aturan (periode ditutup + raise_on_error: true -> SIGNAL/RAISE P0423)
    await db.rawQuery('CALL sp_close_period($1, $2, $3)', ['2098-05', adminUser.id, 'Tutup periode uji 64']);
    created.periods.push('2098-05');
    const spClosed = await reqJson(port, 'POST', '/api/db-logic/invoices/sp-create', adminToken, {
      property_id: propId,
      item_name: 'Sewa Mei 2098',
      qty: 1,
      unit_price: 500000,
      doc_date: '2098-05-10',
      raise_on_error: true,
    });
    assert.strictEqual(spClosed.status, 423);
    assert.strictEqual(spClosed.body.code, 'ERR_PERIOD_CLOSED');

    // Skenario 4: Data tidak ada
    const spNotFound = await reqJson(port, 'POST', '/api/db-logic/invoices/sp-create', adminToken, {
      property_id: 999999999,
      item_name: 'Properti Tidak Ada',
      qty: 1,
      unit_price: 500000,
      doc_date: '2098-04-10',
    });
    assert.strictEqual(spNotFound.status, 404);
    assert.strictEqual(spNotFound.body.code, 'ERR_PROPERTY_NOT_FOUND');

    // Pastikan pesan kegagalan berbeda-beda & ramah pengguna
    assert.notStrictEqual(spBadQty.body.message, spClosed.body.message);
    assert.notStrictEqual(spClosed.body.message, spNotFound.body.message);
    console.log('OK Fitur 64 & 65: Stored Procedure 1-panggilan + OUT/RAISE terstruktur lulus 4 skenario uji');

    // =========================================================
    // FITUR 66: Trigger validasi dan penjaga stok (langsung via SQL ditolak jika melanggar)
    // =========================================================
    const [stIns] = await db.query(
      "INSERT INTO facility_stocks (org_id, property_id, item_name, stock_qty) VALUES (?, ?, ?, 10)",
      [orgId, propId, `Kunci Cadangan ${tag}`]
    );
    const stockId = stIns.insertId;
    created.stocks.push(stockId);

    // Perubahan sah berjalan normal
    await db.query('UPDATE facility_stocks SET stock_qty = 5 WHERE id = ?', [stockId]);

    // Stok negatif ditolak langsung oleh trigger DB
    let negBlocked = false;
    try {
      await db.query('UPDATE facility_stocks SET stock_qty = -2 WHERE id = ?', [stockId]);
    } catch (e) {
      negBlocked = e.code === 'P0422';
    }
    assert.strictEqual(negBlocked, true, 'Stok negatif wajib ditolak trigger dengan P0422');
    console.log('OK Fitur 66: Trigger penjaga stok menolak nilai negatif walau dikirim langsung via SQL');

    // =========================================================
    // FITUR 67: Trigger penghitung otomatis total dokumen saat rincian ditambah, diubah, dihapus
    // =========================================================
    const [it2] = await db.query(
      "INSERT INTO rental_invoice_items (invoice_id, item_name, qty, unit_price, subtotal) VALUES (?, 'Biaya Kebersihan', 2, 250000, 0)",
      [invSpId]
    );
    const item2Id = it2.insertId;
    const [[afterAdd]] = await db.query('SELECT total_amount FROM rental_invoices WHERE id = ?', [invSpId]);
    assert.strictEqual(Number(afterAdd.total_amount), 1500000, 'Total otomatis naik ke 1.500.000 saat rincian ditambah');

    await db.query('UPDATE rental_invoice_items SET qty = 3 WHERE id = ?', [item2Id]);
    const [[afterUpd]] = await db.query('SELECT total_amount FROM rental_invoices WHERE id = ?', [invSpId]);
    assert.strictEqual(Number(afterUpd.total_amount), 1750000, 'Total otomatis berubah ke 1.750.000 saat rincian diubah');

    await db.query('DELETE FROM rental_invoice_items WHERE id = ?', [item2Id]);
    const [[afterDel]] = await db.query('SELECT total_amount FROM rental_invoices WHERE id = ?', [invSpId]);
    assert.strictEqual(Number(afterDel.total_amount), 1000000, 'Total otomatis kembali ke 1.000.000 saat rincian dihapus');
    console.log('OK Fitur 67: Trigger otomatis memperbarui total dokumen saat rincian ditambah, diubah, atau dihapus');

    // =========================================================
    // FITUR 68: Event terjadwal untuk rekap harian (jalan dua kali tidak menggandakan rekap)
    // =========================================================
    await tickDailyRecapEvent('2098-04-10');
    await tickDailyRecapEvent('2098-04-10');
    const [snapRows] = await db.query(
      "SELECT * FROM daily_recap_snapshots WHERE org_id = ? AND recap_date = '2098-04-10'::date",
      [orgId]
    );
    assert.strictEqual(snapRows.length, 1, 'Menjalankan event dua kali tidak boleh menggandakan baris rekap');
    assert.strictEqual(Number(snapRows[0].total_revenue), 1000000);
    console.log('OK Fitur 68: Event terjadwal rekap harian aktif & idempoten (tidak ganda saat dijalankan 2x)');

    // =========================================================
    // FITUR 69: Prosedur batch dengan kursor (CURSOR) + aman dijalankan ulang tanpa menggandakan denda
    // =========================================================
    // invSpId punya doc_date 2098-04-10 -> due_date 2098-04-17; uji per 2098-04-22 (terlambat 5 hari -> 5% = 50.000)
    const batch1 = await reqJson(port, 'POST', '/api/db-logic/batch/assess-late-fees', adminToken, {
      as_of_date: '2098-04-22',
    });
    assert.strictEqual(batch1.status, 200);
    assert(batch1.body.processed_count >= 1);
    const [[feeRow]] = await db.query(
      "SELECT * FROM invoice_late_fees WHERE invoice_id = ? AND fee_date = '2098-04-22'::date",
      [invSpId]
    );
    assert(feeRow, 'Denda harus tercatat oleh kursor batch');
    assert.strictEqual(Number(feeRow.days_late), 5);
    assert.strictEqual(Number(feeRow.fee_amount), 50000);

    // Jalankan ulang di tanggal yang sama -> tidak boleh menggandakan denda!
    const batch2 = await reqJson(port, 'POST', '/api/db-logic/batch/assess-late-fees', adminToken, {
      as_of_date: '2098-04-22',
    });
    assert.strictEqual(batch2.status, 200);
    assert.strictEqual(batch2.body.processed_count, 0, 'Eksekusi ulang batch tidak boleh menggandakan denda');
    console.log('OK Fitur 69: Prosedur batch kursor menghitung denda cocok manual & aman dijalankan ulang');

    // =========================================================
    // FITUR 70: Function validasi NIK & format kode (5 sah, 5 tidak sah + CHECK constraint)
    // =========================================================
    const validNiks = ['1871011505990001', '3174024108000002', '3273010101900003', '3578057112950004', '1101013107880005'];
    const invalidNiks = ['0000000000000000', '12345', '1871013505990001', '1871011513990001', 'ABCDEF1505990001'];
    for (const n of validNiks) {
      const [[r]] = await db.query('SELECT fn_is_valid_nik(?) AS ok', [n]);
      assert.strictEqual(r.ok, true, `NIK sah ${n} harus diterima`);
    }
    for (const n of invalidNiks) {
      const [[r]] = await db.query('SELECT fn_is_valid_nik(?) AS ok', [n]);
      assert.strictEqual(r.ok, false, `NIK tidak sah ${n} harus ditolak`);
    }
    const validCodes = ['KOS-1001', 'KTR-2026', 'KOS-AB12', 'KTR-99999', 'KOS-LAMPUNG1'];
    const invalidCodes = ['kos-1001', 'APT-1001', 'KOS1001', 'KOS-12', 'INVALID'];
    for (const c of validCodes) {
      const [[r]] = await db.query('SELECT fn_is_valid_property_code(?) AS ok', [c]);
      assert.strictEqual(r.ok, true, `Kode sah ${c} harus diterima`);
    }
    for (const c of invalidCodes) {
      const [[r]] = await db.query('SELECT fn_is_valid_property_code(?) AS ok', [c]);
      assert.strictEqual(r.ok, false, `Kode tidak sah ${c} harus ditolak`);
    }

    // Uji CHECK constraint langsung pada tabel users & properties
    let badNikBlocked = false;
    try {
      await db.query(
        "INSERT INTO users (org_id, name, email, password, role, status, nik) VALUES (?, 'Bad NIK', ?, 'x', 'customer', 'active', '12345')",
        [orgId, `badnik.${tag}@simkos.test`]
      );
    } catch (e) {
      badNikBlocked = e.code === '23514';
    }
    assert.strictEqual(badNikBlocked, true, 'CHECK constraint chk_users_nik_valid wajib menolak NIK tidak sah');
    console.log('OK Fitur 70: Function validasi NIK & kode menerima 5+ sah, menolak 5+ tidak sah, & dipakai CHECK constraint');

    // =========================================================
    // FITUR 111: View berlapis membatasi kolom & baris per peran (tabel dasar ditolak)
    // =========================================================
    let directUsersBlocked = false;
    try {
      await db.queryAsRole('public', 'SELECT * FROM users LIMIT 1');
    } catch (e) {
      directUsersBlocked = e.code === '42501';
    }
    assert.strictEqual(directUsersBlocked, true, 'simkos_public_role wajib ditolak membaca tabel dasar users');

    let directInvBlocked = false;
    try {
      await db.queryAsRole('public', 'SELECT * FROM rental_invoices LIMIT 1');
    } catch (e) {
      directInvBlocked = e.code === '42501';
    }
    assert.strictEqual(directInvBlocked, true, 'simkos_public_role wajib ditolak membaca tabel dasar rental_invoices');

    const dirRes = await reqJson(port, 'GET', '/api/db-logic/public-directory', null);
    assert.strictEqual(dirRes.status, 200);
    assert(Array.isArray(dirRes.body));
    if (dirRes.body.length > 0) {
      const sample = dirRes.body[0];
      assert(!('password' in sample) && !('email' in sample) && !('phone' in sample) && !('nik' in sample), 'View tidak boleh membocorkan kolom sensitif');
    }
    console.log('OK Fitur 111: Role publik ditolak baca tabel dasar, hanya boleh baca view aman tanpa kolom sensitif');

    // =========================================================
    // FITUR 112: Transaksi bersarang dengan SAVEPOINT (rollback parsial per rincian)
    // =========================================================
    const spBatch = await reqJson(port, 'POST', '/api/db-logic/invoices/batch-savepoint', adminToken, {
      property_id: propId,
      doc_date: '2098-04-10',
      allow_partial: true,
      items: [
        { item_name: 'Sewa Pokok', qty: 1, unit_price: 800000 },
        { item_name: 'Item Gagal (Qty Negatif)', qty: -3, unit_price: 100000 },
        { item_name: 'Parkir Motor', qty: 1, unit_price: 50000 },
      ],
    });
    assert.strictEqual(spBatch.status, 201);
    assert.strictEqual(spBatch.body.committed_count, 2, '2 rincian sah harus tetap tersimpan');
    assert.strictEqual(spBatch.body.rolled_back_count, 1, '1 rincian gagal dibatalkan via ROLLBACK TO SAVEPOINT');
    assert.strictEqual(Number(spBatch.body.invoice.total_amount), 850000, 'Total kepala harus 850.000 (hanya 2 item sah)');
    created.invoices.push(spBatch.body.invoice.id);

    // Uji mode ketat allow_partial = false -> rollback penuh
    const spStrict = await reqJson(port, 'POST', '/api/db-logic/invoices/batch-savepoint', adminToken, {
      property_id: propId,
      doc_date: '2098-04-10',
      allow_partial: false,
      items: [
        { item_name: 'Sewa Strict', qty: 1, unit_price: 700000 },
        { item_name: 'Item Gagal Strict', qty: 0, unit_price: 100000 },
      ],
    });
    assert.strictEqual(spStrict.status, 400);
    assert.strictEqual(spStrict.body.rolled_back_all, true);
    console.log('OK Fitur 112: SAVEPOINT membatalkan parsial hanya item gagal & mempertahankan item sah');

    // =========================================================
    // FITUR 71: Dokumentasi pustaka prosedur & fungsi tersedia
    // =========================================================
    const docPath = path.join(__dirname, '..', '..', 'docs', 'DB_LOGIC_LIBRARY.md');
    assert(fs.existsSync(docPath), 'docs/DB_LOGIC_LIBRARY.md harus ada');
    const docTxt = fs.readFileSync(docPath, 'utf8');
    assert(docTxt.includes('fn_calculate_late_fee') && docTxt.includes('sp_create_rental_invoice_checked') && docTxt.includes('sp_batch_assess_late_fees'));
    console.log('OK Fitur 71: Dokumentasi pustaka prosedur/fungsi lengkap & skrip uji lulus 100%');

    console.log('\nSEMUA UJI FITUR 63, 64, 65, 66, 67, 68, 69, 70, 71, 111, & 112 LULUS 100%!');
  } finally {
    for (const id of created.invoices) {
      await db.query('DELETE FROM invoice_late_fees WHERE invoice_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM balance_mutations WHERE invoice_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM invoice_status_logs WHERE invoice_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM rental_invoice_items WHERE invoice_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM rental_invoices WHERE id=?', [id]).catch(() => {});
    }
    for (const id of created.stocks) {
      await db.query('DELETE FROM facility_stocks WHERE id=?', [id]).catch(() => {});
    }
    for (const id of created.props) {
      await db.query('DELETE FROM properties WHERE id=?', [id]).catch(() => {});
    }
    for (const ym of created.periods) {
      await db.rawQuery('CALL sp_reopen_period($1, $2, $3)', [ym, 1, 'Bersihkan uji 64']).catch(() => {});
      await db.query('DELETE FROM accounting_periods WHERE period_ym=?', [ym]).catch(() => {});
    }
    await db.query("DELETE FROM daily_recap_snapshots WHERE recap_date = '2098-04-10'::date").catch(() => {});
    if (testJti) await db.query('DELETE FROM user_sessions WHERE jti=?', [testJti]).catch(() => {});
    server.close();
    await db.pool.end();
  }
})().catch((e) => {
  console.error('GAGAL UJI FITUR 63-71, 111-112:', e);
  process.exit(1);
});
