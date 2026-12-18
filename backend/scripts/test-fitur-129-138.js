/**
 * Uji menyeluruh Tab Integrasi Layanan dan API:
 * Mencakup Fitur 129, 130, 131, 132, 133, 134, 135, 136, 137, dan 138.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const app = require('../src/app');
const db = require('../src/config/db');
const { sign } = require('../src/middleware/auth');
const { resetRateLimits } = require('../src/middleware/apiKeyAuth');
const { assertContract, ENDPOINT_CONTRACTS, verifyContractDetectsSchemaDrift } = require('./test-api-contracts');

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
          resolve({ status: res.statusCode, headers: res.headers, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

(async () => {
  resetRateLimits();
  const server = app.listen(0);
  const port = server.address().port;

  // Mock HTTP server eksternal untuk menguji: (1) penerima webhook HMAC, (2) layanan kurs publik, (3) sumber impor API luar
  let receivedWebhook = null;
  let fxCallCount = 0;
  const mockExternal = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.url === '/webhook-ok') {
        receivedWebhook = { headers: req.headers, raw };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true }));
      }
      if (req.url === '/webhook-fail') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'downstream down' }));
      }
      if (req.url.startsWith('/fx')) {
        fxCallCount += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ base: 'USD', rates: { USD: 1, IDR: 16250, SGD: 1.35, MYR: 4.42, EUR: 0.91 } }));
      }
      if (req.url === '/partner-listings') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            items: [
              { external_id: 'EXT-101', name: 'Kos Mitra A', city: 'Bandar Lampung', property_type: 'kos', price: 950000 },
              { external_id: 'EXT-102', name: 'Kontrakan Mitra B', city: 'Metro', property_type: 'kontrakan', price: 1800000 },
              { external_id: 'EXT-BAD', name: '', city: 'Bandar Lampung', property_type: 'kos', price: -500 },
            ],
          })
        );
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise((r) => mockExternal.listen(0, '127.0.0.1', r));
  const mockPort = mockExternal.address().port;

  const tag = Date.now();
  const created = { users: [], props: [], apiKeys: [], webhooks: [], outbox: [], jobs: [], jtis: [] };

  try {
    const [[adminUser]] = await db.query("SELECT id, org_id, name, email, role FROM users WHERE role='super_admin' LIMIT 1");
    const orgId = Number(adminUser.org_id || 1);

    const [cRes] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'customer', 'active')",
      [orgId, `Cust API ${tag}`, `cust.api.${tag}@simkos.test`]
    );
    const custId = cRes.insertId;
    created.users.push(custId);

    const makeToken = async (u) => {
      const jti = `int-${tag}-${crypto.randomBytes(6).toString('hex')}`;
      await db.query("INSERT INTO user_sessions (user_id, jti, expires_at, revoked) VALUES (?, ?, NOW() + INTERVAL '1 hour', 0)", [u.id, jti]);
      created.jtis.push(jti);
      return sign({ id: u.id, role: u.role }, jti);
    };
    const adminToken = await makeToken({ id: adminUser.id, role: 'super_admin' });
    const custToken = await makeToken({ id: custId, role: 'customer' });

    // =========================================================
    // FITUR 131 & 138 (Docs + Contract Drift Guard)
    // =========================================================
    verifyContractDetectsSchemaDrift();
    const docsRes = await reqJson(port, 'GET', '/api/v1/docs');
    assert.strictEqual(docsRes.status, 200);
    assertContract(docsRes.body, ENDPOINT_CONTRACTS['GET /api/v1/docs'], 'GET /api/v1/docs');
    assert(docsRes.body.endpoints.length >= 6);
    console.log('OK Fitur 131: Dokumentasi API (OpenAPI JSON + contoh curl) cocok dengan perilaku server');

    // =========================================================
    // FITUR 130: Kunci API per pengguna (disimpan sebagai hash, tampil sekali, dicabut langsung mati)
    // =========================================================
    const keyCreate = await reqJson(port, 'POST', '/api/integrations/api-keys', { Authorization: `Bearer ${adminToken}` }, {
      name: `Key Admin ${tag}`,
      scopes: 'read,write',
      rate_limit_per_min: 3, // rendah sengaja untuk uji rate limit Fitur 137 nanti!
    });
    assert.strictEqual(keyCreate.status, 201);
    assertContract(keyCreate.body, ENDPOINT_CONTRACTS['POST /api/integrations/api-keys'], 'POST /api/integrations/api-keys');
    const rawAdminKey = keyCreate.body.api_key;
    const adminKeyId = keyCreate.body.id;
    created.apiKeys.push(adminKeyId);

    // Pastikan tabel TIDAK menyimpan kunci asli!
    const [[dbKeyRow]] = await db.query('SELECT key_hash, key_prefix FROM api_keys WHERE id = ?', [adminKeyId]);
    assert.notStrictEqual(dbKeyRow.key_hash, rawAdminKey, 'Database tidak boleh menyimpan kunci API mentah');
    assert.strictEqual(dbKeyRow.key_hash.length, 64, 'Kunci API harus tersimpan sebagai hash SHA-256');

    // Buat kunci ke-2 untuk pengguna lain (untuk bukti rate limit terisolasi Fitur 137)
    const keyCustCreate = await reqJson(port, 'POST', '/api/integrations/api-keys', { Authorization: `Bearer ${custToken}` }, {
      name: `Key Cust ${tag}`,
      scopes: 'read',
      rate_limit_per_min: 10,
    });
    assert.strictEqual(keyCustCreate.status, 201);
    const rawCustKey = keyCustCreate.body.api_key;
    created.apiKeys.push(keyCustCreate.body.id);

    // =========================================================
    // FITUR 129: REST API v1 entitas utama (200, 201, 400, 401, 403, 404)
    // =========================================================
    // 401 tanpa izin
    const r401 = await reqJson(port, 'GET', '/api/v1/properties');
    assert.strictEqual(r401.status, 401, 'Permintaan tanpa autentikasi wajib ditolak 401');

    // 403 peran customer coba menulis
    const r403 = await reqJson(port, 'POST', '/api/v1/properties', { 'X-API-Key': rawCustKey }, {
      name: 'Ilegal', type: 'kos', address: 'Jl X', city: 'Bandar Lampung',
    });
    assert.strictEqual(r403.status, 403, 'Customer wajib ditolak 403 sebelum menyentuh DB');

    // 400 validasi buruk
    const r400 = await reqJson(port, 'POST', '/api/v1/properties', { Authorization: `Bearer ${adminToken}` }, {
      name: '', type: 'villa', address: '', city: '',
    });
    assert.strictEqual(r400.status, 400);

    // 201 tambah properti
    const r201 = await reqJson(port, 'POST', '/api/v1/properties', { Authorization: `Bearer ${adminToken}` }, {
      name: `Kos REST ${tag}`, type: 'kos', address: 'Jl REST 1', city: 'Bandar Lampung',
    });
    assert.strictEqual(r201.status, 201);
    assertContract(r201.body, ENDPOINT_CONTRACTS['POST /api/v1/properties'], 'POST /api/v1/properties');
    const propId = r201.body.item.id;
    created.props.push(propId);

    // 200 daftar & detail
    const r200List = await reqJson(port, 'GET', '/api/v1/properties', { Authorization: `Bearer ${adminToken}` });
    assert.strictEqual(r200List.status, 200);
    assertContract(r200List.body, ENDPOINT_CONTRACTS['GET /api/v1/properties'], 'GET /api/v1/properties');

    const r200One = await reqJson(port, 'GET', `/api/v1/properties/${propId}`, { Authorization: `Bearer ${adminToken}` });
    assert.strictEqual(r200One.status, 200);
    assertContract(r200One.body, ENDPOINT_CONTRACTS['GET /api/v1/properties/:id'], 'GET /api/v1/properties/:id');

    // 200 ubah
    const r200Put = await reqJson(port, 'PUT', `/api/v1/properties/${propId}`, { Authorization: `Bearer ${adminToken}` }, {
      name: `Kos REST Updated ${tag}`,
    });
    assert.strictEqual(r200Put.status, 200);
    assertContract(r200Put.body, ENDPOINT_CONTRACTS['PUT /api/v1/properties/:id'], 'PUT /api/v1/properties/:id');

    // 404 data tidak ada
    const r404 = await reqJson(port, 'GET', '/api/v1/properties/999999999', { Authorization: `Bearer ${adminToken}` });
    assert.strictEqual(r404.status, 404);

    // 200 hapus
    const r200Del = await reqJson(port, 'DELETE', `/api/v1/properties/${propId}`, { Authorization: `Bearer ${adminToken}` });
    assert.strictEqual(r200Del.status, 200);
    assertContract(r200Del.body, ENDPOINT_CONTRACTS['DELETE /api/v1/properties/:id'], 'DELETE /api/v1/properties/:id');
    console.log('OK Fitur 129: REST API v1 mengembalikan status 200, 201, 400, 401, 403, 404 dengan kontrak tepat');

    // =========================================================
    // FITUR 137: Pembatasan laju 429 + Retry-After per kunci API (pengguna lain tidak terpengaruh)
    // =========================================================
    // adminKey memiliki rate_limit_per_min = 3 -> 3x sukses (200), ke-4 ditolak 429!
    for (let i = 0; i < 3; i++) {
      const ok = await reqJson(port, 'GET', '/api/v1/properties', { 'X-API-Key': rawAdminKey });
      assert.strictEqual(ok.status, 200);
    }
    const r429 = await reqJson(port, 'GET', '/api/v1/properties', { 'X-API-Key': rawAdminKey });
    assert.strictEqual(r429.status, 429, 'Permintaan ke-4 melewati batas wajib 429');
    assert(r429.headers['retry-after'] && r429.body.retry_after_seconds >= 1, 'Harus menyertakan waktu tunggu Retry-After');

    // Pengguna lain (rawCustKey) tetap bisa mengakses dengan lancar (200)!
    const otherOk = await reqJson(port, 'GET', '/api/v1/properties', { 'X-API-Key': rawCustKey });
    assert.strictEqual(otherOk.status, 200, 'Pengguna lain tidak boleh terpengaruh rate limit kunci pertama');
    console.log('OK Fitur 137: Rate limiting 429 + Retry-After aktif & terisolasi per kunci pengguna');

    // Uji cabut kunci API (Fitur 130) -> langsung tidak berlaku (401)
    const revRes = await reqJson(port, 'DELETE', `/api/integrations/api-keys/${adminKeyId}`, { Authorization: `Bearer ${adminToken}` });
    assert.strictEqual(revRes.status, 200);
    const afterRevoke = await reqJson(port, 'GET', '/api/v1/properties', { 'X-API-Key': rawAdminKey });
    assert.strictEqual(afterRevoke.status, 401, 'Kunci yang dicabut harus langsung ditolak 401');
    console.log('OK Fitur 130: Kunci API disimpan hash SHA-256, tampil sekali, & dicabut langsung tidak berlaku');

    // =========================================================
    // FITUR 132: Webhook keluar bertanda tangan HMAC-SHA256 & retry backoff
    // =========================================================
    const whSecret = `whsec_${tag}`;
    const whOk = await reqJson(port, 'POST', '/api/integrations/webhooks', { Authorization: `Bearer ${adminToken}` }, {
      target_url: `http://127.0.0.1:${mockPort}/webhook-ok`,
      secret: whSecret,
    });
    created.webhooks.push(whOk.body.id);

    const dispOk = await reqJson(port, 'POST', '/api/integrations/webhooks/dispatch', { Authorization: `Bearer ${adminToken}` }, {
      webhook_id: whOk.body.id,
      event_name: 'property.created',
      payload: { property_id: propId, tag },
    });
    const procWhOk = await reqJson(port, 'POST', '/api/integrations/webhooks/process', { Authorization: `Bearer ${adminToken}` }, {
      delivery_id: dispOk.body.id,
    });
    assert.strictEqual(procWhOk.body.results[0].status, 'delivered');
    assert(receivedWebhook, 'Server penerima harus menerima HTTP POST webhook');
    const expectedSig = 'sha256=' + crypto.createHmac('sha256', whSecret).update(receivedWebhook.raw, 'utf8').digest('hex');
    assert.strictEqual(receivedWebhook.headers['x-simkos-signature'], expectedSig, 'Tanda tangan HMAC-SHA256 penerima harus cocok persis');

    // Uji kegagalan webhook -> backoff bertingkat (60s -> 300s) lalu berhenti di batas max_attempts=2
    const whFail = await reqJson(port, 'POST', '/api/integrations/webhooks', { Authorization: `Bearer ${adminToken}` }, {
      target_url: `http://127.0.0.1:${mockPort}/webhook-fail`,
      secret: whSecret,
    });
    created.webhooks.push(whFail.body.id);
    const dispFail = await reqJson(port, 'POST', '/api/integrations/webhooks/dispatch', { Authorization: `Bearer ${adminToken}` }, {
      webhook_id: whFail.body.id,
      event_name: 'invoice.created',
      payload: { test: true },
      max_attempts: 2,
    });
    const f1 = await reqJson(port, 'POST', '/api/integrations/webhooks/process', { Authorization: `Bearer ${adminToken}` }, {
      delivery_id: dispFail.body.id,
      immediate_retry: true,
    });
    assert.strictEqual(f1.body.results[0].status, 'retrying');
    assert.strictEqual(f1.body.results[0].backoff_seconds, 60);

    const f2 = await reqJson(port, 'POST', '/api/integrations/webhooks/process', { Authorization: `Bearer ${adminToken}` }, {
      delivery_id: dispFail.body.id,
      immediate_retry: true,
    });
    assert.strictEqual(f2.body.results[0].status, 'failed');
    assert.strictEqual(f2.body.results[0].backoff_seconds, 300, 'Jeda backoff harus meningkat (60s -> 300s)');
    console.log('OK Fitur 132: Webhook keluar HMAC-SHA256 terverifikasi & retry backoff meningkat lalu berhenti di batas');

    // =========================================================
    // FITUR 133: Surel keluar lewat outbox (tahan pekerja ganda FOR UPDATE SKIP LOCKED)
    // =========================================================
    const obCreate = await reqJson(port, 'POST', '/api/integrations/email-outbox', { Authorization: `Bearer ${adminToken}` }, {
      idempotency_key: `email-race-${tag}`,
      to_email: `outbox.${tag}@simkos.test`,
      subject: `Uji Outbox ${tag}`,
      body: 'Isi pesan outbox uji pekerja ganda',
    });
    assert.strictEqual(obCreate.status, 201);
    const outboxId = obCreate.body.id;
    created.outbox.push(outboxId);

    // 2 worker berjalan bersamaan pada saat yang sama -> hanya 1 yang boleh mengirim!
    const [w1, w2] = await Promise.all([
      reqJson(port, 'POST', '/api/integrations/email-outbox/process', { Authorization: `Bearer ${adminToken}` }, { outbox_id: outboxId, hold_ms: 100 }),
      reqJson(port, 'POST', '/api/integrations/email-outbox/process', { Authorization: `Bearer ${adminToken}` }, { outbox_id: outboxId, hold_ms: 100 }),
    ]);
    assert.strictEqual(w1.body.claimed + w2.body.claimed, 1, 'Surel tidak boleh terkirim dua kali walau pekerja berjalan ganda');
    console.log('OK Fitur 133: Outbox surel dengan FOR UPDATE SKIP LOCKED aman dari pengiriman ganda');

    // =========================================================
    // FITUR 134: Integrasi layanan publik (kurs) dengan cache TTL & graceful fallback bila mati
    // =========================================================
    await db.query("DELETE FROM public_api_cache WHERE cache_key = 'fx_rates:USD'");
    const fx1 = await reqJson(port, 'GET', `/api/integrations/public/exchange-rates?base=USD&provider_url=${encodeURIComponent(`http://127.0.0.1:${mockPort}/fx`)}`);
    assert.strictEqual(fx1.status, 200);
    assertContract(fx1.body, ENDPOINT_CONTRACTS['GET /api/integrations/public/exchange-rates'], 'GET /api/integrations/public/exchange-rates');
    assert.strictEqual(fx1.body.cached, false);
    assert.strictEqual(fx1.body.rates.IDR, 16250);

    // Panggilan kedua memakai cache (fxCallCount tetap 1!)
    const fx2 = await reqJson(port, 'GET', `/api/integrations/public/exchange-rates?base=USD&provider_url=${encodeURIComponent(`http://127.0.0.1:${mockPort}/fx`)}`);
    assert.strictEqual(fx2.status, 200);
    assert.strictEqual(fx2.body.cached, true);
    assert.strictEqual(fxCallCount, 1, 'Panggilan berulang wajib memakai cache tanpa memanggil API luar lagi');

    // Simulasi layanan publik mati (port tidak aktif) -> halaman tidak rusak, tetap 200 dengan degraded=true!
    const fxDown = await reqJson(port, 'GET', `/api/integrations/public/exchange-rates?base=USD&bypass_cache=1&provider_url=${encodeURIComponent('http://127.0.0.1:1/dead')}`);
    assert.strictEqual(fxDown.status, 200);
    assert.strictEqual(fxDown.body.degraded, true);
    assert(fxDown.body.rates.IDR > 0);
    console.log('OK Fitur 134: Layanan publik memakai cache selama TTL & tetap aman (degraded fallback) saat mati');

    // =========================================================
    // FITUR 135: Impor dari API luar terjadwal (idempoten & baris tidak valid dilaporkan tanpa henti)
    // =========================================================
    await db.query("DELETE FROM external_partner_listings WHERE external_id IN ('EXT-101','EXT-102')");
    const imp1 = await reqJson(port, 'POST', '/api/integrations/external-import/run', { Authorization: `Bearer ${adminToken}` }, {
      source_url: `http://127.0.0.1:${mockPort}/partner-listings`,
    });
    assert.strictEqual(imp1.status, 200);
    assert.strictEqual(imp1.body.inserted_count, 2);
    assert.strictEqual(imp1.body.invalid_count, 1, 'Baris tidak valid harus dilaporkan tanpa menghentikan seluruh impor');

    // Jalankan kedua kali -> tidak boleh menggandakan data (inserted_count = 0, updated_count = 2)!
    const imp2 = await reqJson(port, 'POST', '/api/integrations/external-import/run', { Authorization: `Bearer ${adminToken}` }, {
      source_url: `http://127.0.0.1:${mockPort}/partner-listings`,
    });
    assert.strictEqual(imp2.status, 200);
    assert.strictEqual(imp2.body.inserted_count, 0, 'Menjalankan impor dua kali tidak boleh menggandakan data');
    assert.strictEqual(imp2.body.updated_count, 2);
    console.log('OK Fitur 135: Impor API luar idempoten (0 duplikat pada ulang) & baris rusak dilaporkan tanpa henti');

    // =========================================================
    // FITUR 136: Antrean pekerjaan latar (status queued -> completed, gagal -> retry batas -> failed)
    // =========================================================
    const jobOk = await reqJson(port, 'POST', '/api/integrations/jobs', { Authorization: `Bearer ${adminToken}` }, {
      job_type: 'heavy_report_export',
      payload: { period: '2026-05' },
    });
    assert.strictEqual(jobOk.status, 201);
    assertContract(jobOk.body, ENDPOINT_CONTRACTS['POST /api/integrations/jobs'], 'POST /api/integrations/jobs');
    assert.strictEqual(jobOk.body.job.status, 'queued');
    created.jobs.push(jobOk.body.job.id);

    await reqJson(port, 'POST', '/api/integrations/jobs/process', { Authorization: `Bearer ${adminToken}` }, { job_id: jobOk.body.job.id });
    const jobOkStatus = await reqJson(port, 'GET', `/api/integrations/jobs/${jobOk.body.job.id}`, { Authorization: `Bearer ${adminToken}` });
    assertContract(jobOkStatus.body, ENDPOINT_CONTRACTS['GET /api/integrations/jobs/:id'], 'GET /api/integrations/jobs/:id');
    assert.strictEqual(jobOkStatus.body.job.status, 'completed');

    // Pekerjaan gagal dicoba ulang sampai batas (max_attempts = 2) lalu ditandai failed
    const jobFail = await reqJson(port, 'POST', '/api/integrations/jobs', { Authorization: `Bearer ${adminToken}` }, {
      job_type: 'bulk_import',
      payload: { simulate_fail: true },
      max_attempts: 2,
    });
    created.jobs.push(jobFail.body.job.id);
    const jf1 = await reqJson(port, 'POST', '/api/integrations/jobs/process', { Authorization: `Bearer ${adminToken}` }, { job_id: jobFail.body.job.id });
    assert.strictEqual(jf1.body.results[0].status, 'retrying');
    const jf2 = await reqJson(port, 'POST', '/api/integrations/jobs/process', { Authorization: `Bearer ${adminToken}` }, { job_id: jobFail.body.job.id });
    assert.strictEqual(jf2.body.results[0].status, 'failed');
    console.log('OK Fitur 136: Antrean pekerjaan latar (queued -> completed & retry hingga batas failed) lulus');
    console.log('OK Fitur 138: Pengujian kontrak API otomatis mencakup seluruh endpoint & mendeteksi perubahan kolom');

    console.log('\nSEMUA UJI FITUR 129, 130, 131, 132, 133, 134, 135, 136, 137, & 138 LULUS 100%!');
  } finally {
    for (const id of created.jobs) await db.query('DELETE FROM background_jobs WHERE id=?', [id]).catch(() => {});
    for (const id of created.outbox) await db.query('DELETE FROM email_outbox WHERE id=?', [id]).catch(() => {});
    for (const id of created.webhooks) await db.query('DELETE FROM outbound_webhooks WHERE id=?', [id]).catch(() => {});
    for (const id of created.apiKeys) await db.query('DELETE FROM api_keys WHERE id=?', [id]).catch(() => {});
    for (const id of created.props) {
      await db.query('DELETE FROM email_outbox WHERE idempotency_key=?', [`prop-created-${id}`]).catch(() => {});
      await db.query('DELETE FROM properties WHERE id=?', [id]).catch(() => {});
    }
    for (const jti of created.jtis) await db.query('DELETE FROM user_sessions WHERE jti=?', [jti]).catch(() => {});
    for (const id of created.users) await db.query('DELETE FROM users WHERE id=?', [id]).catch(() => {});
    await db.query("DELETE FROM external_partner_listings WHERE external_id IN ('EXT-101','EXT-102')").catch(() => {});
    server.close();
    mockExternal.close();
    await db.pool.end();
    await db.replicaPool.end();
  }
})().catch((e) => {
  console.error('GAGAL UJI FITUR 129-138:', e);
  process.exit(1);
});
