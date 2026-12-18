/**
 * API Integrasi Layanan & REST API v1 SIMKOS:
 * Mencakup Fitur 129, 130, 131, 132, 133, 134, 135, 136, 137, dan 138.
 */
const router = require('express').Router();
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const db = require('../config/db');
const { auth, role } = require('../middleware/auth');
const { hashApiKey, authOrApiKey, rateLimitPerCaller } = require('../middleware/apiKeyAuth');
const { sendMail } = require('../utils/notify');

function httpRequestJson(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = 4000 } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      return reject(new Error('URL tujuan tidak valid'));
    }
    const lib = parsed.protocol === 'https:' ? https : http;
    const payload = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const req = lib.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        timeout: timeoutMs,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(data); } catch {}
          resolve({ status: res.statusCode, raw: data, json });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('HTTP timeout'));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// =====================================================================
// Fitur 131: Dokumentasi API (OpenAPI JSON + contoh curl siap jalan)
// =====================================================================
const API_DOCS = {
  openapi: '3.0.3',
  info: {
    title: 'SIMKOS REST & Integration API',
    version: '1.0.0',
    description: 'Dokumentasi resmi REST API entitas utama, Kunci API, Webhook HMAC, Outbox Surel, Layanan Publik, Impor Eksternal, dan Antrean Pekerjaan.',
  },
  endpoints: [
    {
      method: 'GET',
      path: '/api/v1/properties',
      auth: 'Bearer JWT atau X-API-Key',
      status_codes: [200, 401, 429],
      example_curl: 'curl -H "X-API-Key: sk_simkos_xxx" http://localhost:5000/api/v1/properties',
      response_example: { count: 1, items: [{ id: 1, name: 'Kos Melati', type: 'kos', city: 'Bandar Lampung', address: 'Jl. Z.A. Pagar Alam' }] },
    },
    {
      method: 'GET',
      path: '/api/v1/properties/:id',
      auth: 'Bearer JWT atau X-API-Key',
      status_codes: [200, 401, 404, 429],
      example_curl: 'curl -H "X-API-Key: sk_simkos_xxx" http://localhost:5000/api/v1/properties/1',
      response_example: { item: { id: 1, name: 'Kos Melati', type: 'kos', city: 'Bandar Lampung', address: 'Jl. Z.A. Pagar Alam' } },
    },
    {
      method: 'POST',
      path: '/api/v1/properties',
      auth: 'Bearer JWT atau X-API-Key (peran super_admin/tenant, scope write)',
      status_codes: [201, 400, 401, 403, 429],
      example_curl: 'curl -X POST -H "X-API-Key: sk_simkos_xxx" -H "Content-Type: application/json" -d \'{"name":"Kos Baru","type":"kos","address":"Jl. Merdeka","city":"Bandar Lampung"}\' http://localhost:5000/api/v1/properties',
      response_example: { item: { id: 10, name: 'Kos Baru', type: 'kos', city: 'Bandar Lampung', address: 'Jl. Merdeka' } },
    },
    {
      method: 'PUT',
      path: '/api/v1/properties/:id',
      auth: 'Bearer JWT atau X-API-Key (peran super_admin/tenant, scope write)',
      status_codes: [200, 400, 401, 403, 404, 429],
      example_curl: 'curl -X PUT -H "X-API-Key: sk_simkos_xxx" -H "Content-Type: application/json" -d \'{"name":"Kos Diperbarui"}\' http://localhost:5000/api/v1/properties/10',
      response_example: { item: { id: 10, name: 'Kos Diperbarui', type: 'kos', city: 'Bandar Lampung', address: 'Jl. Merdeka' } },
    },
    {
      method: 'DELETE',
      path: '/api/v1/properties/:id',
      auth: 'Bearer JWT atau X-API-Key (peran super_admin/tenant, scope write)',
      status_codes: [200, 401, 403, 404, 429],
      example_curl: 'curl -X DELETE -H "X-API-Key: sk_simkos_xxx" http://localhost:5000/api/v1/properties/10',
      response_example: { deleted: true, id: 10 },
    },
    {
      method: 'POST',
      path: '/api/integrations/api-keys',
      auth: 'Bearer JWT',
      status_codes: [201, 400, 401],
      example_curl: 'curl -X POST -H "Authorization: Bearer <JWT>" -H "Content-Type: application/json" -d \'{"name":"Integrasi Mobile","rate_limit_per_min":30}\' http://localhost:5000/api/integrations/api-keys',
      response_example: { id: 1, name: 'Integrasi Mobile', key_prefix: 'sk_simkos_ab12', api_key: 'sk_simkos_...(tampil sekali)' },
    },
    {
      method: 'GET',
      path: '/api/integrations/public/exchange-rates',
      auth: 'Publik / opsional',
      status_codes: [200],
      example_curl: 'curl "http://localhost:5000/api/integrations/public/exchange-rates?base=USD"',
      response_example: { base: 'USD', cached: true, degraded: false, rates: { IDR: 16200, USD: 1 } },
    },
    {
      method: 'POST',
      path: '/api/integrations/jobs',
      auth: 'Bearer JWT',
      status_codes: [201, 400, 401],
      example_curl: 'curl -X POST -H "Authorization: Bearer <JWT>" -H "Content-Type: application/json" -d \'{"job_type":"heavy_report_export","payload":{"period":"2026-05"}}\' http://localhost:5000/api/integrations/jobs',
      response_example: { job: { id: 1, job_type: 'heavy_report_export', status: 'queued' } },
    },
  ],
};

