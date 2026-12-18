const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { getUserRbac } = require('../utils/rbac');

const SECRET = () => process.env.JWT_SECRET || 'dev-secret';

function sign(user, jti) {
  return jwt.sign({ id: user.id, role: user.role, jti }, SECRET(), { expiresIn: process.env.JWT_EXPIRES || '7d' });
}

// Wajib login, verifikasi sesi aktif di user_sessions, dan muat peran & izin terbaru dari database pada setiap permintaan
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
    const [rows] = await db.query('SELECT id,org_id,name,email,phone,role,status,photo,two_factor_enabled,has_password FROM users WHERE id=?', [payload.id]);
    if (!rows.length) return res.status(401).json({ message: 'Akun tidak ditemukan' });
    if (rows[0].status !== 'active') return res.status(403).json({ message: 'Akun tidak aktif' });

    const rbac = await getUserRbac(rows[0].id);
    req.user = { ...rows[0], roles: rbac.roles, role_details: rbac.role_details, permissions: rbac.permissions };
    req.sessionJti = payload.jti;
    next();
  } catch (e) {
    res.status(401).json({ message: 'Sesi tidak valid, silakan login ulang' });
  }
}

// Batasi berdasarkan peran aktif di tabel user_roles
const role = (...roles) => (req, res, next) => {
  const userRoles = Array.isArray(req.user?.roles) ? req.user.roles : [];
  if (userRoles.some((r) => roles.includes(r))) return next();
  return res.status(403).json({ message: 'Anda tidak memiliki akses untuk peran ini' });
};

// Batasi berdasarkan izin spesifik dari tabel role_permissions pada setiap permintaan
const requirePermission = (...required) => (req, res, next) => {
  const perms = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  if (required.some((p) => perms.includes(p))) return next();
  return res.status(403).json({
    message: 'Akses ditolak: Anda tidak memiliki izin untuk aksi atau halaman ini',
    required_permission: required[0],
  });
};

module.exports = { auth, role, requirePermission, sign };
