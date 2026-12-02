const jwt = require('jsonwebtoken');
const db = require('../config/db');

const SECRET = () => process.env.JWT_SECRET || 'dev-secret';

function sign(user) {
  return jwt.sign({ id: user.id, role: user.role }, SECRET(), { expiresIn: process.env.JWT_EXPIRES || '7d' });
}

// Wajib login
async function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Silakan login terlebih dahulu' });
  try {
    const payload = jwt.verify(token, SECRET());
    const [rows] = await db.query('SELECT id,name,email,phone,role,status,photo FROM users WHERE id=?', [payload.id]);
    if (!rows.length) return res.status(401).json({ message: 'Akun tidak ditemukan' });
    if (rows[0].status !== 'active') return res.status(403).json({ message: 'Akun tidak aktif' });
    req.user = rows[0];
    next();
  } catch (e) {
    res.status(401).json({ message: 'Sesi tidak valid, silakan login ulang' });
  }
}

// Batasi berdasarkan role
const role = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ message: 'Anda tidak memiliki akses' });

module.exports = { auth, role, sign };
