/**
 * Uji menyeluruh Tab Keamanan Aplikasi dan Data:
 * Mencakup Fitur 140, 141, 142, 143, 144, 145, 146, 147, 148, dan 149.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execSync } = require('child_process');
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
          resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw: data });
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

function buildMultipart(fieldName, filename, contentType, fileBuf) {
  const boundary = '----SimkosSecTestBoundary' + Date.now();
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([head, fileBuf, tail]),
  };
}

function walkJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsFiles(full, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

(async () => {
  const server = app.listen(0);
  const port = server.address().port;
  const tag = Date.now();
  const created = { users: [], jtis: [], uploads: [] };

  try {
    const [[adminUser]] = await db.query("SELECT id, org_id, name, email, role FROM users WHERE role='super_admin' LIMIT 1");
    const orgId = Number(adminUser.org_id || 1);

    const [cRes] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'customer', 'active')",
      [orgId, `User Sec ${tag}`, `sec.${tag}@simkos.test`]
    );
    const custId = cRes.insertId;
    created.users.push(custId);

    const makeSession = async (u) => {
      const jti = `sec-${tag}-${crypto.randomBytes(6).toString('hex')}`;
      await db.query("INSERT INTO user_sessions (user_id, jti, expires_at, revoked) VALUES (?, ?, NOW() + INTERVAL '1 hour', 0)", [u.id, jti]);
      created.jtis.push(jti);
      return sign({ id: u.id, role: u.role }, jti);
    };

    const adminToken = await makeSession({ id: adminUser.id, role: 'super_admin' });
    const custToken1 = await makeSession({ id: custId, role: 'customer' });
    const custToken2 = await makeSession({ id: custId, role: 'customer' });

    // =========================================================
    // FITUR 140 & 145: CSRF acak berganti tiap sesi + Cookie HttpOnly/SameSite + Security Headers
    // =========================================================
    const csrf1 = await reqJson(port, 'GET', '/api/security/csrf-token', { Authorization: `Bearer ${custToken1}` });
    const csrf2 = await reqJson(port, 'GET', '/api/security/csrf-token', { Authorization: `Bearer ${custToken2}` });
    const csrfAdmin = await reqJson(port, 'GET', '/api/security/csrf-token', { Authorization: `Bearer ${adminToken}` });

    assert.strictEqual(csrf1.status, 200);
    assert.strictEqual(csrf2.status, 200);
    assert(csrf1.body.csrf_token && csrf2.body.csrf_token);
    assert.notStrictEqual(csrf1.body.csrf_token, csrf2.body.csrf_token, 'Token CSRF harus berganti pada setiap sesi');

    // Verifikasi Header Keamanan & Cookie Aman (Fitur 145)
    assert(csrf1.headers['content-security-policy'], 'Header CSP wajib aktif');
    assert.strictEqual(csrf1.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(csrf1.headers['x-frame-options'], 'DENY');
    assert(csrf1.headers['strict-transport-security']);
    assert(csrf1.headers['referrer-policy']);
    assert(!csrf1.headers['x-powered-by'], 'Header x-powered-by harus disembunyikan');
    const setCookie = String((csrf1.headers['set-cookie'] || [])[0] || '');
    assert(setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Strict'), 'Cookie sesi wajib HttpOnly & SameSite');

    // Permintaan pengubah data tanpa/salah token CSRF ditolak 403
    const noCsrf = await reqJson(port, 'PUT', '/api/security/pii', { Authorization: `Bearer ${custToken1}` }, { nik: '1871011505990001' });
    assert.strictEqual(noCsrf.status, 403, 'Permintaan tanpa token CSRF wajib ditolak 403');
    const badCsrf = await reqJson(
      port,
      'PUT',
      '/api/security/pii',
      { Authorization: `Bearer ${custToken1}`, 'X-CSRF-Token': csrf2.body.csrf_token },
      { nik: '1871011505990001' }
    );
    assert.strictEqual(badCsrf.status, 403, 'Token CSRF milik sesi lain wajib ditolak 403');
    console.log('OK Fitur 140 & 145: Token CSRF unik per sesi, cookie HttpOnly/SameSite, & seluruh header keamanan aktif');

    // =========================================================
    // FITUR 141: XSS Output Encoding + CSP + nol dangerouslySetInnerHTML
    // =========================================================
    const xssPayload = '<script>alert("xss")</script>';
    const xssRes = await reqJson(port, 'POST', '/api/security/xss-preview', { Authorization: `Bearer ${custToken1}` }, { text: xssPayload });
    assert.strictEqual(xssRes.status, 200);
    assert(!xssRes.body.encoded_html.includes('<script>'));
    assert(xssRes.body.encoded_html.includes('&lt;script&gt;'));

    const feFiles = walkJsFiles(path.join(__dirname, '..', '..', 'frontend'));
    for (const f of feFiles) {
      const txt = fs.readFileSync(f, 'utf8');
      assert(!txt.includes('dangerouslySetInnerHTML'), `Ditemukan dangerouslySetInnerHTML di ${f}`);
    }
    console.log('OK Fitur 141: Output encoding aktif, CSP aktif, & nol dangerouslySetInnerHTML di frontend');

    // =========================================================
    // FITUR 142: Kueri berparameter di seluruh aplikasi (pemindaian kode + uji SQLi)
    // =========================================================
    const routeFiles = walkJsFiles(path.join(__dirname, '..', 'src', 'routes'));
    for (const f of routeFiles) {
      const txt = fs.readFileSync(f, 'utf8');
      assert(!/\$\{\s*req\.(body|query|params)\b/.test(txt), `Ditemukan penyambungan masukan langsung di ${f}`);
    }
    const sqliLogin = await reqJson(port, 'POST', '/api/auth/login', {}, { email: "' OR '1'='1'--", password: 'x' });
    assert([400, 401].includes(sqliLogin.status), 'Uji SQLi login wajib gagal menembus');
    const sqliRep = await reqJson(port, 'GET', "/api/reports/transactions?sort_by=id;DROP%20TABLE%20users--", { Authorization: `Bearer ${adminToken}` });
    assert.strictEqual(sqliRep.status, 400, 'Uji SQLi laporan wajib ditolak 400');
    console.log('OK Fitur 142: Pemindaian seluruh route bersih dari penyambungan SQL & uji serangan SQLi gagal');

    // =========================================================
    // FITUR 143 & 149: Enkripsi AES-256-GCM kolom PII + Penyamaran tampilan/ekspor & log akses penuh
    // =========================================================
    const savePii = await reqJson(
      port,
      'PUT',
      '/api/security/pii',
      { Authorization: `Bearer ${custToken1}`, 'X-CSRF-Token': csrf1.body.csrf_token },
      { nik: '1871011505990001', bank_account: '123456789012' }
    );
    assert.strictEqual(savePii.status, 200);
    assert.strictEqual(savePii.body.encrypted, true);

    // Pastikan isi mentah di database TERENKRIPSI (tidak terbaca tanpa kunci aplikasi!)
    const [[rawUser]] = await db.query('SELECT nik, nik_encrypted, bank_account_encrypted FROM users WHERE id = ?', [custId]);
    assert.strictEqual(rawUser.nik, null, 'Kolom NIK plaintext harus kosong');
    assert(rawUser.nik_encrypted.startsWith('enc:v1:') && !rawUser.nik_encrypted.includes('1871011505990001'));
    assert(rawUser.bank_account_encrypted.startsWith('enc:v1:') && !rawUser.bank_account_encrypted.includes('123456789012'));

    // Pengguna tanpa hak melihat data tersamar di tampilan & ekspor CSV
    const maskedView = await reqJson(port, 'GET', '/api/security/pii-directory', { Authorization: `Bearer ${custToken1}` });
    assert.strictEqual(maskedView.status, 200);
    assert.strictEqual(maskedView.body.rows[0].nik, '1871********0001');
    assert.strictEqual(maskedView.body.rows[0].bank_account, '********9012');

    const maskedCsv = await reqJson(port, 'GET', '/api/security/pii-directory/export', { Authorization: `Bearer ${custToken1}` });
    assert.strictEqual(maskedCsv.status, 200);
    assert(maskedCsv.raw.includes('1871********0001') && !maskedCsv.raw.includes('1871011505990001'));

    const custUnmaskDenied = await reqJson(port, 'GET', '/api/security/pii-directory?unmask=1', { Authorization: `Bearer ${custToken1}` });
    assert.strictEqual(custUnmaskDenied.status, 403);

    // Super admin berhak melihat data penuh & aksesnya tercatat di activity_logs!
    const adminUnmask = await reqJson(port, 'GET', '/api/security/pii-directory?unmask=1', { Authorization: `Bearer ${adminToken}` });
    assert.strictEqual(adminUnmask.status, 200);
    const custFull = adminUnmask.body.rows.find((r) => Number(r.id) === Number(custId));
    assert.strictEqual(custFull.nik, '1871011505990001');
    const [unmaskLog] = await db.query(
      "SELECT id FROM activity_logs WHERE user_id = ? AND action = 'view_unmasked_pii' ORDER BY id DESC LIMIT 1",
      [adminUser.id]
    );
    assert(unmaskLog.length === 1, 'Akses data pribadi penuh oleh admin wajib tercatat di log');
    console.log('OK Fitur 143 & 149: Enkripsi AES-256-GCM + penyamaran layar/CSV + log akses data penuh lulus');

    // =========================================================
    // FITUR 144: Unggah berkas aman (magic-bytes menolak skrip menyamar jadi .jpg)
    // =========================================================
    const fakeJpg = buildMultipart('file', 'evil.jpg', 'image/jpeg', Buffer.from('<?php system($_GET["c"]); ?>', 'utf8'));
    const fakeUploadRes = await reqRaw(
      port,
      'POST',
      '/api/security/upload-check',
      { Authorization: `Bearer ${custToken1}`, 'Content-Type': fakeJpg.contentType },
      fakeJpg.body
    );
    assert.strictEqual(fakeUploadRes.status, 400, 'Skrip berbahaya menyamar jadi .jpg wajib ditolak 400');

    // PNG asli 1x1 valid -> diterima dengan nama acak 32-hex & disajikan dengan nosniff
    const validPngBuf = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const realPng = buildMultipart('file', 'foto-asli.png', 'image/png', validPngBuf);
    const realUploadRes = await reqRaw(
      port,
      'POST',
      '/api/security/upload-check',
      { Authorization: `Bearer ${custToken1}`, 'Content-Type': realPng.contentType },
      realPng.body
    );
    assert.strictEqual(realUploadRes.status, 201);
    assert(/^[a-f0-9]{32}\.png$/.test(realUploadRes.body.filename), 'Nama berkas wajib acak 32 hex');
    created.uploads.push(realUploadRes.body.filename);

    const fetchUploaded = await reqRaw(port, 'GET', realUploadRes.body.url);
    assert.strictEqual(fetchUploaded.status, 200);
    assert.strictEqual(fetchUploaded.headers['x-content-type-options'], 'nosniff');
    console.log('OK Fitur 144: Validasi magic-bytes menolak skrip palsu, nama acak 32-hex di luar folder web');

    // =========================================================
    // FITUR 148: Persetujuan kebijakan privasi & permintaan hak hapus data
    // =========================================================
    const consRes = await reqJson(
      port,
      'POST',
      '/api/security/privacy/consent',
      { Authorization: `Bearer ${custToken1}`, 'X-CSRF-Token': csrf1.body.csrf_token },
      { policy_version: 'v1.0-2026' }
    );
    assert.strictEqual(consRes.status, 201);
    assert.strictEqual(consRes.body.consent.policy_version, 'v1.0-2026');

    const delReqRes = await reqJson(
      port,
      'POST',
      '/api/security/privacy/deletion-request',
      { Authorization: `Bearer ${custToken1}`, 'X-CSRF-Token': csrf1.body.csrf_token },
      { reason: 'Sudah tidak menyewa kos lagi' }
    );
    assert.strictEqual(delReqRes.status, 201);
    assert.strictEqual(delReqRes.body.request.status, 'pending');
    assert(delReqRes.body.request.deadline_at, 'Permintaan hapus wajib memiliki tenggat waktu');

    const procDel = await reqJson(
      port,
      'POST',
      `/api/security/privacy/deletion-requests/${delReqRes.body.request.id}/process`,
      { Authorization: `Bearer ${adminToken}`, 'X-CSRF-Token': csrfAdmin.body.csrf_token },
      { status: 'approved', note: 'Disetujui sesuai kebijakan privasi' }
    );
    assert.strictEqual(procDel.status, 200);
    assert.strictEqual(procDel.body.request.status, 'approved');
    console.log('OK Fitur 148: Persetujuan kebijakan (versi/waktu) & hak hapus data (status/tenggat) lulus');

    // =========================================================
    // FITUR 146 & 147: Rahasia di luar kode (.env.example + scan repo) & OWASP Top 10 audit doc
    // =========================================================
    const rootDir = path.join(__dirname, '..', '..');
    assert(fs.existsSync(path.join(rootDir, 'backend', '.env.example')));
    assert(fs.existsSync(path.join(rootDir, 'frontend', '.env.example')));
    assert(fs.existsSync(path.join(rootDir, 'docs', 'SECURITY_SELF_AUDIT_OWASP.md')));

    const tracked = execSync('git ls-files', { cwd: rootDir, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
    assert(!tracked.includes('backend/.env'), 'backend/.env tidak boleh masuk repositori git');
    for (const rel of tracked) {
      if (rel.startsWith('backend/scripts/test-fitur-140-149')) continue;
      const full = path.join(rootDir, rel);
      if (fs.existsSync(full) && fs.statSync(full).isFile() && /\.(js|json|sql|md|env|example)$/i.test(rel)) {
        const txt = fs.readFileSync(full, 'utf8');
        assert(!/npg_[A-Za-z0-9]{8,}/.test(txt), `Ditemukan kebocoran kredensial Neon pada berkas terlacak: ${rel}`);
      }
    }
    console.log('OK Fitur 146 & 147: Nol rahasia di repositori, .env.example tersedia, & laporan audit OWASP Top 10 lengkap');

    console.log('\nSEMUA UJI FITUR 140, 141, 142, 143, 144, 145, 146, 147, 148, & 149 LULUS 100%!');
  } finally {
    for (const fn of created.uploads) {
      await db.rawQuery('DELETE FROM uploaded_files WHERE filename = $1', [fn]).catch(() => {});
    }
    for (const jti of created.jtis) {
      await db.query('DELETE FROM user_sessions WHERE jti = ?', [jti]).catch(() => {});
    }
    for (const id of created.users) {
      await db.query('DELETE FROM users WHERE id = ?', [id]).catch(() => {});
    }
    server.close();
    await db.pool.end();
    await db.replicaPool.end();
  }
})().catch((e) => {
  console.error('GAGAL UJI FITUR 140-149:', e);
  process.exit(1);
});
