const jwt = require('jsonwebtoken');
const db = require('../config/db');

const SECRET = () => process.env.JWT_SECRET || 'dev-secret';

function sign(user, jti) {
  return jwt.sign({ id: user.id, role: user.role, jti }, SECRET(), { expiresIn: process.env.JWT_EXPIRES || '7d' });
}

// Wajib login & verifikasi sesi aktif di tabel user_sessions
async function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Silakan login terlebih dahulu' });
  try {
    const payload = jwt.verify(token, SECRET());
    if (!payload.jti) {
      return res.status(401).json({ message: 'Sesi tidak valid, silakan login ulang' });
    }
    const [sess] = await db.query(
      'SELECT id FROM user_sessions WHERE jti=? AND user_id=? AND revoked=0 AND expires_at > NOW() LIMIT 1',
      [payload.jti, payload.id]
    );
    if (!sess.length) {
      return res.status(401).json({ message: 'Sesi telah kedaluwarsa atau diakhiri, silakan login ulang' });
    }
    const [rows] = await db.query('SELECT id,name,email,phone,role,status,photo,two_factor_enabled,has_password FROM users WHERE id=?', [payload.id]);
    if (!rows.length) return res.status(401).json({ message: 'Akun tidak ditemukan' });
    if (rows[0].status !== 'active') return res.status(403).json({ message: 'Akun tidak aktif' });
    req.user = rows[0];
    req.sessionJti = payload.jti;
    next();
  } catch (e) {
    res.status(401).json({ message: 'Sesi tidak valid, silakan login ulang' });
  }
}

// Batasi berdasarkan role
const role = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ message: 'Anda tidak memiliki akses' });

module.exports = { auth, role, sign };
