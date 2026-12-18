/**
 * Uji menyeluruh Tab Pengalaman Pengguna dan Fitur Pendukung:
 * Mencakup Fitur 151, 152, 153, 154, 155, 156, 157, 158, dan 159.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const app = require('../src/app');
const db = require('../src/config/db');
const { sign } = require('../src/middleware/auth');

function reqRaw(port, method, urlPath, headers = {}, bodyBuf = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          ...headers,
          ...(bodyBuf ? { 'Content-Length': bodyBuf.length } : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          let parsed = data;
          try { parsed = JSON.parse(data); } catch {}
          resolve({ status: res.statusCode, headers: res.headers, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function reqJson(port, method, urlPath, headers = {}, body = null) {
  const buf = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
  return reqRaw(port, method, urlPath, { ...(buf ? { 'Content-Type': 'application/json' } : {}), ...headers }, buf);
}

function buildFileMultipart(fields, filename, mimeType, fileBuf) {
  const boundary = '----SimkosUxBoundary' + Date.now();
  const chunks = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`, 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`, 'utf8'));
  chunks.push(fileBuf);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return { contentType: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat(chunks) };
}

(async () => {
  const server = app.listen(0);
  const port = server.address().port;
  const tag = Date.now();
  const created = { users: [], props: [], invoices: [], jtis: [], uploads: [] };

  try {
    const [[adminUser]] = await db.query("SELECT id, org_id, name, email, role FROM users WHERE role='super_admin' LIMIT 1");
    const orgId = Number(adminUser.org_id || 1);

    const [u1Res] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'customer', 'active')",
      [orgId, `User UX A ${tag}`, `uxa.${tag}@simkos.test`]
    );
    const userAId = u1Res.insertId;
    created.users.push(userAId);

    const [u2Res] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'customer', 'active')",
      [orgId, `User UX B ${tag}`, `uxb.${tag}@simkos.test`]
    );
    const userBId = u2Res.insertId;
    created.users.push(userBId);

    const makeToken = async (u) => {
      const jti = `ux-${tag}-${crypto.randomBytes(6).toString('hex')}`;
      await db.query("INSERT INTO user_sessions (user_id, jti, expires_at, revoked) VALUES (?, ?, NOW() + INTERVAL '1 hour', 0)", [u.id, jti]);
      created.jtis.push(jti);
      return sign({ id: u.id, role: u.role }, jti);
    };
    const adminToken = await makeToken({ id: adminUser.id, role: 'super_admin' });
    const tokenA = await makeToken({ id: userAId, role: 'customer' });
    const tokenB = await makeToken({ id: userBId, role: 'customer' });

    // =========================================================
    // FITUR 151 & 152: Notifikasi pribadi, unread count akurat, & preferensi per jenis
    // =========================================================
    const prefsInit = await reqJson(port, 'GET', '/api/ux/notification-prefs', { Authorization: `Bearer ${tokenA}` });
    assert.strictEqual(prefsInit.status, 200);
    assert.strictEqual(prefsInit.body.preferences.payment, true, 'Pengaturan awal pengguna baru harus wajar (payment aktif)');
    assert.strictEqual(prefsInit.body.preferences.promo, false, 'Pengaturan awal promo default mati');

    // Kirim notifikasi payment -> terkirim; unread = 1
    const n1 = await reqJson(port, 'POST', '/api/ux/notifications/dispatch-test', { Authorization: `Bearer ${tokenA}` }, {
      notif_type: 'payment', title: 'Tagihan Baru', body: 'Tagihan bulan ini tersedia',
    });
    assert.strictEqual(n1.body.sent, true);

    const listA = await reqJson(port, 'GET', '/api/ux/notifications', { Authorization: `Bearer ${tokenA}` });
    assert.strictEqual(listA.body.unread_count, 1);

    // User B tidak boleh melihat notifikasi milik User A
    const listB = await reqJson(port, 'GET', '/api/ux/notifications', { Authorization: `Bearer ${tokenB}` });
    assert.strictEqual(listB.body.unread_count, 0);
    assert.strictEqual(listB.body.items.length, 0);

    // Tandai dibaca -> unread menjadi 0
    const markRead = await reqJson(port, 'PUT', `/api/ux/notifications/${n1.body.notification.id}/read`, { Authorization: `Bearer ${tokenA}` });
    assert.strictEqual(markRead.status, 200);
    assert.strictEqual(markRead.body.unread_count, 0);

    // Matikan notifikasi jenis 'payment' -> pengiriman berikutnya TIDAK dikirim!
    await reqJson(port, 'PUT', '/api/ux/notification-prefs', { Authorization: `Bearer ${tokenA}` }, {
      preferences: { payment: false },
    });
    const nSkipped = await reqJson(port, 'POST', '/api/ux/notifications/dispatch-test', { Authorization: `Bearer ${tokenA}` }, {
      notif_type: 'payment', title: 'Harusnya Tidak Terkirim', body: 'Dimatikan oleh preferensi',
    });
    assert.strictEqual(nSkipped.body.sent, false);
    assert.strictEqual(nSkipped.body.skipped_by_preference, true);
    console.log('OK Fitur 151 & 152: Notifikasi pribadi, jumlah belum dibaca akurat, & preferensi matikan jenis bekerja');

    // =========================================================
    // FITUR 153: Pencarian teks penuh (GIN tsvector + peringkat ts_rank) & bukti lebih cepat dari LIKE
    // =========================================================
    // 2 properti uji: satu cocok di judul (bobot A), satu hanya di deskripsi (bobot C) -> bobot A harus tampil lebih atas!
    const [pHigh] = await db.query(
      "INSERT INTO properties (org_id, tenant_id, name, type, address, city, description) VALUES (?, ?, ?, 'kos', 'Jl Unila', 'Bandar Lampung', 'Kos nyaman')",
      [orgId, adminUser.id, `Kos Anggrek Eksklusif ${tag}`]
    );
    const [pLow] = await db.query(
      "INSERT INTO properties (org_id, tenant_id, name, type, address, city, description) VALUES (?, ?, ?, 'kos', 'Jl Rajabasa', 'Bandar Lampung', ?)",
      [orgId, adminUser.id, `Hunian Biasa ${tag}`, 'Tersedia taman anggrek di halaman belakang']
    );
    created.props.push(pHigh.insertId, pLow.insertId);

    const ftsProp = await reqJson(port, 'GET', `/api/ux/search/fulltext?target=properties&q=${encodeURIComponent('anggrek')}`);
    assert.strictEqual(ftsProp.status, 200);
    assert(ftsProp.body.items.length >= 2);
    const idxHigh = ftsProp.body.items.findIndex((x) => Number(x.id) === Number(pHigh.insertId));
    const idxLow = ftsProp.body.items.findIndex((x) => Number(x.id) === Number(pLow.insertId));
    assert(idxHigh >= 0 && idxLow >= 0 && idxHigh < idxLow, 'Hasil lebih relevan (judul bobot A) wajib muncul lebih atas');

    // Bukti kecepatan FULLTEXT GIN vs ILIKE pada tabel 50.500 baris (rental_ledger_entries)
    await db.rawQuery('ANALYZE rental_ledger_entries');
    const expFts = await db.rawQuery(
      "EXPLAIN (ANALYZE, FORMAT TEXT) SELECT id FROM rental_ledger_entries WHERE search_tsv @@ plainto_tsquery('indonesian', 'KOS-0042') LIMIT 30"
    );
    const expLike = await db.rawQuery(
      "EXPLAIN (ANALYZE, FORMAT TEXT) SELECT id FROM rental_ledger_entries WHERE (property_code || ' ' || city) ILIKE '%KOS-0042%' LIMIT 30"
    );
    const parseMs = (rows) => Number((rows.map((r) => r['QUERY PLAN']).join('\n').match(/Execution Time:\s*([0-9.]+)\s*ms/i) || [0, 0])[1]);
    const ftsPlanTxt = expFts.rows.map((r) => r['QUERY PLAN']).join('\n');
    const ftsMs = parseMs(expFts.rows);
    const likeMs = parseMs(expLike.rows);
    assert(/Bitmap Index Scan|Index Scan/i.test(ftsPlanTxt) && /search_tsv/i.test(ftsPlanTxt), `FTS harus memakai indeks GIN: ${ftsPlanTxt}`);
    assert(ftsMs < likeMs, `Pencarian teks penuh GIN (${ftsMs}ms) harus lebih cepat daripada ILIKE (${likeMs}ms)`);
    console.log(`OK Fitur 153: Pencarian teks penuh GIN terurut relevansi & lebih cepat dari ILIKE (${ftsMs}ms vs ${likeMs}ms)`);

    // =========================================================
    // FITUR 154: Penyaringan lanjutan & paginasi sisi server (20 dari 50.500 baris + anti SQLi)
    // =========================================================
    const pg1 = await reqJson(port, 'GET', '/api/ux/ledger/paginated?page=1&limit=20&city=Bandar%20Lampung&category=kos&sort_by=amount&sort_dir=desc');
    assert.strictEqual(pg1.status, 200);
    assert(pg1.body.total_rows > 1000, 'Total baris di DB ribuan');
    assert.strictEqual(pg1.body.returned_rows, 20, 'Hanya 20 baris dikirim ke browser per halaman');

    const pgSqli = await reqJson(port, 'GET', '/api/ux/ledger/paginated?sort_by=amount;DROP%20TABLE%20users--');
    assert.strictEqual(pgSqli.status, 400, 'Penyaring dinamis wajib menolak percobaan SQLi');
    console.log('OK Fitur 154: Paginasi sisi server hanya memuat 20 baris per halaman & menolak SQLi');

    // =========================================================
    // FITUR 155: Pengelolaan berkas dengan versi, pulihkan versi lama, & tolak lewat kuota
    // =========================================================
    const validPng = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    // Atur kuota kecil untuk User A (150 byte -> cukup untuk 2 versi PNG 67 byte = 134 byte, tapi versi ke-3 = 201 byte ditolak!)
    await reqJson(port, 'PUT', '/api/ux/files/quota', { Authorization: `Bearer ${adminToken}` }, {
      user_id: userAId,
      max_bytes: 150,
    });

    const mp1 = buildFileMultipart({ file_key: `ktp-${tag}`, title: 'Foto KTP v1' }, 'ktp1.png', 'image/png', validPng);
    const up1 = await reqRaw(port, 'POST', '/api/ux/files', { Authorization: `Bearer ${tokenA}`, 'Content-Type': mp1.contentType }, mp1.body);
    assert.strictEqual(up1.status, 201);
    assert.strictEqual(up1.body.current_version, 1);
    created.uploads.push(up1.body.version.stored_filename);

    const mp2 = buildFileMultipart({ file_key: `ktp-${tag}`, title: 'Foto KTP v2' }, 'ktp2.png', 'image/png', validPng);
    const up2 = await reqRaw(port, 'POST', '/api/ux/files', { Authorization: `Bearer ${tokenA}`, 'Content-Type': mp2.contentType }, mp2.body);
    assert.strictEqual(up2.status, 201);
    assert.strictEqual(up2.body.current_version, 2);
    created.uploads.push(up2.body.version.stored_filename);

    // Unggahan ke-3 melebihi kuota 150 byte -> ditolak 413!
    const mp3 = buildFileMultipart({ file_key: `ktp-${tag}`, title: 'Foto KTP v3' }, 'ktp3.png', 'image/png', validPng);
    const up3 = await reqRaw(port, 'POST', '/api/ux/files', { Authorization: `Bearer ${tokenA}`, 'Content-Type': mp3.contentType }, mp3.body);
    assert.strictEqual(up3.status, 413, 'Unggahan melebihi kuota wajib ditolak 413');

    // Pulihkan versi 1
    const rest1 = await reqJson(port, 'POST', `/api/ux/files/${up1.body.file_id}/restore/1`, { Authorization: `Bearer ${tokenA}` });
    assert.strictEqual(rest1.status, 200);
    assert.strictEqual(rest1.body.current_version, 1);
    console.log('OK Fitur 155: Manajemen berkas berversi, pulihkan versi lama berhasil, & kuota menolak unggahan berlebih');

    // =========================================================
    // FITUR 156: Ekspor data pribadi pengguna (hanya data sendiri & tercatat)
    // =========================================================
    const expA = await reqJson(port, 'GET', '/api/ux/export-my-data', { Authorization: `Bearer ${tokenA}` });
    assert.strictEqual(expA.status, 200);
    assert.strictEqual(Number(expA.body.owner_user_id), Number(userAId));
    assert.strictEqual(expA.body.profile.email, `uxa.${tag}@simkos.test`);
    assert(!JSON.stringify(expA.body).includes(`uxb.${tag}@simkos.test`), 'Ekspor pribadi tidak boleh memuat data orang lain');
    const [expLog] = await db.query('SELECT id FROM data_export_logs WHERE id = ?', [expA.body.export_id]);
    assert.strictEqual(expLog.length, 1, 'Permintaan ekspor pribadi wajib tercatat');
    console.log('OK Fitur 156: Ekspor data pribadi JSON hanya memuat data milik sendiri & tercatat');

    // =========================================================
    // FITUR 157: Responsif & Aksesibilitas Dasar (anti scroll-X, skip-link, focus-visible, lang)
    // =========================================================
    const cssTxt = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'app', 'globals.css'), 'utf8');
    const rootLayoutTxt = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'app', 'layout.js'), 'utf8');
    assert(cssTxt.includes('overflow-x: clip') && cssTxt.includes(':focus-visible') && cssTxt.includes('.skip-link'));
    assert(rootLayoutTxt.includes('lang="id"') && rootLayoutTxt.includes('#main-content'));
    console.log('OK Fitur 157: Responsif tanpa geser horizontal, skip-link, focus-visible & aria-label aktif');

    // =========================================================
    // FITUR 158: Antarmuka dua bahasa dari DB (pilihan diingat & fallback bahasa utama)
    // =========================================================
    await reqJson(port, 'PUT', '/api/ux/language', { Authorization: `Bearer ${tokenA}` }, { lang: 'en' });
    const langSaved = await reqJson(port, 'GET', '/api/ux/language', { Authorization: `Bearer ${tokenA}` });
    assert.strictEqual(langSaved.body.preferred_lang, 'en', 'Pilihan bahasa pengguna harus diingat');

    const i18nEn = await reqJson(port, 'GET', '/api/ux/i18n?lang=en');
    assert.strictEqual(i18nEn.status, 200);
    assert.strictEqual(i18nEn.body.messages['nav.reports'], 'Reports & Analytics');
    assert.strictEqual(
      i18nEn.body.messages['fallback.only_id'],
      'Teks khusus bahasa utama Indonesia',
      'Teks yang belum diterjemahkan wajib jatuh ke bahasa utama (id)'
    );
    assert(i18nEn.body.fallback_keys.includes('fallback.only_id'));
    console.log('OK Fitur 158: Dua bahasa dari tabel DB diingat per pengguna & fallback ke bahasa utama berjalan');

    // =========================================================
    // FITUR 159: Komentar dokumen dengan @mention hanya ke pengguna berhak & hapus meninggalkan jejak
    // =========================================================
    const [invIns] = await db.query(
      `INSERT INTO rental_invoices
         (org_id, invoice_number, property_id, customer_id, created_by, status, doc_date, due_date, subtotal_amount, discount_amount, total_amount)
       VALUES (?, ?, ?, ?, ?, 'draft', '2098-07-01'::date, '2098-07-08'::date, 500000, 0, 500000)`,
      [orgId, `INV-UX-${tag}`, pHigh.insertId, userAId, adminUser.id]
    );
    const invId = invIns.insertId;
    created.invoices.push(invId);

    // Sebut User A (berhak: pemilik tagihan) & User B (TIDAK berhak melihat tagihan User A!)
    const cmRes = await reqJson(port, 'POST', `/api/ux/documents/rental_invoices/${invId}/comments`, { Authorization: `Bearer ${adminToken}` }, {
      body: 'Mohon dicek rincian tagihan ini ya',
      mentioned_user_ids: [userAId, userBId],
    });
    assert.strictEqual(cmRes.status, 201);
    assert(cmRes.body.accepted_mentions.some((m) => Number(m.user_id) === Number(userAId)), 'Pengguna berhak (User A) harus bisa disebut');
    assert(cmRes.body.rejected_mentions.some((m) => Number(m.user_id) === Number(userBId)), 'Pengguna tidak berhak (User B) harus ditolak penyebutannya');

    // Hapus komentar -> meninggalkan jejak soft-delete!
    const cmId = cmRes.body.comment.id;
    const delCm = await reqJson(port, 'DELETE', `/api/ux/comments/${cmId}`, { Authorization: `Bearer ${adminToken}` });
    assert.strictEqual(delCm.status, 200);
    assert.strictEqual(delCm.body.soft_deleted, true);

    const thread = await reqJson(port, 'GET', `/api/ux/documents/rental_invoices/${invId}/comments`, { Authorization: `Bearer ${adminToken}` });
    const deletedRow = thread.body.find((c) => Number(c.id) === Number(cmId));
    assert(deletedRow && deletedRow.is_deleted === true && deletedRow.deleted_at, 'Penghapusan komentar wajib meninggalkan jejak');
    console.log('OK Fitur 159: Penyebutan (@mention) hanya berlaku bagi pengguna berhak & hapus komentar meninggalkan jejak');

    console.log('\nSEMUA UJI FITUR 151, 152, 153, 154, 155, 156, 157, 158, & 159 LULUS 100%!');
  } finally {
    for (const fn of created.uploads) await db.rawQuery('DELETE FROM uploaded_files WHERE filename=$1', [fn]).catch(() => {});
    for (const id of created.invoices) {
      await db.query("DELETE FROM document_comments WHERE doc_type='rental_invoices' AND doc_id=?", [String(id)]).catch(() => {});
      await db.query('DELETE FROM rental_invoices WHERE id=?', [id]).catch(() => {});
    }
    for (const id of created.props) await db.query('DELETE FROM properties WHERE id=?', [id]).catch(() => {});
    for (const jti of created.jtis) await db.query('DELETE FROM user_sessions WHERE jti=?', [jti]).catch(() => {});
    for (const id of created.users) {
      await db.query('DELETE FROM notifications WHERE user_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM users WHERE id=?', [id]).catch(() => {});
    }
    server.close();
    await db.pool.end();
    await db.replicaPool.end();
  }
})().catch((e) => {
  console.error('GAGAL UJI FITUR 151-159:', e);
  process.exit(1);
});
