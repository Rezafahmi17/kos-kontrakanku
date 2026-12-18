const router = require('express').Router();
const db = require('../config/db');
const { auth, requirePermission } = require('../middleware/auth');
const { notify, logActivity, sendMail } = require('../utils/notify');

router.use(auth);

router.get('/stats', requirePermission('tenants.manage'), async (req, res) => {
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
router.get('/tenants', requirePermission('tenants.manage'), async (req, res) => {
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

router.put('/tenants/:id/status', requirePermission('tenants.manage'), (req, res) => updateAccountStatus(req, res, 'tenant'));

router.get('/customers', requirePermission('tenants.manage'), async (req, res) => {
  const [rows] = await db.query(
    "SELECT id,name,email,phone,status,created_at FROM users WHERE role='customer' ORDER BY created_at DESC"
  );
  res.json(rows);
});

router.put('/customers/:id/status', requirePermission('tenants.manage'), (req, res) => updateAccountStatus(req, res, 'customer'));

router.get('/status-logs', requirePermission('tenants.manage'), async (req, res) => {
  const [rows] = await db.query(
    `SELECT s.*, tu.name target_name, tu.email target_email, tu.role target_role, au.name actor_name
     FROM account_status_logs s
     JOIN users tu ON tu.id=s.target_user_id
     JOIN users au ON au.id=s.actor_id
     ORDER BY s.id DESC LIMIT 100`
  );
  res.json(rows);
});

router.get('/activity-logs', requirePermission('tenants.manage'), async (req, res) => {
  const [rows] = await db.query(
    `SELECT a.*, u.name user_name, u.role user_role
     FROM activity_logs a LEFT JOIN users u ON u.id=a.user_id
     ORDER BY a.id DESC LIMIT 100`
  );
  res.json(rows);
});

// --- FITUR 13 & 14: Manajemen Peran, Izin, dan Penetapan Peran Pengguna (RBAC Dinamis) ---
router.get('/rbac/roles', requirePermission('roles.manage'), async (req, res) => {
  const [roles] = await db.query('SELECT * FROM roles ORDER BY id ASC');
  const [mappings] = await db.query(
    `SELECT rp.role_id, p.id permission_id, p.code, p.name
     FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     ORDER BY p.id ASC`
  );
  const byRole = {};
  for (const m of mappings) {
    if (!byRole[m.role_id]) byRole[m.role_id] = [];
    byRole[m.role_id].push({ id: m.permission_id, code: m.code, name: m.name });
  }
  res.json(roles.map((r) => ({ ...r, permissions: byRole[r.id] || [] })));
});

router.post('/rbac/roles', requirePermission('roles.manage'), async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
    const name = String(req.body.name || '').trim();
    const description = req.body.description ? String(req.body.description).trim() : null;
    if (!code || !name) return res.status(400).json({ message: 'Kode dan nama peran wajib diisi' });
    const [ins] = await db.query('INSERT INTO roles (code, name, description) VALUES (?, ?, ?)', [code, name, description]);
    await logActivity(req.user.id, `create_role_${code}`, 'roles', ins.insertId);
    res.status(201).json({ id: ins.insertId, code, name, description, permissions: [] });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ message: 'Kode peran sudah ada' });
    res.status(500).json({ message: e.message });
  }
});

router.get('/rbac/permissions', requirePermission('roles.manage'), async (req, res) => {
  const [rows] = await db.query('SELECT * FROM permissions ORDER BY id ASC');
  res.json(rows);
});

router.post('/rbac/permissions', requirePermission('roles.manage'), async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
    const name = String(req.body.name || '').trim();
    const description = req.body.description ? String(req.body.description).trim() : null;
    if (!code || !name) return res.status(400).json({ message: 'Kode dan nama izin wajib diisi' });
    const [ins] = await db.query('INSERT INTO permissions (code, name, description) VALUES (?, ?, ?)', [code, name, description]);
    await logActivity(req.user.id, `create_permission_${code}`, 'permissions', ins.insertId);
    res.status(201).json({ id: ins.insertId, code, name, description });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ message: 'Kode izin sudah ada' });
    res.status(500).json({ message: e.message });
  }
});

router.put('/rbac/roles/:id/permissions', requirePermission('roles.manage'), async (req, res) => {
  const roleId = Number(req.params.id);
  const permIds = Array.isArray(req.body.permission_ids) ? req.body.permission_ids.map(Number).filter(Boolean) : [];
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const rCheck = await client.query('SELECT id, code FROM roles WHERE id=$1', [roleId]);
    if (!rCheck.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Peran tidak ditemukan' });
    }
    await client.query('DELETE FROM role_permissions WHERE role_id=$1', [roleId]);
    for (const pid of permIds) {
      await client.query(
        'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [roleId, pid]
      );
    }
    await client.query('COMMIT');
    await logActivity(req.user.id, `update_role_perms_${rCheck.rows[0].code}`, 'roles', roleId);
    res.json({ message: 'Daftar izin peran berhasil diperbarui' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

router.get('/rbac/users', requirePermission('roles.manage'), async (req, res) => {
  const [users] = await db.query('SELECT id, name, email, role, status FROM users ORDER BY id ASC');
  const [ur] = await db.query(
    `SELECT ur.user_id, r.id role_id, r.code, r.name
     FROM user_roles ur JOIN roles r ON r.id = ur.role_id
     ORDER BY r.id ASC`
  );
  const [up] = await db.query(
    `SELECT DISTINCT ur.user_id, p.code
     FROM user_roles ur
     JOIN role_permissions rp ON rp.role_id = ur.role_id
     JOIN permissions p ON p.id = rp.permission_id
     ORDER BY p.code ASC`
  );
  const roleMap = {};
  for (const x of ur) {
    if (!roleMap[x.user_id]) roleMap[x.user_id] = [];
    roleMap[x.user_id].push({ id: x.role_id, code: x.code, name: x.name });
  }
  const permMap = {};
  for (const x of up) {
    if (!permMap[x.user_id]) permMap[x.user_id] = [];
    permMap[x.user_id].push(x.code);
  }
  res.json(users.map((u) => ({ ...u, roles: roleMap[u.id] || [], permissions: permMap[u.id] || [] })));
});

router.put('/rbac/users/:id/roles', requirePermission('roles.manage'), async (req, res) => {
  const targetUserId = Number(req.params.id);
  const roleIds = Array.isArray(req.body.role_ids) ? req.body.role_ids.map(Number).filter(Boolean) : [];
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const uCheck = await client.query('SELECT id FROM users WHERE id=$1', [targetUserId]);
    if (!uCheck.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Pengguna tidak ditemukan' });
    }
    await client.query('DELETE FROM user_roles WHERE user_id=$1', [targetUserId]);
    for (const rid of roleIds) {
      await client.query(
        'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [targetUserId, rid]
      );
    }
    await client.query('COMMIT');
    await logActivity(req.user.id, 'update_user_roles', 'user_roles', targetUserId);
    res.json({ message: 'Peran pengguna berhasil diperbarui dan langsung berlaku' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

module.exports = router;
