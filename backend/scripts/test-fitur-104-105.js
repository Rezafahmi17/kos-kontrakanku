require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const app = require('../src/app');
const db = require('../src/config/db');
const { sign } = require('../src/middleware/auth');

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
  const created = { users: [], props: [], invoices: [], schedules: [], outbox: [], favorites: [], jtis: [] };

  try {
    const [[adminUser]] = await db.query("SELECT id, org_id, name, email, role FROM users WHERE role='super_admin' LIMIT 1");
    const orgId = Number(adminUser.org_id || 1);

    const [tRes] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'tenant', 'active')",
      [orgId, `Tenant 104 ${tag}`, `tenant.104.${tag}@simkos.test`]
    );
    const tenantId = tRes.insertId;
    created.users.push(tenantId);

    const [cRes] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'customer', 'active')",
      [orgId, `Customer 104 ${tag}`, `cust.104.${tag}@simkos.test`]
    );
    const customerId = cRes.insertId;
    created.users.push(customerId);

    const [pRes] = await db.query(
      "INSERT INTO properties (org_id, tenant_id, name, type, address, city) VALUES (?, ?, ?, 'kos', 'Jl Uji 104', 'Bandar Lampung')",
      [orgId, tenantId, `Kos Uji 104 ${tag}`]
    );
    const propId = pRes.insertId;
    created.props.push(propId);

    const [iRes] = await db.query(
      `INSERT INTO rental_invoices
         (org_id, invoice_number, property_id, customer_id, created_by, status, doc_date, due_date, subtotal_amount, discount_amount, total_amount)
       VALUES (?, ?, ?, ?, ?, 'completed', '2098-03-10'::date, '2098-03-17'::date, 1200000, 0, 1200000)`,
      [orgId, `INV-104-${tag}`, propId, customerId, tenantId]
    );
    const invId = iRes.insertId;
    created.invoices.push(invId);
    await db.query(
      'INSERT INTO rental_invoice_items (invoice_id, item_name, qty, unit_price, subtotal) VALUES (?, ?, 1, 1200000, 1200000)',
      [invId, 'Sewa Maret 2098']
    );

    const makeToken = async (u) => {
      const jti = `t104-${tag}-${crypto.randomBytes(6).toString('hex')}`;
      await db.query("INSERT INTO user_sessions (user_id, jti, expires_at, revoked) VALUES (?, ?, NOW() + INTERVAL '1 hour', 0)", [u.id, jti]);
      created.jtis.push(jti);
      return sign({ id: u.id, role: u.role }, jti);
    };
    const adminToken = await makeToken({ id: adminUser.id, role: 'super_admin' });
    const tenantToken = await makeToken({ id: tenantId, role: 'tenant' });

    // =========================================================
    // UJI FITUR 104: Laporan terjadwal dikirim lewat surel + outbox + retry batas
    // =========================================================
    // 1. Penerima tidak berhak (customer) ditolak saat membuat jadwal
    const badSched = await reqJson(port, 'POST', '/api/reports/schedules', adminToken, {
      name: `Jadwal Ilegal ${tag}`,
      frequency: 'monthly',
      recipient_user_id: customerId,
      filters: { from: '2098-03-01', to: '2098-03-31' },
    });
    assert.strictEqual(badSched.status, 403, 'Penerima tidak berhak (customer) harus ditolak 403');

    // 2. Jadwal sah ke tenant -> run-due -> enqueue outbox -> process -> sent
    const okSched = await reqJson(port, 'POST', '/api/reports/schedules', adminToken, {
      name: `Jadwal Sah ${tag}`,
      frequency: 'monthly',
      recipient_user_id: tenantId,
      next_run_at: new Date(Date.now() - 60000).toISOString(),
      filters: { from: '2098-03-01', to: '2098-03-31', category: 'kos' },
    });
    assert.strictEqual(okSched.status, 201);
    const schedOkId = okSched.body.id;
    created.schedules.push(schedOkId);

    const runOk = await reqJson(port, 'POST', '/api/reports/schedules/run-due', adminToken, {
      schedule_id: schedOkId,
      max_attempts: 3,
    });
    assert.strictEqual(runOk.status, 200);
    assert.strictEqual(runOk.body.enqueued, 1);
    const outboxOkId = runOk.body.outbox_ids[0];
    created.outbox.push(outboxOkId);

    const procOk = await reqJson(port, 'POST', '/api/reports/outbox/process', adminToken, { outbox_id: outboxOkId });
    assert.strictEqual(procOk.status, 200);
    assert.strictEqual(procOk.body.processed, 1);
    assert.strictEqual(procOk.body.results[0].status, 'sent');
    assert.strictEqual(procOk.body.results[0].attempts, 1);

    // 3. Kegagalan kirim tercatat dan dicoba ulang dengan batas (max_attempts = 2)
    const failSched = await reqJson(port, 'POST', '/api/reports/schedules', adminToken, {
      name: `Jadwal Retry ${tag}`,
      frequency: 'daily',
      recipient_user_id: tenantId,
      next_run_at: new Date(Date.now() - 60000).toISOString(),
      filters: { from: '2098-03-01', to: '2098-03-31' },
    });
    assert.strictEqual(failSched.status, 201);
    const schedFailId = failSched.body.id;
    created.schedules.push(schedFailId);

    const runFail = await reqJson(port, 'POST', '/api/reports/schedules/run-due', adminToken, {
      schedule_id: schedFailId,
      max_attempts: 2,
    });
    const outboxFailId = runFail.body.outbox_ids[0];
    created.outbox.push(outboxFailId);

    const try1 = await reqJson(port, 'POST', '/api/reports/outbox/process', adminToken, {
      outbox_id: outboxFailId,
      simulate_fail: true,
      immediate_retry: true,
    });
    assert.strictEqual(try1.body.results[0].status, 'retrying', 'Gagal ke-1 harus berstatus retrying');
    assert.strictEqual(try1.body.results[0].attempts, 1);
    assert(try1.body.results[0].last_error, 'Pesan error wajib tercatat');

    const try2 = await reqJson(port, 'POST', '/api/reports/outbox/process', adminToken, {
      outbox_id: outboxFailId,
      simulate_fail: true,
      immediate_retry: true,
    });
    assert.strictEqual(try2.body.results[0].status, 'failed', 'Gagal ke-2 (batas max_attempts=2) harus berhenti jadi failed');
    assert.strictEqual(try2.body.results[0].attempts, 2);

    const try3 = await reqJson(port, 'POST', '/api/reports/outbox/process', adminToken, {
      outbox_id: outboxFailId,
      simulate_fail: true,
      immediate_retry: true,
    });
    assert.strictEqual(try3.body.processed, 0, 'Setelah melewati batas percobaan tidak boleh diproses ulang');
    console.log('OK Fitur 104: Jadwal kirim surel hanya ke penerima berhak, kegagalan tercatat & dicoba ulang sesuai batas');

    // =========================================================
    // UJI FITUR 105: Penyimpanan laporan favorit per pengguna
    // =========================================================
    const favFilters = {
      from: '2098-03-01',
      to: '2098-03-31',
      category: 'kos',
      status: 'completed',
      sort_by: 'total_amount',
      sort_dir: 'asc',
    };

    const saveFav = await reqJson(port, 'POST', '/api/reports/favorites', tenantToken, {
      name: `Favorit Kos Maret ${tag}`,
      filters: favFilters,
    });
    assert.strictEqual(saveFav.status, 201);
    const favId = saveFav.body.id;
    created.favorites.push(favId);

    // Pengguna lain (adminUser) tidak boleh melihat, membuka, atau menghapus favorit milik tenant
    const adminListFavs = await reqJson(port, 'GET', '/api/reports/favorites', adminToken);
    assert.strictEqual(adminListFavs.status, 200);
    assert(!adminListFavs.body.some((f) => f.id === favId), 'Favorit milik tenant tidak boleh terlihat pengguna lain');

    const adminRunOther = await reqJson(port, 'GET', `/api/reports/favorites/${favId}/run`, adminToken);
    assert.strictEqual(adminRunOther.status, 404, 'Pengguna lain tidak boleh membuka favorit milik orang lain');

    const adminDelOther = await reqJson(port, 'DELETE', `/api/reports/favorites/${favId}`, adminToken);
    assert.strictEqual(adminDelOther.status, 404, 'Pengguna lain tidak boleh menghapus favorit milik orang lain');

    // Membuka favorit milik sendiri menghasilkan data yang identik dengan penyaring asli
    const qs = new URLSearchParams(favFilters).toString();
    const directRes = await reqJson(port, 'GET', `/api/reports/transactions?${qs}`, tenantToken);
    const favRunRes = await reqJson(port, 'GET', `/api/reports/favorites/${favId}/run`, tenantToken);
    assert.strictEqual(directRes.status, 200);
    assert.strictEqual(favRunRes.status, 200);
    assert.deepStrictEqual(favRunRes.body.summary, directRes.body.summary, 'Ringkasan favorit harus identik dengan penyaring asli');
    assert.deepStrictEqual(favRunRes.body.rows, directRes.body.rows, 'Baris data favorit harus identik dengan penyaring asli');
    assert.strictEqual(favRunRes.body.summary.count, 1);
    assert.strictEqual(favRunRes.body.summary.total_amount, 1200000);
    console.log('OK Fitur 105: Laporan favorit pribadi terisolasi per pengguna & hasilnya identik dengan penyaring asli');

    console.log('\nSEMUA UJI FITUR 104 & 105 LULUS 100%!');
  } finally {
    for (const id of created.favorites) await db.query('DELETE FROM report_favorites WHERE id=?', [id]).catch(() => {});
    for (const id of created.outbox) await db.query('DELETE FROM report_email_outbox WHERE id=?', [id]).catch(() => {});
    for (const id of created.schedules) await db.query('DELETE FROM report_schedules WHERE id=?', [id]).catch(() => {});
    for (const jti of created.jtis) await db.query('DELETE FROM user_sessions WHERE jti=?', [jti]).catch(() => {});
    for (const id of created.invoices) {
      await db.query('DELETE FROM rental_invoice_items WHERE invoice_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM rental_invoices WHERE id=?', [id]).catch(() => {});
    }
    for (const id of created.props) await db.query('DELETE FROM properties WHERE id=?', [id]).catch(() => {});
    for (const id of created.users) {
      await db.query('DELETE FROM notifications WHERE user_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM users WHERE id=?', [id]).catch(() => {});
    }
    server.close();
    await db.pool.end();
  }
})().catch((e) => {
  console.error('GAGAL UJI FITUR 104 & 105:', e);
  process.exit(1);
});
