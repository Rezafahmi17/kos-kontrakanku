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

// Konfirmasi akun tenan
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

router.put('/tenants/:id/status', async (req, res) => {
  const { status } = req.body;
  if (!['active', 'rejected', 'suspended', 'pending'].includes(status)) return res.status(400).json({ message: 'Status tidak valid' });
  const [rows] = await db.query("SELECT * FROM users WHERE id=? AND role='tenant'", [req.params.id]);
  if (!rows.length) return res.status(404).json({ message: 'Tenan tidak ditemukan' });
  await db.query('UPDATE users SET status=? WHERE id=?', [status, req.params.id]);
  const label = { active: 'dikonfirmasi/diaktifkan', rejected: 'ditolak', suspended: 'dinonaktifkan', pending: 'dikembalikan ke menunggu' }[status];
  await notify(rows[0].id, 'Status akun diperbarui', `Akun Anda ${label} oleh Super Admin`, '/profil');
  await logActivity(req.user.id, `tenant_status_${status}`, 'users', rows[0].id);
  sendMail({ to: rows[0].email, subject: 'Status akun SIMKOS Anda', text: `Halo ${rows[0].name},\n\nAkun tenan Anda telah ${label} oleh Super Admin.\n\nSIMKOS` });
  res.json({ message: `Akun tenan ${label}` });
});

router.get('/activity-logs', async (req, res) => {
  const [rows] = await db.query(
    `SELECT a.*, u.name user_name, u.role user_role
     FROM activity_logs a LEFT JOIN users u ON u.id=a.user_id
     ORDER BY a.id DESC LIMIT 100`
  );
  res.json(rows);
});

router.get('/customers', async (req, res) => {
  const [rows] = await db.query("SELECT id,name,email,phone,status,created_at FROM users WHERE role='customer' ORDER BY created_at DESC");
  res.json(rows);
});

router.put('/customers/:id/status', async (req, res) => {
  const { status } = req.body;
  if (!['active', 'suspended'].includes(status)) return res.status(400).json({ message: 'Status tidak valid' });
  await db.query("UPDATE users SET status=? WHERE id=? AND role='customer'", [status, req.params.id]);
  res.json({ message: 'Status customer diperbarui' });
});

module.exports = router;
