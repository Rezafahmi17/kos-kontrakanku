require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const app = require('../src/app');
const db = require('../src/config/db');
const { sign } = require('../src/middleware/auth');
const { logActivityEvent, sendSecurityNotice } = require('../src/utils/securityAudit');

function reqJson(port, method, path, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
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
  let testPropId = null;
  let testUserId = null;
  let testJti = null;

  try {
    const [[adminUser]] = await db.query("SELECT id, org_id, name, email, role FROM users WHERE role='super_admin' LIMIT 1");
    const orgId = Number(adminUser.org_id || 1);

    testJti = `audit-test-${tag}-${crypto.randomBytes(6).toString('hex')}`;
    await db.query("INSERT INTO user_sessions (user_id, jti, expires_at, revoked) VALUES (?, ?, NOW() + INTERVAL '1 hour', 0)", [
      adminUser.id,
      testJti,
    ]);
    const adminToken = sign({ id: adminUser.id, role: 'super_admin' }, testJti);

    // =========================================================
    // FITUR 54 & 55: Trigger audit otomatis (INSERT, UPDATE, DELETE langsung di SQL) + blokir hapus lewat aplikasi
    // =========================================================
    const [pIns] = await db.query(
      "INSERT INTO properties (org_id, tenant_id, name, type, address, city) VALUES (?, ?, ?, 'kos', 'Jl Audit 1', 'Bandar Lampung')",
      [orgId, adminUser.id, `Kos Audit ${tag}`]
    );
    testPropId = pIns.insertId;

    // Perubahan langsung lewat SQL (di luar web app) -> trigger DB harus tetap mencatat old_values & new_values
    await db.query("UPDATE properties SET name = ? WHERE id = ?", [`Kos Audit Updated ${tag}`, testPropId]);

    const chRes = await reqJson(port, 'GET', `/api/audit/changes?table_name=properties&record_id=${testPropId}`, adminToken);
    assert.strictEqual(chRes.status, 200);
    assert(chRes.body.length >= 2, 'Harus ada minimal 2 baris audit (INSERT + UPDATE)');
    const updRow = chRes.body.find((r) => r.action === 'UPDATE');
    assert(updRow, 'Baris audit UPDATE harus tercatat oleh trigger');
    assert.strictEqual(updRow.old_values.name, `Kos Audit ${tag}`);
    assert.strictEqual(updRow.new_values.name, `Kos Audit Updated ${tag}`);

    // Baris audit tidak bisa dihapus lewat aplikasi
    const delAppRes = await reqJson(port, 'DELETE', `/api/audit/changes/${updRow.id}`, adminToken);
    assert.strictEqual(delAppRes.status, 403, 'Hapus baris audit lewat aplikasi wajib ditolak 403');
    console.log('OK Fitur 54 & 55: Tabel audit nilai lama/baru, trigger SQL langsung aktif, hapus lewat web ditolak');

    // =========================================================
    // FITUR 58: Log append-only di tingkat basis data (role aplikasi tidak bisa UPDATE/DELETE, tapi bisa INSERT)
    // =========================================================
    let updateBlocked = false;
    try {
      await db.queryAsRole('super_admin', "UPDATE audit_logs SET action='DELETE' WHERE id=?", [updRow.id]);
    } catch (e) {
      updateBlocked = true;
    }
    assert.strictEqual(updateBlocked, true, 'UPDATE pada audit_logs dengan role aplikasi wajib ditolak DB');

    let deleteBlocked = false;
    try {
      await db.queryAsRole('super_admin', 'DELETE FROM audit_logs WHERE id=?', [updRow.id]);
    } catch (e) {
      deleteBlocked = true;
    }
    assert.strictEqual(deleteBlocked, true, 'DELETE pada audit_logs dengan role aplikasi wajib ditolak DB');

    // Penambahan log oleh akun aplikasi tetap berjalan normal
    await db.queryAsRole(
      'super_admin',
      "INSERT INTO activity_logs (user_id, action, page_path, http_method) VALUES (?, ?, '/admin/audit', 'POST')",
      [adminUser.id, `append_ok_${tag}`]
    );
    console.log('OK Fitur 58: UPDATE/DELETE log ditolak basis data, INSERT log oleh akun aplikasi berjalan normal');

    // =========================================================
    // FITUR 56: Log aktivitas pengguna dapat dicari menurut pengguna & rentang waktu
    // =========================================================
    await logActivityEvent({
      userId: adminUser.id,
      action: `export_test_${tag}`,
      targetTable: 'properties',
      targetId: testPropId,
      pagePath: '/laporan',
      httpMethod: 'GET',
      ipAddress: '127.0.0.1',
    });
    const today = new Date().toISOString().slice(0, 10);
    const actRes = await reqJson(
      port,
      'GET',
      `/api/audit/activities?user_id=${adminUser.id}&action=export_test_${tag}&from=${today}&to=${today}`,
      adminToken
    );
    assert.strictEqual(actRes.status, 200);
    assert.strictEqual(actRes.body.length, 1);
    assert.strictEqual(actRes.body[0].page_path, '/laporan');
    console.log('OK Fitur 56: Log aktivitas (halaman, aksi, waktu) tercatat dan bisa disaring menurut pengguna & tanggal');

    // =========================================================
    // FITUR 57: Log kesalahan terstruktur + pesan ramah untuk pengguna
    // =========================================================
    const errRes = await reqJson(port, 'POST', '/api/audit/test-error', adminToken, {});
    assert.strictEqual(errRes.status, 500);
    assert(errRes.body.error_id, 'Error ID harus kembali');
    assert(!String(errRes.body.message).includes('Simulasi gangguan teknis'), 'Pengguna hanya melihat pesan ramah, bukan detail teknis');
    assert(String(errRes.body.message).includes('kendala pada sistem'));

    const errList = await reqJson(port, 'GET', '/api/audit/errors?severity=error', adminToken);
    assert.strictEqual(errList.status, 200);
    const loggedErr = errList.body.find((e) => Number(e.id) === Number(errRes.body.error_id));
    assert(loggedErr, 'Error harus tersimpan di tabel error_logs');
    assert.strictEqual(loggedErr.location, 'routes/audit.js:test-error');
    console.log('OK Fitur 57: Kesalahan dicatat terstruktur (tingkat, lokasi, pesan) & pengguna menerima pesan ramah');

    // =========================================================
    // FITUR 59: Laporan audit per pengguna, tabel, dan rentang waktu
    // =========================================================
    const r59 = await reqJson(
      port,
      'GET',
      `/api/audit/changes?table_name=properties&record_id=${testPropId}&from=${today}&to=${today}`,
      adminToken
    );
    assert.strictEqual(r59.status, 200);
    assert(r59.body.length >= 2);
    console.log('OK Fitur 59: Penelusuran laporan audit per data & rentang tanggal berjalan benar');

    // =========================================================
    // FITUR 60: Deteksi aktivitas mencurigakan (pola normal tidak memicu, pola brute-force memicu)
    // =========================================================
    const fakeIpNormal = `198.51.100.${(tag % 200) + 1}`;
    const fakeIpAttack = `203.0.113.${(tag % 200) + 1}`;
    // 2 gagal login (di bawah ambang 5) -> tidak boleh memicu alert untuk fakeIpNormal
    for (let i = 0; i < 2; i++) {
      await db.query(
        "INSERT INTO login_history (user_id, email, ip_address, device, result, reason) VALUES (?, 'normal@simkos.test', ?, 'Chrome', 'failed', 'uji normal')",
        [adminUser.id, fakeIpNormal]
      );
    }
    // 6 gagal login dalam waktu singkat -> memicu BRUTE_FORCE_LOGIN untuk fakeIpAttack
    for (let i = 0; i < 6; i++) {
      await db.query(
        "INSERT INTO login_history (user_id, email, ip_address, device, result, reason) VALUES (?, 'attack@simkos.test', ?, 'Bot', 'failed', 'uji brute force')",
        [adminUser.id, fakeIpAttack]
      );
    }
    const detRes = await reqJson(port, 'POST', '/api/audit/detect-suspicious', adminToken, {
      login_threshold: 5,
      window_minutes: 15,
    });
    assert.strictEqual(detRes.status, 200);
    const hasAttackAlert = detRes.body.alerts.some((a) => a.rule_code === 'BRUTE_FORCE_LOGIN' && a.ip_address === fakeIpAttack);
    const hasNormalAlert = detRes.body.alerts.some((a) => a.ip_address === fakeIpNormal);
    assert.strictEqual(hasAttackAlert, true, 'Pola 6x gagal login harus memicu peringatan');
    assert.strictEqual(hasNormalAlert, false, 'Aktivitas normal (2x) tidak boleh memicu peringatan');
    console.log('OK Fitur 60: Deteksi aktivitas mencurigakan memicu alert pada pola serangan & diam pada aktivitas normal');

    // =========================================================
    // FITUR 62: Jejak keputusan pada dokumen penting (pelaku, waktu, alasan & tidak bisa diubah)
    // =========================================================
    const decRes = await reqJson(port, 'POST', '/api/audit/decisions', adminToken, {
      doc_type: 'properties',
      doc_id: String(testPropId),
      decision: 'approved',
      reason: `Verifikasi dokumen properti ${tag} lengkap`,
    });
    assert.strictEqual(decRes.status, 201);
    const decId = decRes.body.id;
    assert(decRes.body.actor_id && decRes.body.decided_at && decRes.body.reason);

    // Tidak bisa diubah lewat API maupun DB langsung
    const decPut = await reqJson(port, 'PUT', `/api/audit/decisions/${decId}`, adminToken, { reason: 'ubah' });
    assert.strictEqual(decPut.status, 403);
    let decDbBlocked = false;
    try {
      await db.query("UPDATE decision_logs SET reason='palsu' WHERE id=?", [decId]);
    } catch {
      decDbBlocked = true;
    }
    assert.strictEqual(decDbBlocked, true, 'Keputusan dokumen tidak boleh bisa diubah di DB');
    console.log('OK Fitur 62: Jejak keputusan mencatat pelaku/waktu/alasan & terkunci permanen');

    // =========================================================
    // FITUR 108: Pemberitahuan keamanan pengguna (tidak memuat kata sandi atau token)
    // =========================================================
    const [uIns] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'customer', 'active')",
      [orgId, `User Notice ${tag}`, `notice.${tag}@simkos.test`]
    );
    testUserId = uIns.insertId;
    const notice = await sendSecurityNotice({
      userId: testUserId,
      eventType: 'password_changed',
      title: 'Kata sandi akun diubah',
      message: 'Kata sandi baru password=RahasiaSuper123 dan token=eyJhbGciOiJIUzI1NiJ9 telah diproses.',
      ipAddress: '127.0.0.1',
      userAgent: 'TestBrowser',
    });
    assert(!notice.message.includes('RahasiaSuper123'), 'Pemberitahuan keamanan tidak boleh memuat kata sandi');
    assert(!notice.message.includes('eyJhbGciOiJIUzI1NiJ9'), 'Pemberitahuan keamanan tidak boleh memuat token');
    assert(notice.message.includes('[REDACTED]'));
    console.log('OK Fitur 108: Pemberitahuan keamanan terkirim & bebas dari kebocoran sandi/token');

    // =========================================================
    // FITUR 110: Penelusuran riwayat satu dokumen dari awal sampai akhir + pesan kosong
    // =========================================================
    const tlOk = await reqJson(port, 'GET', `/api/audit/timeline?doc_type=properties&doc_id=${testPropId}`, adminToken);
    assert.strictEqual(tlOk.status, 200);
    assert(tlOk.body.events.length >= 4, 'Linimasa harus menggabungkan audit, keputusan, & aktivitas secara kronologis');
    const sources = new Set(tlOk.body.events.map((e) => e.source));
    assert(sources.has('audit_logs') && sources.has('decision_logs') && sources.has('activity_logs'));

    const tlEmpty = await reqJson(port, 'GET', '/api/audit/timeline?doc_type=rental_invoices&doc_id=999999999', adminToken);
    assert.strictEqual(tlEmpty.status, 200);
    assert.strictEqual(tlEmpty.body.events.length, 0);
    assert(tlEmpty.body.message && tlEmpty.body.message.includes('Belum ada riwayat'));
    console.log('OK Fitur 110: Linimasa gabungan satu dokumen urut waktu + pesan jelas saat kosong');

    // =========================================================
    // FITUR 109: Verifikasi rantai hash SHA-256 (utuh -> deteksi manipulasi & lokasi -> pulihkan utuh)
    // =========================================================
    const chainBefore = await reqJson(port, 'GET', '/api/audit/verify-chain', adminToken);
    assert.strictEqual(chainBefore.status, 200);
    assert.strictEqual(chainBefore.body.valid, true, 'Rantai hash awal harus utuh');

    // Simulasikan manipulasi 1 baris lama oleh penyerang DBA (bypass sementara) -> harus terdeteksi!
    const origNewValues = JSON.stringify(updRow.new_values);
    const tamperedNewValues = JSON.stringify({ ...updRow.new_values, name: 'PALSU_DIUBAH_DIAM_DIAM' });
    const tamperClient = await db.pool.connect();
    try {
      await tamperClient.query('BEGIN');
      await tamperClient.query("SET LOCAL app.archive_mode = 'on'");
      await tamperClient.query('UPDATE audit_logs SET new_values = $1::jsonb WHERE id = $2', [tamperedNewValues, updRow.id]);
      await tamperClient.query('COMMIT');
    } finally {
      tamperClient.release();
    }

    const chainBroken = await reqJson(port, 'GET', '/api/audit/verify-chain', adminToken);
    assert.strictEqual(chainBroken.status, 200);
    assert.strictEqual(chainBroken.body.valid, false, 'Manipulasi baris lama wajib menggagalkan pemeriksaan rantai');
    assert.strictEqual(Number(chainBroken.body.broken_id), Number(updRow.id), 'Harus menunjuk persis ID baris yang diubah');

    // Pulihkan nilai asli agar rantai hash database kembali 100% utuh
    const restoreClient = await db.pool.connect();
    try {
      await restoreClient.query('BEGIN');
      await restoreClient.query("SET LOCAL app.archive_mode = 'on'");
      await restoreClient.query('UPDATE audit_logs SET new_values = $1::jsonb WHERE id = $2', [origNewValues, updRow.id]);
      await restoreClient.query('COMMIT');
    } finally {
      restoreClient.release();
    }
    const chainRestored = await reqJson(port, 'GET', '/api/audit/verify-chain', adminToken);
    assert.strictEqual(chainRestored.body.valid, true, 'Rantai hash kembali utuh setelah dipulihkan');
    console.log('OK Fitur 109: Rantai hash SHA-256 mendeteksi perubahan 1 baris lama beserta ID lokasinya');

    // =========================================================
    // FITUR 61: Retensi dan pengarsipan log lama + arsip tetap dapat ditelusuri
    // =========================================================
    const oldActIns = await db.pool.query(
      "INSERT INTO activity_logs (user_id, action, page_path, created_at) VALUES ($1, $2, '/arsip-uji', NOW() - INTERVAL '120 days') RETURNING id",
      [adminUser.id, `old_act_${tag}`]
    );
    const oldActId = oldActIns.rows[0].id;

    const archRes = await reqJson(port, 'POST', '/api/audit/archive', adminToken, { retention_days: 90 });
    assert.strictEqual(archRes.status, 200);
    assert.strictEqual(archRes.body.archived, true);

    const [[stillMain]] = await db.query('SELECT id FROM activity_logs WHERE id=?', [oldActId]);
    assert(!stillMain, 'Log lama (>90 hari) harus sudah dipindahkan dari tabel aktif');
    const archivesRes = await reqJson(port, 'GET', '/api/audit/archives', adminToken);
    assert.strictEqual(archivesRes.status, 200);
    const foundArch = archivesRes.body.activity_archives.find((a) => Number(a.id) === Number(oldActId));
    assert(foundArch, 'Log lama yang diarsipkan harus tetap dapat ditelusuri melalui endpoint arsip');
    console.log('OK Fitur 61: Pengarsipan log lama sesuai retensi berhasil & data arsip tetap dapat ditelusuri');

    // Verifikasi ulang rantai hash tetap utuh 100% di akhir pengujian
    const chainFinal = await reqJson(port, 'GET', '/api/audit/verify-chain', adminToken);
    assert.strictEqual(chainFinal.body.valid, true);

    console.log('\nSEMUA UJI FITUR 54, 55, 56, 57, 58, 59, 60, 61, 62, 108, 109, & 110 LULUS 100%!');
  } finally {
    if (testPropId) await db.query('DELETE FROM properties WHERE id=?', [testPropId]).catch(() => {});
    if (testUserId) {
      await db.query('DELETE FROM notifications WHERE user_id=?', [testUserId]).catch(() => {});
      await db.query('DELETE FROM security_notices WHERE user_id=?', [testUserId]).catch(() => {});
      await db.query('DELETE FROM users WHERE id=?', [testUserId]).catch(() => {});
    }
    if (testJti) await db.query('DELETE FROM user_sessions WHERE jti=?', [testJti]).catch(() => {});
    await db.query("DELETE FROM login_history WHERE reason IN ('uji normal', 'uji brute force')").catch(() => {});
    server.close();
    await db.pool.end();
  }
})().catch((e) => {
  console.error('GAGAL UJI FITUR 54-62 & 108-110:', e);
  process.exit(1);
});
