const router = require('express').Router();
const db = require('../config/db');
const { auth, requirePermission } = require('../middleware/auth');
const { notify, logActivity, sendMail } = require('../utils/notify');
const { sendSecurityNotice } = require('../utils/securityAudit');
const { getRoleInheritedPermissions, wouldCreateRoleCycle } = require('../utils/rbac');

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

// --- FITUR 13, 14, 17, 20: Manajemen Peran Bertingkat, Izin, Matriks & Penetapan Peran ---
router.get('/rbac/roles', requirePermission('roles.manage'), async (req, res) => {
  const [roles] = await db.queryAsRole('super_admin', 'SELECT * FROM roles ORDER BY id ASC');
  const [mappings] = await db.queryAsRole(
    'super_admin',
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
  const out = [];
  for (const r of roles) {
    const effective = await getRoleInheritedPermissions(r.id);
    out.push({ ...r, permissions: byRole[r.id] || [], effective_permissions: effective });
  }
  res.json(out);
});

router.post('/rbac/roles', requirePermission('roles.manage'), async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
    const name = String(req.body.name || '').trim();
    const description = req.body.description ? String(req.body.description).trim() : null;
    const parentRoleId = req.body.parent_role_id ? Number(req.body.parent_role_id) : null;
    if (!code || !name) return res.status(400).json({ message: 'Kode dan nama peran wajib diisi' });
    const [ins] = await db.queryAsRole(
      'super_admin',
      'INSERT INTO roles (code, name, description, parent_role_id) VALUES (?, ?, ?, ?)',
      [code, name, description, parentRoleId]
    );
    await logActivity(req.user.id, `create_role_${code}`, 'roles', ins.insertId);
    res.status(201).json({ id: ins.insertId, code, name, description, parent_role_id: parentRoleId, permissions: [], effective_permissions: [] });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ message: 'Kode peran sudah ada' });
    res.status(500).json({ message: e.message });
  }
});

router.put('/rbac/roles/:id/parent', requirePermission('roles.manage'), async (req, res) => {
  const roleId = Number(req.params.id);
  const parentRoleId = req.body.parent_role_id ? Number(req.body.parent_role_id) : null;
  if (await wouldCreateRoleCycle(roleId, parentRoleId)) {
    return res.status(400).json({ message: 'Hierarki peran tidak boleh membentuk siklus' });
  }
  await db.queryAsRole('super_admin', 'UPDATE roles SET parent_role_id=? WHERE id=?', [parentRoleId, roleId]);
  await logActivity(req.user.id, 'update_role_parent', 'roles', roleId);
  res.json({ message: 'Hierarki peran induk berhasil diperbarui' });
});