router.get('/v1/docs', (req, res) => {
  res.json(API_DOCS);
});

// =====================================================================
// Fitur 129, 130, 137: REST API v1 entitas utama (/api/v1/properties)
// =====================================================================
const v1RateLimit = rateLimitPerCaller(60, 60000);

function requireWriteAccess(req, res, next) {
  if (!['super_admin', 'tenant'].includes(req.user?.role)) {
    return res.status(403).json({ message: 'Peran Anda hanya diizinkan membaca data melalui API' });
  }
  if (req.apiKeyMeta && !req.apiKeyMeta.scopes.includes('write')) {
    return res.status(403).json({ message: 'Kunci API tidak memiliki izin tulis (write)' });
  }
  next();
}

router.get('/v1/properties', authOrApiKey, v1RateLimit, async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [rows] = await db.query(
    `SELECT id, name, type, address, city, created_at
     FROM properties
     WHERE org_id = ? AND deleted_at IS NULL
     ORDER BY id DESC LIMIT 100`,
    [orgId]
  );
  res.json({ count: rows.length, items: rows });
});

router.get('/v1/properties/:id', authOrApiKey, v1RateLimit, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'ID properti harus berupa angka bulat positif' });
  const [rows] = await db.query(
    'SELECT id, name, type, address, city, created_at FROM properties WHERE id = ? AND org_id = ? AND deleted_at IS NULL LIMIT 1',
    [id, Number(req.user.org_id || 1)]
  );
  if (!rows.length) return res.status(404).json({ message: 'Properti tidak ditemukan' });
  res.json({ item: rows[0] });
});

router.post('/v1/properties', authOrApiKey, v1RateLimit, requireWriteAccess, async (req, res) => {
  const name = String(req.body.name || '').trim();
  const type = String(req.body.type || '').trim().toLowerCase();
  const address = String(req.body.address || '').trim();
  const city = String(req.body.city || '').trim();
  if (!name || !['kos', 'kontrakan'].includes(type) || !address || !city) {
    return res.status(400).json({ message: 'name, type (kos/kontrakan), address, dan city wajib diisi valid' });
  }

  const orgId = Number(req.user.org_id || 1);
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO properties (org_id, tenant_id, name, type, address, city)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, type, address, city, created_at`,
      [orgId, req.user.id, name, type, address, city]
    );
    const prop = ins.rows[0];

    // Fitur 133: Masukkan notifikasi surel ke tabel outbox dalam transaksi yang sama
    if (req.user.email) {
      await client.query(
        `INSERT INTO email_outbox (org_id, idempotency_key, to_email, subject, body, status)
         VALUES ($1, $2, $3, $4, $5, 'pending') ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          orgId,
          `prop-created-${prop.id}`,
          req.user.email,
          `[SIMKOS] Properti Baru Terdaftar: ${prop.name}`,
          `Properti ${prop.name} (${prop.type}, ${prop.city}) berhasil ditambahkan melalui REST API v1.`,
        ]
      );
    }
    await client.query('COMMIT');
    res.status(201).json({ item: prop });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
});

