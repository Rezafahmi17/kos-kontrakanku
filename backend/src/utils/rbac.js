const db = require('../config/db');

const DEFAULT_ROLES = [
  { code: 'super_admin', name: 'Super Admin', description: 'Pengelola utama platform SIMKOS' },
  { code: 'tenant', name: 'Admin Tenan', description: 'Pemilik/pengelola kos dan kontrakan' },
  { code: 'customer', name: 'Penyewa', description: 'Pengguna pencari dan penyewa hunian' },
];

const DEFAULT_PERMISSIONS = [
  { code: 'dashboard.view', name: 'Lihat Dashboard', description: 'Mengakses halaman ringkasan dashboard' },
  { code: 'tenants.manage', name: 'Kelola Akun & Tenan', description: 'Menyetujui, menonaktifkan, dan memantau akun' },
  { code: 'roles.manage', name: 'Kelola Peran & Izin', description: 'Menambah peran/izin dan menetapkan peran pengguna' },
  { code: 'properties.manage', name: 'Kelola Properti', description: 'Menambah, mengubah, dan menghapus properti & kamar' },
  { code: 'monitoring.view', name: 'Pantau Kamar', description: 'Melihat status hunian dan keterisian kamar' },
  { code: 'bookings.view', name: 'Lihat Pesanan', description: 'Melihat daftar pesanan sewa' },
  { code: 'bookings.approve', name: 'Konfirmasi Pesanan', description: 'Menyetujui atau menolak pesanan penyewa' },
  { code: 'transactions.view', name: 'Lihat Transaksi', description: 'Melihat data pembayaran dan riwayat transaksi' },
  { code: 'complaints.view', name: 'Lihat Pengaduan', description: 'Melihat atau melaporkan pengaduan fasilitas' },
  { code: 'complaints.resolve', name: 'Tindak Lanjut Pengaduan', description: 'Memperbarui status penanganan pengaduan' },
  { code: 'chat.use', name: 'Gunakan Chat', description: 'Berkomunikasi melalui fitur pesan' },
  { code: 'profile.manage', name: 'Kelola Profil', description: 'Mengubah data profil, sandi, dan sesi pribadi' },
];

const DEFAULT_ROLE_PERMS = {
  super_admin: ['dashboard.view', 'tenants.manage', 'roles.manage', 'profile.manage'],
  tenant: [
    'dashboard.view',
    'properties.manage',
    'monitoring.view',
    'bookings.view',
    'bookings.approve',
    'transactions.view',
    'complaints.view',
    'complaints.resolve',
    'chat.use',
    'profile.manage',
  ],
  customer: [
    'dashboard.view',
    'bookings.view',
    'transactions.view',
    'complaints.view',
    'chat.use',
    'profile.manage',
  ],
};

// Pemetaan path halaman frontend -> izin minimum yang dicek di sisi server
const PAGE_PERMISSIONS = [
  { prefix: '/admin/akses', permission: 'roles.manage' },
  { prefix: '/admin/audit', permission: 'tenants.manage' },
  { prefix: '/admin/data-induk', permission: 'tenants.manage' },
  { prefix: '/admin/tenan', permission: 'tenants.manage' },
  { prefix: '/tagihan', permission: 'dashboard.view' },
  { prefix: '/laporan', permission: 'dashboard.view' },
  { prefix: '/asisten-ai', permission: 'dashboard.view' },
  { prefix: '/properti-saya', permission: 'properties.manage' },
  { prefix: '/monitoring', permission: 'monitoring.view' },
  { prefix: '/pesanan', permission: 'bookings.view' },
  { prefix: '/transaksi', permission: 'transactions.view' },
  { prefix: '/pengaduan', permission: 'complaints.view' },
  { prefix: '/chat', permission: 'chat.use' },
  { prefix: '/dashboard', permission: 'dashboard.view' },
  { prefix: '/profil', permission: 'profile.manage' },
  { prefix: '/notifikasi', permission: 'profile.manage' },
  { prefix: '/koordinasi', permission: 'dashboard.view' },
];

function getRequiredPermissionForPath(pathname) {
  const clean = String(pathname || '').split('?')[0].trim();
  const match = PAGE_PERMISSIONS.find((p) => clean === p.prefix || clean.startsWith(`${p.prefix}/`));
  return match ? match.permission : null;
}