router.get('/rbac/matrix', requirePermission('roles.manage'), async (req, res) => {
  const [roles] = await db.queryAsRole('super_admin', 'SELECT id, code, name, parent_role_id FROM roles ORDER BY id ASC');
  const [permissions] = await db.queryAsRole('super_admin', 'SELECT id, code, name FROM permissions ORDER BY id ASC');
  const matrix = [];
  for (const r of roles) {
    const eff = await getRoleInheritedPermissions(r.id);
    const map = {};
    for (const e of eff) map[e.code] = e.inherited ? 'inherited' : 'direct';
    matrix.push({ role: r, cells: map });
  }
  res.json({ roles, permissions, matrix });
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
  const [users] = await db.queryAsRole('super_admin', 'SELECT id, name, email, role, status, manager_id, unit_name FROM users ORDER BY id ASC');
  const [ur] = await db.queryAsRole(
    'super_admin',
    `SELECT ur.user_id, r.id role_id, r.code, r.name
     FROM user_roles ur JOIN roles r ON r.id = ur.role_id
     ORDER BY r.id ASC`
  );
  const [up] = await db.queryAsRole(
    'super_admin',
    `WITH RECURSIVE rt AS (
       SELECT ur.user_id, r.id AS role_id
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       UNION
       SELECT rt.user_id, child.id AS role_id
       FROM roles child JOIN rt ON child.parent_role_id = rt.role_id
     )
     SELECT DISTINCT rt.user_id, p.code
     FROM rt
     JOIN role_permissions rp ON rp.role_id = rt.role_id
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

router.put('/rbac/users/:id/manager', requirePermission('roles.manage'), async (req, res) => {
  const targetId = Number(req.params.id);
  const managerId = req.body.manager_id ? Number(req.body.manager_id) : null;
  const unitName = req.body.unit_name ? String(req.body.unit_name).trim().slice(0, 80) : null;
  if (managerId && managerId === targetId) {
    return res.status(400).json({ message: 'Pengguna tidak boleh menjadi atasan dirinya sendiri' });
  }
  await db.queryAsRole('super_admin', 'UPDATE users SET manager_id=?, unit_name=? WHERE id=?', [managerId, unitName, targetId]);
  await logActivity(req.user.id, 'update_user_manager', 'users', targetId);
  res.json({ message: 'Atasan/unit kerja pengguna diperbarui' });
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
    await sendSecurityNotice({
      userId: targetUserId,
      eventType: 'permission_changed',
      title: 'Hak akses akun diperbarui',
      message: 'Daftar peran dan izin akun SIMKOS Anda baru saja diperbarui oleh pengelola.',
      ipAddress: req.ip,
    });
    res.json({ message: 'Peran pengguna berhasil diperbarui dan langsung berlaku' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// --- FITUR 21: Pemberian hak sementara dengan tanggal berakhir & riwayat ---
router.post('/rbac/users/:id/temporary-role', requirePermission('roles.manage'), async (req, res) => {
  const targetUserId = Number(req.params.id);
  const roleId = Number(req.body.role_id);
  const expiresAt = req.body.expires_at ? new Date(req.body.expires_at) : null;
  const note = String(req.body.note || 'Pemberian hak sementara').trim().slice(0, 255);
  if (!roleId || !expiresAt || Number.isNaN(expiresAt.getTime())) {
    return res.status(400).json({ message: 'Peran dan tanggal berakhir yang valid wajib diisi' });
  }
  if (expiresAt.getTime() <= Date.now()) {
    return res.status(400).json({ message: 'Tanggal berakhir harus lebih besar dari waktu sekarang' });
  }

  await db.rawQuery(
    `INSERT INTO user_roles (user_id, role_id, expires_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, role_id) DO UPDATE SET expires_at = EXCLUDED.expires_at, assigned_at = NOW()`,
    [targetUserId, roleId, expiresAt.toISOString()]
  );
  await db.query(
    "INSERT INTO role_grant_logs (user_id, role_id, actor_id, action, expires_at, note) VALUES (?, ?, ?, 'grant', ?, ?)",
    [targetUserId, roleId, req.user.id, expiresAt.toISOString(), note]
  );
  await logActivity(req.user.id, 'grant_temp_role', 'user_roles', targetUserId);
  res.status(201).json({ message: 'Hak peran sementara berhasil diberikan' });
});

router.delete('/rbac/users/:id/roles/:roleId', requirePermission('roles.manage'), async (req, res) => {
  const targetUserId = Number(req.params.id);
  const roleId = Number(req.params.roleId);
  const note = String(req.body?.note || 'Pencabutan manual oleh admin').trim().slice(0, 255);
  const [, delRes] = await db.query('DELETE FROM user_roles WHERE user_id=? AND role_id=?', [targetUserId, roleId]);
  if (!delRes.rowCount) return res.status(404).json({ message: 'Penetapan peran tidak ditemukan' });
  await db.query(
    "INSERT INTO role_grant_logs (user_id, role_id, actor_id, action, note) VALUES (?, ?, ?, 'revoke', ?)",
    [targetUserId, roleId, req.user.id, note]
  );
  await logActivity(req.user.id, 'revoke_role', 'user_roles', targetUserId);
  res.json({ message: 'Peran pengguna berhasil dicabut' });
});

router.get('/rbac/grant-logs', requirePermission('roles.manage'), async (req, res) => {
  const [rows] = await db.queryAsRole(
    'super_admin',
    `SELECT l.*, tu.name target_name, tu.email target_email, r.name role_name, r.code role_code, au.name actor_name
     FROM role_grant_logs l
     JOIN users tu ON tu.id = l.user_id
     JOIN roles r ON r.id = l.role_id
     LEFT JOIN users au ON au.id = l.actor_id
     ORDER BY l.id DESC LIMIT 100`
  );
  res.json(rows);
});

// --- FITUR 22: Persetujuan perubahan hak sensitif (maker-checker) ---
router.get('/rbac/access-requests', requirePermission('roles.manage'), async (req, res) => {
  const [rows] = await db.queryAsRole(
    'super_admin',
    `SELECT ar.*, tu.name target_name, tu.email target_email, r.name role_name, r.code role_code,
            req_u.name requester_name, app_u.name approver_name
     FROM access_change_requests ar
     JOIN users tu ON tu.id = ar.target_user_id
     JOIN roles r ON r.id = ar.role_id
     JOIN users req_u ON req_u.id = ar.requester_id
     LEFT JOIN users app_u ON app_u.id = ar.approver_id
     ORDER BY ar.id DESC LIMIT 100`
  );
  res.json(rows);
});

router.post('/rbac/access-requests', requirePermission('roles.manage'), async (req, res) => {
  const targetUserId = Number(req.body.target_user_id);
  const roleId = Number(req.body.role_id);
  const changeType = req.body.change_type === 'revoke' ? 'revoke' : 'grant';
  const reason = String(req.body.reason || '').trim();
  if (!targetUserId || !roleId || !reason) {
    return res.status(400).json({ message: 'Pengguna target, peran, dan alasan perubahan wajib diisi' });
  }
  const [ins] = await db.query(
    "INSERT INTO access_change_requests (target_user_id, role_id, change_type, reason, requester_id, status) VALUES (?, ?, ?, ?, ?, 'pending')",
    [targetUserId, roleId, changeType, reason, req.user.id]
  );
  await logActivity(req.user.id, 'request_access_change', 'access_change_requests', ins.insertId);
  res.status(201).json({
    id: ins.insertId,
    status: 'pending',
    message: 'Pengajuan perubahan hak sensitif dikirim. Menunggu persetujuan admin lain.',
  });
});

router.put('/rbac/access-requests/:id/decide', requirePermission('roles.manage'), async (req, res) => {
  const reqId = Number(req.params.id);
  const decision = req.body.decision;
  const note = String(req.body.note || '').trim().slice(0, 255) || null;
  if (!['approved', 'rejected'].includes(decision)) {
    return res.status(400).json({ message: 'Keputusan harus approved atau rejected' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query('SELECT * FROM access_change_requests WHERE id=$1 FOR UPDATE', [reqId]);
    const row = cur.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Pengajuan perubahan hak tidak ditemukan' });
    }
    if (row.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Pengajuan ini sudah diputuskan sebelumnya' });
    }
    if (Number(row.requester_id) === Number(req.user.id)) {
      await client.query('ROLLBACK');
      return res.status(403).json({
        message: 'Pemisahan tugas: pengaju tidak boleh menyetujui atau menolak pengajuannya sendiri.',
      });
    }

    await client.query(
      'UPDATE access_change_requests SET status=$1, approver_id=$2, decision_note=$3, decided_at=NOW() WHERE id=$4',
      [decision, req.user.id, note, reqId]
    );

    if (decision === 'approved') {
      if (row.change_type === 'grant') {
        await client.query(
          'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [row.target_user_id, row.role_id]
        );
      } else {
        await client.query('DELETE FROM user_roles WHERE user_id=$1 AND role_id=$2', [row.target_user_id, row.role_id]);
      }
      await client.query(
        'INSERT INTO role_grant_logs (user_id, role_id, actor_id, action, note) VALUES ($1, $2, $3, $4, $5)',
        [row.target_user_id, row.role_id, req.user.id, row.change_type, `Disetujui pengajuan #${reqId}: ${row.reason}`]
      );
    }
    await client.query('COMMIT');
    await logActivity(req.user.id, `access_req_${decision}`, 'access_change_requests', reqId);
    res.json({
      message: decision === 'approved' ? 'Perubahan hak disetujui dan langsung diterapkan' : 'Pengajuan perubahan hak ditolak',
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(e.code === '23514' ? 403 : 500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// --- FITUR 91: Tinjauan hak akses berkala ---
router.get('/rbac/access-reviews', requirePermission('roles.manage'), async (req, res) => {
  const [users] = await db.queryAsRole(
    'super_admin',
    `SELECT u.id, u.name, u.email, u.role, u.status, u.org_id,
            (SELECT MAX(lh.created_at) FROM login_history lh WHERE lh.user_id = u.id AND lh.result = 'success') AS last_login_at
     FROM users u
     ORDER BY u.id ASC`
  );
  const [ur] = await db.queryAsRole(
    'super_admin',
    `SELECT ur.user_id, r.id role_id, r.code, r.name, ur.expires_at
     FROM user_roles ur JOIN roles r ON r.id = ur.role_id
     WHERE ur.expires_at IS NULL OR ur.expires_at > NOW()
     ORDER BY r.id ASC`
  );
  const roleMap = {};
  for (const x of ur) {
    if (!roleMap[x.user_id]) roleMap[x.user_id] = [];
    roleMap[x.user_id].push({ id: x.role_id, code: x.code, name: x.name, expires_at: x.expires_at });
  }
  const [reviews] = await db.queryAsRole(
    'super_admin',
    `SELECT rv.*, tu.name target_name, tu.email target_email, rev.name reviewer_name, r.name revoked_role_name
     FROM access_reviews rv
     JOIN users tu ON tu.id = rv.target_user_id
     JOIN users rev ON rev.id = rv.reviewer_id
     LEFT JOIN roles r ON r.id = rv.revoked_role_id
     ORDER BY rv.id DESC LIMIT 100`
  );
  res.json({
    users: users.map((u) => ({ ...u, roles: roleMap[u.id] || [] })),
    reviews,
  });
});

router.post('/rbac/access-reviews', requirePermission('roles.manage'), async (req, res) => {
  const targetUserId = Number(req.body.target_user_id);
  const decision = req.body.decision;
  const revokedRoleId = req.body.revoked_role_id ? Number(req.body.revoked_role_id) : null;
  const note = String(req.body.note || '').trim();
  if (!targetUserId || !['keep', 'revoke'].includes(decision) || !note) {
    return res.status(400).json({ message: 'Target pengguna, keputusan (keep/revoke), dan catatan tinjauan wajib diisi' });
  }
  if (decision === 'revoke' && !revokedRoleId) {
    return res.status(400).json({ message: 'Pilih peran yang akan dicabut untuk keputusan revoke' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    if (decision === 'revoke' && revokedRoleId) {
      await client.query('DELETE FROM user_roles WHERE user_id=$1 AND role_id=$2', [targetUserId, revokedRoleId]);
      await client.query(
        "INSERT INTO role_grant_logs (user_id, role_id, actor_id, action, note) VALUES ($1, $2, $3, 'revoke', $4)",
        [targetUserId, revokedRoleId, req.user.id, `Tinjauan berkala: ${note}`]
      );
    }
    const ins = await client.query(
      'INSERT INTO access_reviews (target_user_id, reviewer_id, decision, revoked_role_id, note) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [targetUserId, req.user.id, decision, revokedRoleId, note]
    );
    await client.query('COMMIT');
    await logActivity(req.user.id, `access_review_${decision}`, 'access_reviews', ins.rows[0].id);
    res.status(201).json({
      id: ins.rows[0].id,
      message: decision === 'revoke' ? 'Keputusan cabut hak dicatat dan diterapkan' : 'Keputusan pertahankan hak dicatat',
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// --- FITUR 90: Kelola organisasi (multi organisasi) ---
router.get('/organizations', requirePermission('roles.manage'), async (req, res) => {
  const [rows] = await db.queryAsRole('super_admin', 'SELECT * FROM organizations ORDER BY id ASC');
  res.json(rows);
});

router.post('/organizations', requirePermission('roles.manage'), async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const name = String(req.body.name || '').trim();
    if (!code || !name) return res.status(400).json({ message: 'Kode dan nama organisasi wajib diisi' });
    const [ins] = await db.queryAsRole('super_admin', 'INSERT INTO organizations (code, name) VALUES (?, ?)', [code, name]);
    res.status(201).json({ id: ins.insertId, code, name });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ message: 'Kode organisasi sudah ada' });
    res.status(500).json({ message: e.message });
  }
});

module.exports = router;