router.put('/v1/properties/:id', authOrApiKey, v1RateLimit, requireWriteAccess, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'ID properti tidak valid' });
  const name = req.body.name !== undefined ? String(req.body.name).trim() : null;
  const city = req.body.city !== undefined ? String(req.body.city).trim() : null;
  if (name !== null && !name) return res.status(400).json({ message: 'Nama properti tidak boleh kosong' });

  const [rows] = await db.query(
    `UPDATE properties
     SET name = COALESCE(?, name), city = COALESCE(?, city)
     WHERE id = ? AND org_id = ? AND deleted_at IS NULL
     RETURNING id, name, type, address, city, created_at`,
    [name, city, id, Number(req.user.org_id || 1)]
  );
  if (!rows.length) return res.status(404).json({ message: 'Properti tidak ditemukan' });
  res.json({ item: rows[0] });
});

router.delete('/v1/properties/:id', authOrApiKey, v1RateLimit, requireWriteAccess, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'ID properti tidak valid' });
  const [, raw] = await db.query(
    'UPDATE properties SET deleted_at = NOW() WHERE id = ? AND org_id = ? AND deleted_at IS NULL',
    [id, Number(req.user.org_id || 1)]
  );
  if (!raw.rowCount) return res.status(404).json({ message: 'Properti tidak ditemukan' });
  res.json({ deleted: true, id });
});

// =====================================================================
// Fitur 134: Integrasi layanan publik (kurs mata uang) dengan cache TTL & fallback bila mati
// =====================================================================
const FALLBACK_RATES = { USD: 1, IDR: 16200, SGD: 1.34, MYR: 4.45, EUR: 0.92 };

router.get('/integrations/public/exchange-rates', async (req, res) => {
  const base = String(req.query.base || 'USD').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6) || 'USD';
  const cacheKey = `fx_rates:${base}`;
  const bypassCache = req.query.bypass_cache === '1';
  const providerUrl = req.query.provider_url
    ? String(req.query.provider_url)
    : `https://open.er-api.com/v6/latest/${base}`;

  // 1. Cek cache yang masih berlaku
  if (!bypassCache) {
    const [cached] = await db.query(
      'SELECT payload_json, fetched_at, expires_at FROM public_api_cache WHERE cache_key = ? AND expires_at > NOW() LIMIT 1',
      [cacheKey]
    );
    if (cached.length) {
      return res.json({
        base,
        cached: true,
        degraded: false,
        fetched_at: cached[0].fetched_at,
        expires_at: cached[0].expires_at,
        rates: cached[0].payload_json,
      });
    }
  }

  // 2. Hubungi layanan publik eksternal dengan penanganan gagal yang ramah (graceful fallback)
  try {
    const ext = await httpRequestJson(providerUrl, { method: 'GET', timeoutMs: 2500 });
    if (ext.status >= 200 && ext.status < 300 && ext.json && ext.json.rates) {
      const subset = {
        USD: ext.json.rates.USD ?? 1,
        IDR: ext.json.rates.IDR ?? FALLBACK_RATES.IDR,
        SGD: ext.json.rates.SGD ?? FALLBACK_RATES.SGD,
        MYR: ext.json.rates.MYR ?? FALLBACK_RATES.MYR,
        EUR: ext.json.rates.EUR ?? FALLBACK_RATES.EUR,
      };
      await db.query(
        `INSERT INTO public_api_cache (cache_key, provider_name, payload_json, fetched_at, expires_at)
         VALUES (?, 'open-er-api', ?::jsonb, NOW(), NOW() + INTERVAL '1 hour')
         ON CONFLICT (cache_key)
         DO UPDATE SET payload_json = EXCLUDED.payload_json, fetched_at = NOW(), expires_at = NOW() + INTERVAL '1 hour'
         RETURNING cache_key`,
        [cacheKey, JSON.stringify(subset)]
      );
      return res.json({
        base,
        cached: false,
        degraded: false,
        provider: 'open-er-api',
        rates: subset,
      });
    }
    throw new Error(`HTTP ${ext.status}`);
  } catch (err) {
    // Jika layanan publik mati, gunakan cache basi (bila ada) atau nilai cadangan tanpa merusak halaman!
    const [stale] = await db.query('SELECT payload_json, fetched_at FROM public_api_cache WHERE cache_key = ? LIMIT 1', [cacheKey]);
    return res.json({
      base,
      cached: stale.length > 0,
      degraded: true,
      note: `Layanan kurs eksternal sedang tidak dapat dijangkau (${err.message}); menggunakan data cadangan.`,
      rates: stale.length ? stale[0].payload_json : FALLBACK_RATES,
    });
  }
});

