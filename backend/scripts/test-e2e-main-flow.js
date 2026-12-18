/**
 * Fitur 164 & 167: Uji Otomatis Alur Utama Web (End-to-End) + Verifikasi Peringatan Galat ke Pengelola
 * Menjalankan langkah Daftar -> Masuk -> Katalog -> Transaksi -> Laporan -> Alert Galat -> Keluar.
 */
process.env.APP_ENV = process.env.APP_ENV || 'test';
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const app = require('../src/app');
const db = require('../src/config/db');
const { sign } = require('../src/middleware/auth');

function reqJson(port, method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          ...headers,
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
  const email = `e2e.${tag}@simkos.test`;
  const password = `E2ePass#${tag % 10000}`;

  let custId = null;
  let invId = null;
  let adminJti = null;

  const runStep = async (stepNo, title, fn) => {
    try {
      await fn();
      console.log(`  [LULUS] Langkah ${stepNo}: ${title}`);
    } catch (e) {
      console.error(`  [GAGAL] Langkah ${stepNo} (${title}): ${e.message}`);
      throw e;
    }
  };

  try {
    console.log('=== UJI E2E ALUR UTAMA WEB (Fitur 164 & 167) ===');
    let custToken = null;
    let adminToken = null;
    let propId = null;

    await runStep(1, 'Pendaftaran akun penyewa baru (POST /api/auth/register)', async () => {
      const r = await reqJson(port, 'POST', '/api/auth/register', {}, {
        name: `Penyewa E2E ${tag}`,
        email,
        password,
        role: 'customer',
      });
      assert.strictEqual(r.status, 201, `Harusnya 201, dapat ${r.status}: ${JSON.stringify(r.body)}`);
      const [[u]] = await db.query('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [email]);
      custId = u.id;
    });

    await runStep(2, 'Masuk akun penyewa (+ verifikasi 2FA OTP) & terima token JWT', async () => {
      const r = await reqJson(port, 'POST', '/api/auth/login', {}, { email, password });
      assert.strictEqual(r.status, 200);
      if (r.body.requires_2fa) {
        const v2 = await reqJson(port, 'POST', '/api/auth/verify-2fa', {}, {
          challenge_id: r.body.challenge_id,
          otp: r.body.dev_otp,
        });
        assert.strictEqual(v2.status, 200, `2FA verify gagal: ${JSON.stringify(v2.body)}`);
        assert(v2.body.token, 'Token JWT setelah 2FA harus diterima');
        custToken = v2.body.token;
      } else {
        assert(r.body.token, 'Token JWT harus diterima');
        custToken = r.body.token;
      }
    });

    await runStep(3, 'Melihat katalog properti publik (GET /api/properties)', async () => {
      const r = await reqJson(port, 'GET', '/api/properties');
      assert.strictEqual(r.status, 200);
      assert(Array.isArray(r.body) && r.body.length > 0, 'Katalog properti harus tersedia');
      propId = r.body[0].id;
    });

    await runStep(4, 'Membuat transaksi tagihan lewat prosedur tersimpan (POST /api/db-logic/invoices/sp-create)', async () => {
      const [[admin]] = await db.query("SELECT id FROM users WHERE role = 'super_admin' LIMIT 1");
      adminJti = `e2e-adm-${tag}-${crypto.randomBytes(6).toString('hex')}`;
      await db.query("INSERT INTO user_sessions (user_id, jti, expires_at, revoked) VALUES (?, ?, NOW() + INTERVAL '1 hour', 0)", [admin.id, adminJti]);
      adminToken = sign({ id: admin.id, role: 'super_admin' }, adminJti);

      const r = await reqJson(port, 'POST', '/api/db-logic/invoices/sp-create', { Authorization: `Bearer ${adminToken}` }, {
        property_id: propId,
        customer_id: custId,
        item_name: 'Sewa Bulanan E2E',
        qty: 1,
        unit_price: 900000,
        doc_date: '2098-09-10',
      });
      assert.strictEqual(r.status, 201);
      invId = r.body.invoice_id;
    });

    await runStep(5, 'Penyewa memeriksa laporan transaksinya sendiri (GET /api/reports/transactions)', async () => {
      const r = await reqJson(
        port,
        'GET',
        '/api/reports/transactions?from=2098-09-01&to=2098-09-30',
        { Authorization: `Bearer ${custToken}` }
      );
      assert.strictEqual(r.status, 200);
      assert(r.body.rows.some((row) => Number(row.id) === Number(invId)), 'Transaksi E2E harus muncul di laporan penyewa');
    });

    await runStep(6, 'Simulasi galat berat memicu pemberitahuan otomatis ke pengelola tanpa bocorkan rahasia (Fitur 167)', async () => {
      const errRes = await reqJson(port, 'POST', '/api/audit/test-error', { Authorization: `Bearer ${adminToken}` }, {});
      assert.strictEqual(errRes.status, 500);
      const errId = errRes.body.error_id;
      const [[adm]] = await db.query("SELECT id FROM users WHERE role = 'super_admin' LIMIT 1");
      const [notifs] = await db.query(
        'SELECT title, body, link FROM notifications WHERE user_id = ? AND title LIKE ? ORDER BY id DESC LIMIT 1',
        [adm.id, `%#${errId}%`]
      );
      assert.strictEqual(notifs.length, 1, 'Pengelola wajib menerima notifikasi galat berat');
      assert.strictEqual(notifs[0].link, '/admin/audit', 'Notifikasi harus memuat tautan ke halaman log audit');
      assert(!notifs[0].body.includes('npg_') && !notifs[0].body.includes(password), 'Notifikasi galat tidak boleh membocorkan rahasia');
    });

    await runStep(7, 'Keluar akun penyewa mencabut sesi aktif (POST /api/auth/logout)', async () => {
      const out = await reqJson(port, 'POST', '/api/auth/logout', { Authorization: `Bearer ${custToken}` });
      assert.strictEqual(out.status, 200);
      const afterOut = await reqJson(port, 'GET', '/api/auth/me', { Authorization: `Bearer ${custToken}` });
      assert.strictEqual(afterOut.status, 401, 'Token setelah logout harus langsung tidak berlaku');
    });

    console.log('SEMUA 7 LANGKAH E2E ALUR UTAMA & ALERT GALAT LULUS 100%!');
  } finally {
    if (invId) {
      await db.query('DELETE FROM balance_mutations WHERE invoice_id=?', [invId]).catch(() => {});
      await db.query('DELETE FROM invoice_status_logs WHERE invoice_id=?', [invId]).catch(() => {});
      await db.query('DELETE FROM rental_invoice_items WHERE invoice_id=?', [invId]).catch(() => {});
      await db.query('DELETE FROM rental_invoices WHERE id=?', [invId]).catch(() => {});
    }
    if (adminJti) await db.query('DELETE FROM user_sessions WHERE jti=?', [adminJti]).catch(() => {});
    if (custId) {
      await db.query('DELETE FROM user_sessions WHERE user_id=?', [custId]).catch(() => {});
      await db.query('DELETE FROM notifications WHERE user_id=?', [custId]).catch(() => {});
      await db.query('DELETE FROM users WHERE id=?', [custId]).catch(() => {});
    }
    server.close();
    await db.pool.end();
    await db.replicaPool.end();
  }
})().catch(() => process.exit(1));
