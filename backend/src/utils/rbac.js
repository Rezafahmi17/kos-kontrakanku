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
  { prefix: '/admin/tenan', permission: 'tenants.manage' },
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
  const rolesRes = await db.rawQuery(
    `SELECT r.id, r.code, r.name
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = $1
     ORDER BY r.id ASC`,
    [userId]
  );
  const permsRes = await db.rawQuery(
    `SELECT DISTINCT p.code
     FROM user_roles ur
     JOIN role_permissions rp ON rp.role_id = ur.role_id
     JOIN permissions p ON p.id = rp.permission_id
     WHERE ur.user_id = $1
     ORDER BY p.code ASC`,
    [userId]
  );
  return {
    roles: rolesRes.rows.map((r) => r.code),
    role_details: rolesRes.rows,
    permissions: permsRes.rows.map((p) => p.code),
  };
}

module.exports = {
  PAGE_PERMISSIONS,
  getRequiredPermissionForPath,
  seedRbac,
  assignRoleByCode,
  getUserRbac,
};