// =====================================================================
// Fitur 130: Kelola Kunci API per pengguna (hash SHA-256, tampil sekali saat dibuat)
// =====================================================================
router.get('/integrations/api-keys', auth, async (req, res) => {
  const [rows] = await db.query(
    `SELECT id, name, key_prefix, scopes, rate_limit_per_min, revoked, revoked_at, last_used_at, created_at
     FROM api_keys
     WHERE user_id = ?
     ORDER BY id DESC`,
    [req.user.id]
  );
  res.json(rows);
});

router.post('/integrations/api-keys', auth, async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ message: 'Nama kunci API wajib diisi' });
  const scopes = String(req.body.scopes || 'read,write').trim();
  const rateLimit = Math.min(Math.max(Number(req.body.rate_limit_per_min || 30), 1), 1000);

  const rawKey = `sk_simkos_${crypto.randomBytes(24).toString('hex')}`;
  const keyPrefix = rawKey.slice(0, 16);
  const keyHash = hashApiKey(rawKey);

  const [ins] = await db.query(
    `INSERT INTO api_keys (org_id, user_id, name, key_prefix, key_hash, scopes, rate_limit_per_min)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     RETURNING id, name, key_prefix, scopes, rate_limit_per_min, created_at`,
    [Number(req.user.org_id || 1), req.user.id, name, keyPrefix, keyHash, scopes, rateLimit]
  );

  // Kunci asli HANYA ditampilkan sekali di respons pembuatan ini dan tidak pernah disimpan mentah di DB!
  res.status(201).json({
    ...ins.rows[0],
    api_key: rawKey,
    warning: 'Simpan kunci API ini sekarang; kunci asli tidak dapat dilihat kembali.',
  });
});

router.delete('/integrations/api-keys/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const [, raw] = await db.query(
    'UPDATE api_keys SET revoked = TRUE, revoked_at = NOW() WHERE id = ? AND user_id = ? AND revoked = FALSE',
    [id, req.user.id]
  );
  if (!raw.rowCount) return res.status(404).json({ message: 'Kunci API tidak ditemukan atau sudah dicabut' });
  res.json({ revoked: true, id });
});

// =====================================================================
// Fitur 132: Webhook keluar bertanda tangan HMAC-SHA256 & backoff bertingkat
// =====================================================================
const BACKOFF_SCHEDULE_SEC = [60, 300, 1800, 3600];

router.post('/integrations/webhooks', auth, role('super_admin', 'tenant'), async (req, res) => {
  const targetUrl = String(req.body.target_url || '').trim();
  const secret = String(req.body.secret || crypto.randomBytes(16).toString('hex')).trim();
  const eventTypes = String(req.body.event_types || 'property.created,invoice.created').trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    return res.status(400).json({ message: 'target_url wajib diawali http:// atau https://' });
  }
  const [ins] = await db.query(
    `INSERT INTO outbound_webhooks (org_id, target_url, secret, event_types, created_by)
     VALUES (?, ?, ?, ?, ?) RETURNING *`,
    [Number(req.user.org_id || 1), targetUrl, secret, eventTypes, req.user.id]
  );
  res.status(201).json(ins.rows[0]);
});

router.post('/integrations/webhooks/dispatch', auth, role('super_admin', 'tenant'), async (req, res) => {
  const webhookId = Number(req.body.webhook_id);
  const eventName = String(req.body.event_name || 'property.created').trim();
  const payload = req.body.payload || { event: eventName, timestamp: new Date().toISOString() };
  const maxAttempts = Math.min(Math.max(Number(req.body.max_attempts || 3), 1), 5);

  const [whs] = await db.query('SELECT * FROM outbound_webhooks WHERE id = ? AND is_active = TRUE LIMIT 1', [webhookId]);
  if (!whs.length) return res.status(404).json({ message: 'Webhook tidak ditemukan' });

  const bodyStr = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', whs[0].secret).update(bodyStr, 'utf8').digest('hex');

  const [ins] = await db.query(
    `INSERT INTO webhook_deliveries (webhook_id, event_name, payload_json, signature_hmac, status, attempts, max_attempts, next_retry_at)
     VALUES (?, ?, ?::jsonb, ?, 'pending', 0, ?, NOW()) RETURNING *`,
    [webhookId, eventName, bodyStr, sig, maxAttempts]
  );
  res.status(201).json(ins.rows[0]);
});

