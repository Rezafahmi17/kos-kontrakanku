const router = require('express').Router();
const db = require('../config/db');
const { auth, role } = require('../middleware/auth');
const { notify, logActivity, sendMail } = require('../utils/notify');

router.use(auth, role('super_admin'));

router.get('/stats', async (req, res) => {
  const one = async (sql) => (await db.query(sql))[0][0].c;
  res.json({
    tenants_active: await one("SELECT COUNT(*) c FROM users WHERE role='tenant' AND status='active'"),
    tenants_pending: await one("SELECT COUNT(*) c FROM users WHERE role='tenant' AND status='pending'"),
    customers: await one("SELECT COUNT(*) c FROM users WHERE role='customer'"),
    properties: await one('SELECT COUNT(*) c FROM properties'),
    rooms: await one('SELECT COUNT(*) c FROM rooms'),
    rooms_occupied: await one("SELECT COUNT(*) c FROM rooms WHERE status='occupied'"),
    bookings: await one('SELECT COUNT(*) c FROM bookings'),
    revenue: await one("SELECT COALESCE(SUM(amount),0) c FROM payments WHERE status='paid'"),
  });
});

// Konfirmasi / ubah status akun tenan dengan alasan tercatat
router.get('/tenants', async (req, res) => {
  const { status } = req.query;
  const [rows] = await db.query(
    `SELECT u.id,u.name,u.email,u.phone,u.status,u.photo,u.identity_doc,u.agreement_pdf,u.created_at,
      (SELECT COUNT(*) FROM properties WHERE tenant_id=u.id) properties
     FROM users u WHERE u.role='tenant' ${status ? 'AND u.status=?' : ''} ORDER BY u.created_at DESC`,
    status ? [status] : []
  );
  res.json(rows);
});

async function updateAccountStatus(req, res, expectedRole) {
  const { status, reason } = req.body;
  const cleanReason = String(reason || '').trim();
  const allowed = expectedRole === 'tenant' ? ['active', 'rejected', 'suspended', 'pending'] : ['active', 'suspended'];
  if (!allowed.includes(status)) return res.status(400).json({ message: 'Status tidak valid' });
  if (!cleanReason) return res.status(400).json({ message: 'Alasan perubahan status wajib diisi' });

  const [rows] = await db.query('SELECT * FROM users WHERE id=? AND role=?', [req.params.id, expectedRole]);
  if (!rows.length) return res.status(404).json({ message: 'Akun tidak ditemukan' });
  const target = rows[0];

  await db.query('UPDATE users SET status=? WHERE id=?', [status, target.id]);
  if (status !== 'active') {
    await db.query('UPDATE user_sessions SET revoked=1 WHERE user_id=? AND revoked=0', [target.id]);
  }
  await db.query(
    'INSERT INTO account_status_logs (target_user_id, actor_id, old_status, new_status, reason) VALUES (?,?,?,?,?)',
    [target.id, req.user.id, target.status, status, cleanReason]
  );

  const label = {
    active: 'dikonfirmasi/diaktifkan',
    rejected: 'ditolak',
    suspended: 'dinonaktifkan',
    pending: 'dikembalikan ke menunggu',
  }[status];

  await notify(target.id, 'Status akun diperbarui', `Akun Anda ${label}: ${cleanReason}`, '/profil');
  await logActivity(req.user.id, `${expectedRole}_status_${status}`, 'users', target.id);
  sendMail({
    to: target.email,
    subject: 'Status akun SIMKOS Anda',
    text: `Halo ${target.name},\n\nAkun Anda telah ${label} oleh Super Admin.\nAlasan: ${cleanReason}\n\nSIMKOS`,
  });
  res.json({ message: `Akun ${label}` });
}

router.put('/tenants/:id/status', (req, res) => updateAccountStatus(req, res, 'tenant'));

router.get('/customers', async (req, res) => {
  const [rows] = await db.query(
    "SELECT id,name,email,phone,status,created_at FROM users WHERE role='customer' ORDER BY created_at DESC"
  );
  res.json(rows);
});

router.put('/customers/:id/status', (req, res) => updateAccountStatus(req, res, 'customer'));

router.get('/status-logs', async (req, res) => {
  const [rows] = await db.query(
    `SELECT s.*, tu.name target_name, tu.email target_email, tu.role target_role, au.name actor_name
     FROM account_status_logs s
     JOIN users tu ON tu.id=s.target_user_id
     JOIN users au ON au.id=s.actor_id
     ORDER BY s.id DESC LIMIT 100`
  );
  res.json(rows);
});

router.get('/activity-logs', async (req, res) => {
  const [rows] = await db.query(
    `SELECT a.*, u.name user_name, u.role user_role
     FROM activity_logs a LEFT JOIN users u ON u.id=a.user_id
     ORDER BY a.id DESC LIMIT 100`
  );
  res.json(rows);
});

module.exports = router;