async function seedRbac() {
  await db.rawQuery(
    "INSERT INTO organizations (id, code, name) VALUES (1, 'simkos-default', 'SIMKOS Utama') ON CONFLICT (id) DO NOTHING"
  );
  await db.rawQuery(
    "SELECT setval(pg_get_serial_sequence('organizations', 'id'), GREATEST((SELECT COALESCE(MAX(id), 1) FROM organizations), 1))"
  );
  for (const r of DEFAULT_ROLES) {
    await db.rawQuery(
      'INSERT INTO roles (code, name, description) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING',
      [r.code, r.name, r.description]
    );
  }
  for (const p of DEFAULT_PERMISSIONS) {
    await db.rawQuery(
      'INSERT INTO permissions (code, name, description) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING',
      [p.code, p.name, p.description]
    );
  }
  for (const [roleCode, permCodes] of Object.entries(DEFAULT_ROLE_PERMS)) {
    for (const permCode of permCodes) {
      await db.rawQuery(
        `INSERT INTO role_permissions (role_id, permission_id)
         SELECT r.id, p.id FROM roles r, permissions p
         WHERE r.code = $1 AND p.code = $2
         ON CONFLICT DO NOTHING`,
        [roleCode, permCode]
      );
    }
  }
  // Backfill user_roles untuk semua pengguna lama yang belum punya baris di user_roles
  await db.rawQuery(
    `INSERT INTO user_roles (user_id, role_id)
     SELECT u.id, r.id FROM users u
     JOIN roles r ON r.code = u.role
     WHERE NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id)
     ON CONFLICT DO NOTHING`
  );
}

async function assignRoleByCode(userId, roleCode, client = null) {
  const exec = client ? client.query.bind(client) : db.rawQuery;
  await exec(
    `INSERT INTO user_roles (user_id, role_id)
     SELECT $1, id FROM roles WHERE code = $2
     ON CONFLICT DO NOTHING`,
    [userId, roleCode]
  );
}

async function getUserRbac(userId) {
  // Fitur 21: Bersihkan dan catat hak sementara yang telah melewati expires_at secara otomatis
  const expired = await db.rawQuery(
    `DELETE FROM user_roles
     WHERE user_id = $1 AND expires_at IS NOT NULL AND expires_at <= NOW()
     RETURNING role_id, expires_at`,
    [userId]
  );
  for (const ex of expired.rows) {
    await db.rawQuery(
      `INSERT INTO role_grant_logs (user_id, role_id, actor_id, action, expires_at, note)
       VALUES ($1, $2, NULL, 'expire', $3, 'Hak sementara berakhir otomatis')`,
      [userId, ex.role_id, ex.expires_at]
    ).catch(() => {});
  }

  const rolesRes = await db.rawQuery(
    `SELECT r.id, r.code, r.name, r.parent_role_id, ur.expires_at
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = $1 AND (ur.expires_at IS NULL OR ur.expires_at > NOW())
     ORDER BY r.id ASC`,
    [userId]
  );
  // Fitur 17 & 21: CTE rekursif hanya menelusuri peran yang masih aktif (belum kedaluwarsa)
  const permsRes = await db.rawQuery(
    `WITH RECURSIVE role_tree AS (
       SELECT r.id, r.code, r.parent_role_id
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1 AND (ur.expires_at IS NULL OR ur.expires_at > NOW())
       UNION
       SELECT child.id, child.code, child.parent_role_id
       FROM roles child
       JOIN role_tree rt ON child.parent_role_id = rt.id
     )
     SELECT DISTINCT p.code
     FROM role_tree rt
     JOIN role_permissions rp ON rp.role_id = rt.id
     JOIN permissions p ON p.id = rp.permission_id
     ORDER BY p.code ASC`,
    [userId]
  );
  return {
    roles: rolesRes.rows.map((r) => r.code),
    role_details: rolesRes.rows,
    permissions: permsRes.rows.map((p) => p.code),
  };
}

async function getRoleInheritedPermissions(roleId) {
  const res = await db.rawQuery(
    `WITH RECURSIVE role_tree AS (
       SELECT id, parent_role_id, 0 AS depth
       FROM roles
       WHERE id = $1
       UNION
       SELECT child.id, child.parent_role_id, rt.depth + 1
       FROM roles child
       JOIN role_tree rt ON child.parent_role_id = rt.id
       WHERE rt.depth < 16
     )
     SELECT DISTINCT p.id, p.code, p.name, (MIN(rt.depth) > 0) AS inherited
     FROM role_tree rt
     JOIN role_permissions rp ON rp.role_id = rt.id
     JOIN permissions p ON p.id = rp.permission_id
     GROUP BY p.id, p.code, p.name
     ORDER BY p.id ASC`,
    [roleId]
  );
  return res.rows;
}

async function wouldCreateRoleCycle(roleId, candidateParentId) {
  if (!candidateParentId) return false;
  if (Number(roleId) === Number(candidateParentId)) return true;
  const res = await db.rawQuery(
    `WITH RECURSIVE descendants AS (
       SELECT id FROM roles WHERE parent_role_id = $1
       UNION
       SELECT r.id FROM roles r JOIN descendants d ON r.parent_role_id = d.id
     )
     SELECT 1 FROM descendants WHERE id = $2 LIMIT 1`,
    [roleId, candidateParentId]
  );
  return res.rows.length > 0;
}

module.exports = {
  PAGE_PERMISSIONS,
  getRequiredPermissionForPath,
  seedRbac,
  assignRoleByCode,
  getUserRbac,
  getRoleInheritedPermissions,
  wouldCreateRoleCycle,
};