router.post('/integrations/webhooks/process', auth, role('super_admin', 'tenant'), async (req, res) => {
  const deliveryId = req.body.delivery_id ? Number(req.body.delivery_id) : null;
  const immediateRetry = Boolean(req.body.immediate_retry);

  const [items] = await db.query(
    deliveryId
      ? `SELECT d.*, w.target_url, w.secret
         FROM webhook_deliveries d JOIN outbound_webhooks w ON w.id = d.webhook_id
         WHERE d.id = ? AND d.status IN ('pending','retrying') AND d.attempts < d.max_attempts AND d.next_retry_at <= NOW()`
      : `SELECT d.*, w.target_url, w.secret
         FROM webhook_deliveries d JOIN outbound_webhooks w ON w.id = d.webhook_id
         WHERE d.status IN ('pending','retrying') AND d.attempts < d.max_attempts AND d.next_retry_at <= NOW()
         ORDER BY d.id ASC LIMIT 20`,
    deliveryId ? [deliveryId] : []
  );

  const results = [];
  for (const item of items) {
    const bodyStr = JSON.stringify(item.payload_json);
    const sig = crypto.createHmac('sha256', item.secret).update(bodyStr, 'utf8').digest('hex');
    const nextAttempt = Number(item.attempts || 0) + 1;

    try {
      const resp = await httpRequestJson(item.target_url, {
        method: 'POST',
        headers: {
          'X-SIMKOS-Event': item.event_name,
          'X-SIMKOS-Signature': `sha256=${sig}`,
        },
        body: bodyStr,
        timeoutMs: 3000,
      });

      if (resp.status >= 200 && resp.status < 300) {
        await db.query(
          `UPDATE webhook_deliveries
           SET attempts = ?, status = 'delivered', http_status = ?, delivered_at = NOW(), last_error = NULL
           WHERE id = ?`,
          [nextAttempt, resp.status, item.id]
        );
        results.push({ id: item.id, status: 'delivered', attempts: nextAttempt, http_status: resp.status });
      } else {
        throw new Error(`HTTP ${resp.status}`);
      }
    } catch (err) {
      const reachedLimit = nextAttempt >= Number(item.max_attempts || 3);
      const backoffSec = BACKOFF_SCHEDULE_SEC[Math.min(nextAttempt - 1, BACKOFF_SCHEDULE_SEC.length - 1)];
      const delaySec = immediateRetry ? 0 : backoffSec;
      const nextStatus = reachedLimit ? 'failed' : 'retrying';

      await db.query(
        `UPDATE webhook_deliveries
         SET attempts = ?, status = ?, backoff_seconds = ?, last_error = ?, next_retry_at = NOW() + make_interval(secs => ?)
         WHERE id = ?`,
        [nextAttempt, nextStatus, backoffSec, err.message, delaySec, item.id]
      );
      results.push({
        id: item.id,
        status: nextStatus,
        attempts: nextAttempt,
        max_attempts: item.max_attempts,
        backoff_seconds: backoffSec,
        last_error: err.message,
      });
    }
  }
  res.json({ processed: results.length, results });
});

// =====================================================================
// Fitur 133: Antrean surel keluar (outbox + FOR UPDATE SKIP LOCKED tahan pekerja ganda)
// =====================================================================
router.post('/integrations/email-outbox', auth, async (req, res) => {
  const toEmail = String(req.body.to_email || '').trim();
  const subject = String(req.body.subject || '').trim();
  const body = String(req.body.body || '').trim();
  const idemKey = req.body.idempotency_key ? String(req.body.idempotency_key).trim() : null;
  if (!toEmail || !subject || !body) {
    return res.status(400).json({ message: 'to_email, subject, dan body wajib diisi' });
  }
  const [ins] = await db.query(
    `INSERT INTO email_outbox (org_id, idempotency_key, to_email, subject, body, status)
     VALUES (?, ?, ?, ?, ?, 'pending')
     ON CONFLICT (idempotency_key) DO UPDATE SET subject = email_outbox.subject
     RETURNING *`,
    [Number(req.user.org_id || 1), idemKey, toEmail, subject, body]
  );
  res.status(201).json(ins.rows[0]);
});

