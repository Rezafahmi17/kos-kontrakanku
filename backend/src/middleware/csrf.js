/**
 * Fitur 140 & 145: Perlindungan CSRF per sesi & pengaturan cookie sesi aman (HttpOnly, SameSite, Secure)
 */
const crypto = require('crypto');
const db = require('../config/db');

async function ensureSessionCsrfToken(jti, userId) {
  const [rows] = await db.query(
    'SELECT csrf_token FROM user_sessions WHERE jti = ? AND user_id = ? AND revoked = 0 LIMIT 1',
    [jti, userId]
  );
  if (!rows.length) return null;
  if (rows[0].csrf_token) return rows[0].csrf_token;
  const fresh = crypto.randomBytes(32).toString('hex');
  await db.query('UPDATE user_sessions SET csrf_token = ? WHERE jti = ? AND user_id = ?', [fresh, jti, userId]);
  return fresh;
}

function setSecureSessionCookie(res, sessionToken) {
  const isProd = process.env.NODE_ENV === 'production';
  const parts = [
    `simkos_sid=${encodeURIComponent(sessionToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=604800',
  ];
  if (isProd || process.env.FORCE_SECURE_COOKIE === '1') {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

async function requireCsrf(req, res, next) {
  const sent = String(req.headers['x-csrf-token'] || req.body?._csrf || '').trim();
  if (!sent || !req.sessionJti) {
    return res.status(403).json({ message: 'Permintaan ditolak: token CSRF sesi tidak ditemukan' });
  }
  const expected = await ensureSessionCsrfToken(req.sessionJti, req.user.id);
  if (!expected) {
    return res.status(403).json({ message: 'Sesi tidak valid untuk verifikasi CSRF' });
  }
  const a = Buffer.from(sent, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ message: 'Permintaan ditolak: token CSRF tidak valid' });
  }
  next();
}

module.exports = { ensureSessionCsrfToken, setSecureSessionCookie, requireCsrf };
