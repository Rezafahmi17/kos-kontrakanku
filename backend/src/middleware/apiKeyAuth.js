/**
 * Middleware Autentikasi Kunci API (Fitur 130) & Pembatasan Laju Per Kunci/Pengguna (Fitur 137)
 */
const crypto = require('crypto');
const db = require('../config/db');
const { auth } = require('./auth');
const { getUserRbac } = require('../utils/rbac');

const buckets = new Map();

function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey || ''), 'utf8').digest('hex');
}

// Fitur 130: Terima baik X-API-Key (diperiksa lewat SHA-256 hash) maupun Bearer JWT
async function authOrApiKey(req, res, next) {
  const apiKey = String(req.headers['x-api-key'] || '').trim();
  if (!apiKey) {
    return auth(req, res, next);
  }

  const keyHash = hashApiKey(apiKey);
  const [rows] = await db.query(
    `SELECT k.id AS key_id, k.user_id, k.org_id, k.scopes, k.rate_limit_per_min, k.revoked,
            u.id, u.name, u.email, u.phone, u.role, u.status
     FROM api_keys k
     JOIN users u ON u.id = k.user_id
     WHERE k.key_hash = ? LIMIT 1`,
    [keyHash]
  );

  if (!rows.length || rows[0].revoked) {
    return res.status(401).json({ message: 'Kunci API tidak valid atau sudah dicabut' });
  }
  if (rows[0].status !== 'active') {
    return res.status(403).json({ message: 'Akun pemilik kunci API tidak aktif' });
  }

  await db.query('UPDATE api_keys SET last_used_at = NOW() WHERE id = ?', [rows[0].key_id]);
  const rbac = await getUserRbac(rows[0].user_id);
  req.user = {
    id: rows[0].id,
    org_id: rows[0].org_id,
    name: rows[0].name,
    email: rows[0].email,
    phone: rows[0].phone,
    role: rows[0].role,
    status: rows[0].status,
    roles: rbac.roles,
    permissions: rbac.permissions,
  };
  req.apiKeyMeta = {
    id: rows[0].key_id,
    scopes: String(rows[0].scopes || 'read').split(',').map((s) => s.trim()),
    rate_limit_per_min: Number(rows[0].rate_limit_per_min || 30),
  };
  next();
}

// Fitur 137: Pembatasan laju permintaan per kunci API / pengguna (terisolasi, 429 + Retry-After)
function rateLimitPerCaller(defaultLimit = 60, windowMs = 60000) {
  return (req, res, next) => {
    const callerKey = req.apiKeyMeta
      ? `apikey:${req.apiKeyMeta.id}`
      : req.user
      ? `user:${req.user.id}`
      : `ip:${req.ip || 'unknown'}`;

    const limit = req.apiKeyMeta ? Number(req.apiKeyMeta.rate_limit_per_min || defaultLimit) : defaultLimit;
    const now = Date.now();
    let entry = buckets.get(callerKey);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(callerKey, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, limit - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > limit) {
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        message: `Terlalu banyak permintaan. Coba lagi dalam ${retryAfterSec} detik.`,
        retry_after_seconds: retryAfterSec,
        limit,
      });
    }
    next();
  };
}

function resetRateLimits() {
  buckets.clear();
}

module.exports = { hashApiKey, authOrApiKey, rateLimitPerCaller, resetRateLimits };