router.post('/integrations/email-outbox/process', auth, role('super_admin', 'tenant'), async (req, res) => {
  const targetId = req.body.outbox_id ? Number(req.body.outbox_id) : null;
  const simulateFail = Boolean(req.body.simulate_fail);
  const holdMs = Math.min(Math.max(Number(req.body.hold_ms || 0), 0), 300);

  // Klaim baris secara atomik dengan FOR UPDATE SKIP LOCKED agar 2 worker paralel tidak pernah mengirim surel yang sama!
  const client = await db.pool.connect();
  let claimed = [];
  try {
    await client.query('BEGIN');
    const selSql = targetId
      ? `SELECT * FROM email_outbox
         WHERE id = $1 AND status IN ('pending','retrying') AND attempts < max_attempts AND next_retry_at <= NOW()
         FOR UPDATE SKIP LOCKED`
      : `SELECT * FROM email_outbox
         WHERE status IN ('pending','retrying') AND attempts < max_attempts AND next_retry_at <= NOW()
         ORDER BY id ASC LIMIT 10
         FOR UPDATE SKIP LOCKED`;
    const sel = await client.query(selSql, targetId ? [targetId] : []);
    for (const row of sel.rows) {
      await client.query("UPDATE email_outbox SET status = 'processing' WHERE id = $1", [row.id]);
      claimed.push(row);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  const results = [];
  for (const item of claimed) {
    if (holdMs > 0) await new Promise((r) => setTimeout(r, holdMs));
    const nextAttempt = Number(item.attempts || 0) + 1;
    if (simulateFail) {
      const reachedLimit = nextAttempt >= Number(item.max_attempts || 3);
      const nextStatus = reachedLimit ? 'failed' : 'retrying';
      await db.query(
        `UPDATE email_outbox SET attempts = ?, status = ?, last_error = 'Simulasi gagal kirim SMTP', next_retry_at = NOW() WHERE id = ?`,
        [nextAttempt, nextStatus, item.id]
      );
      results.push({ id: item.id, status: nextStatus, attempts: nextAttempt });
    } else {
      await sendMail({ to: item.to_email, subject: item.subject, text: item.body });
      await db.query(
        `UPDATE email_outbox SET attempts = ?, status = 'sent', sent_at = NOW(), last_error = NULL WHERE id = ?`,
        [nextAttempt, item.id]
      );
      results.push({ id: item.id, status: 'sent', attempts: nextAttempt });
    }
  }
  res.json({ claimed: claimed.length, processed: results.length, results });
});

// =====================================================================
// Fitur 135: Impor terjadwal dari API luar (idempoten & lapor baris tidak valid tanpa henti)
// =====================================================================
router.post('/integrations/external-import/run', auth, role('super_admin', 'tenant'), async (req, res) => {
  const sourceUrl = String(req.body.source_url || '').trim();
  if (!/^https?:\/\//i.test(sourceUrl)) {
    return res.status(400).json({ message: 'source_url wajib valid (http/https)' });
  }
  const ext = await httpRequestJson(sourceUrl, { method: 'GET', timeoutMs: 4000 });
  if (ext.status < 200 || ext.status >= 300 || !Array.isArray(ext.json?.items || ext.json)) {
    return res.status(502).json({ message: 'Sumber API luar tidak mengembalikan daftar JSON yang valid' });
  }

  const rows = Array.isArray(ext.json) ? ext.json : ext.json.items;
  const orgId = Number(req.user.org_id || 1);
  let inserted = 0;
  let updated = 0;
  const errors = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || {};
    const externalId = String(r.external_id || '').trim();
    const name = String(r.name || '').trim();
    const city = String(r.city || '').trim();
    const propType = String(r.property_type || '').trim().toLowerCase();
    const price = Number(r.price);

    if (!externalId || !name || !city || !['kos', 'kontrakan'].includes(propType) || !(price >= 0)) {
      errors.push({ row_index: i + 1, external_id: externalId || null, reason: 'Field wajib kosong, tipe tidak valid, atau harga negatif' });
      continue;
    }

    const [exists] = await db.query(
      'SELECT id FROM external_partner_listings WHERE org_id = ? AND external_id = ? LIMIT 1',
      [orgId, externalId]
    );
    await db.query(
      `INSERT INTO external_partner_listings (org_id, external_id, name, city, property_type, price, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())
       ON CONFLICT (org_id, external_id)
       DO UPDATE SET name = EXCLUDED.name, city = EXCLUDED.city, property_type = EXCLUDED.property_type, price = EXCLUDED.price, synced_at = NOW()`,
      [orgId, externalId, name, city, propType, price]
    );
    if (exists.length) updated += 1;
    else inserted += 1;
  }

  const [runIns] = await db.query(
    `INSERT INTO external_import_runs (org_id, source_url, total_rows, inserted_count, updated_count, invalid_count, errors_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?::jsonb, 'completed') RETURNING *`,
    [orgId, sourceUrl, rows.length, inserted, updated, errors.length, JSON.stringify(errors)]
  );
  res.json(runIns.rows[0]);
});

// =====================================================================
// Fitur 136: Antrean pekerjaan latar (background jobs) + status + retry batas
// =====================================================================
router.post('/integrations/jobs', auth, async (req, res) => {
  const jobType = String(req.body.job_type || 'heavy_report_export').trim();
  const payload = req.body.payload || {};
  const maxAttempts = Math.min(Math.max(Number(req.body.max_attempts || 3), 1), 5);

  const [ins] = await db.query(
    `INSERT INTO background_jobs (org_id, user_id, job_type, payload_json, status, attempts, max_attempts, next_retry_at)
     VALUES (?, ?, ?, ?::jsonb, 'queued', 0, ?, NOW()) RETURNING *`,
    [Number(req.user.org_id || 1), req.user.id, jobType, JSON.stringify(payload), maxAttempts]
  );
  res.status(201).json({ job: ins.rows[0] });
});

router.get('/integrations/jobs/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await db.query(
    'SELECT * FROM background_jobs WHERE id = ? AND (user_id = ? OR ? = \'super_admin\') LIMIT 1',
    [id, req.user.id, req.user.role]
  );
  if (!rows.length) return res.status(404).json({ message: 'Pekerjaan tidak ditemukan' });
  res.json({ job: rows[0] });
});

router.post('/integrations/jobs/process', auth, role('super_admin', 'tenant'), async (req, res) => {
  const jobId = req.body.job_id ? Number(req.body.job_id) : null;
  const client = await db.pool.connect();
  let claimed = [];
  try {
    await client.query('BEGIN');
    const sel = await client.query(
      jobId
        ? `SELECT * FROM background_jobs WHERE id = $1 AND status IN ('queued','retrying') AND attempts < max_attempts AND next_retry_at <= NOW() FOR UPDATE SKIP LOCKED`
        : `SELECT * FROM background_jobs WHERE status IN ('queued','retrying') AND attempts < max_attempts AND next_retry_at <= NOW() ORDER BY id ASC LIMIT 5 FOR UPDATE SKIP LOCKED`,
      jobId ? [jobId] : []
    );
    for (const row of sel.rows) {
      await client.query("UPDATE background_jobs SET status = 'running', started_at = NOW() WHERE id = $1", [row.id]);
      claimed.push(row);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  const results = [];
  for (const job of claimed) {
    const nextAttempt = Number(job.attempts || 0) + 1;
    const shouldFail = Boolean(job.payload_json?.simulate_fail);
    if (shouldFail) {
      const reachedLimit = nextAttempt >= Number(job.max_attempts || 3);
      const nextStatus = reachedLimit ? 'failed' : 'retrying';
      await db.query(
        `UPDATE background_jobs
         SET attempts = ?, status = ?, last_error = ?, finished_at = CASE WHEN $2::varchar = 'failed' THEN NOW() ELSE NULL END, next_retry_at = NOW()
         WHERE id = ?`,
        [nextAttempt, nextStatus, `Pekerjaan gagal pada percobaan ke-${nextAttempt}`, job.id]
      );
      results.push({ id: job.id, status: nextStatus, attempts: nextAttempt, max_attempts: job.max_attempts });
    } else {
      const resultObj = { processed_type: job.job_type, finished_at: new Date().toISOString(), ok: true };
      await db.query(
        `UPDATE background_jobs SET attempts = ?, status = 'completed', result_json = ?::jsonb, finished_at = NOW(), last_error = NULL WHERE id = ?`,
        [nextAttempt, JSON.stringify(resultObj), job.id]
      );
      results.push({ id: job.id, status: 'completed', attempts: nextAttempt, result: resultObj });
    }
  }
  res.json({ processed: results.length, results });
});

module.exports = router;
