/**
 * Uji penerimaan Fitur 13 (Tabel peran & izin dinamis), Fitur 14 (Multi-peran & pencabutan segera),
 * Fitur 15 (Otorisasi tampilan menurut izin), dan Fitur 16 (Otorisasi sisi server pada setiap permintaan).
 */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const app = require('../src/app');
const db = require('../src/config/db');
const { seedRbac } = require('../src/utils/rbac');

async function reqJson(baseUrl, pathname, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function loginDirect(baseUrl, email, password) {
  const r = await reqJson(baseUrl, '/api/auth/login', { method: 'POST', body: { email, password } });
  if (r.data.requires_2fa && r.data.dev_otp) {
    const v = await reqJson(baseUrl, '/api/auth/verify-2fa', {
      method: 'POST',
      body: { challenge_id: r.data.challenge_id, otp: r.data.dev_otp },
    });
    assert.strictEqual(v.status, 200, '2FA login gagal');
    return v.data;
  }
  assert.strictEqual(r.status, 200, `Login gagal (${r.status}): ${r.data.message}`);
  return r.data;
}

async function main() {
  // 1. Terapkan schema RBAC dan seed default peran + izin + backfill user_roles di Neon
  const ddl = fs.readFileSync(path.join(__dirname, '../schema.postgres.sql'), 'utf8');
  await db.rawQuery(ddl);
  await seedRbac();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const ts = Date.now();
  const testEmail = `rbac.user.${ts}@example.com`;
  const testPass = 'RbacAman99';
  const testRoleCode = `auditor_${ts}`;
  const testPermCode = `audit.export_${ts}`;
  let createdRoleId = null;
  let createdPermId = null;

  try {
    const adminAuth = await loginDirect(
      baseUrl,
      process.env.SUPERADMIN_EMAIL || 'admin@simkos.com',
      process.env.SUPERADMIN_PASSWORD || 'admin123'
    );
    const adminToken = adminAuth.token;

    // --- FITUR 13: Tambah peran & izin baru sebagai data tanpa mengubah kode ---
    const rRole = await reqJson(baseUrl, '/api/admin/rbac/roles', {
      method: 'POST',
      token: adminToken,
      body: { code: testRoleCode, name: 'Auditor Uji', description: 'Peran dinamis dari DB' },
    });
    assert.strictEqual(rRole.status, 201);
    createdRoleId = rRole.data.id;

    const rPerm = await reqJson(baseUrl, '/api/admin/rbac/permissions', {
      method: 'POST',
      token: adminToken,
      body: { code: testPermCode, name: 'Ekspor Audit Uji', description: 'Izin dinamis dari DB' },
    });
    assert.strictEqual(rPerm.status, 201);
    createdPermId = rPerm.data.id;

    const allPerms = await reqJson(baseUrl, '/api/admin/rbac/permissions', { token: adminToken });
    const tenantsManagePerm = allPerms.data.find((p) => p.code === 'tenants.manage');
    assert.ok(tenantsManagePerm);

    const setPerms = await reqJson(baseUrl, `/api/admin/rbac/roles/${createdRoleId}/permissions`, {
      method: 'PUT',
      token: adminToken,
      body: { permission_ids: [createdPermId, tenantsManagePerm.id] },
    });
    assert.strictEqual(setPerms.status, 200);
    console.log(`FITUR 13 PASSED: peran '${testRoleCode}' & izin '${testPermCode}' ditambah & dipetakan di DB.`);

    // Daftar user baru (customer) lalu login
    const reg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Uji RBAC', email: testEmail, password: testPass, role: 'customer' },
    });
    assert.strictEqual(reg.status, 201);
    const custAuth = await loginDirect(baseUrl, testEmail, testPass);
    const custToken = custAuth.token;
    const custId = custAuth.user.id;

    // --- FITUR 15: Dua peran berbeda menerima daftar izin (dan menu tampilan) berbeda ---
    assert.ok(adminAuth.user.permissions.includes('roles.manage'));
    assert.ok(!custAuth.user.permissions.includes('roles.manage'));
    assert.ok(!custAuth.user.permissions.includes('tenants.manage'));
    assert.ok(custAuth.user.permissions.includes('bookings.view'));
    console.log('FITUR 15 PASSED: super_admin dan customer memiliki set izin & menu tampilan berbeda.');

    // --- FITUR 16 (bagian 1): Akses langsung alamat terlarang ditolak di server (403) ---
    const directPageDeny = await reqJson(baseUrl, '/api/auth/check-access?path=/admin/tenan', { token: custToken });
    const directApiDeny = await reqJson(baseUrl, '/api/admin/tenants', { token: custToken });
    assert.strictEqual(directPageDeny.status, 403);
    assert.strictEqual(directApiDeny.status, 403);

    // --- FITUR 14 + FITUR 16 (bagian 2): Tetapkan 2 peran -> izin tergabung & langsung berlaku; cabut -> langsung ditolak ---
    const allRoles = await reqJson(baseUrl, '/api/admin/rbac/roles', { token: adminToken });
    const custRole = allRoles.data.find((r) => r.code === 'customer');
    assert.ok(custRole);

    const assignTwo = await reqJson(baseUrl, `/api/admin/rbac/users/${custId}/roles`, {
      method: 'PUT',
      token: adminToken,
      body: { role_ids: [custRole.id, createdRoleId] },
    });
    assert.strictEqual(assignTwo.status, 200);

    // Cek sesi yang sama pada permintaan berikutnya: gabungan izin kedua peran langsung aktif!
    const meWithTwo = await reqJson(baseUrl, '/api/auth/me', { token: custToken });
    assert.ok(meWithTwo.data.user.permissions.includes('bookings.view'), 'Harus tetap punya izin customer');
    assert.ok(meWithTwo.data.user.permissions.includes(testPermCode), 'Harus mendapat izin dari peran kedua');
    assert.ok(meWithTwo.data.user.permissions.includes('tenants.manage'), 'Harus mendapat tenants.manage');
    const directAfterGrant = await reqJson(baseUrl, '/api/auth/check-access?path=/admin/tenan', { token: custToken });
    assert.strictEqual(directAfterGrant.status, 200);

    // Cabut peran kedua -> permintaan berikutnya langsung ditolak kembali (403)!
    const revokeSecond = await reqJson(baseUrl, `/api/admin/rbac/users/${custId}/roles`, {
      method: 'PUT',
      token: adminToken,
      body: { role_ids: [custRole.id] },
    });
    assert.strictEqual(revokeSecond.status, 200);
    const meAfterRevoke = await reqJson(baseUrl, '/api/auth/me', { token: custToken });
    assert.ok(!meAfterRevoke.data.user.permissions.includes(testPermCode));
    const directAfterRevoke = await reqJson(baseUrl, '/api/auth/check-access?path=/admin/tenan', { token: custToken });
    assert.strictEqual(directAfterRevoke.status, 403);
    console.log('FITUR 14 & 16 PASSED: 2 peran tergabung, pencabutan segera memblokir akses sisi server (403).');
  } finally {
    await db.query('DELETE FROM users WHERE email=?', [testEmail]).catch(() => {});
    if (createdRoleId) await db.query('DELETE FROM roles WHERE id=?', [createdRoleId]).catch(() => {});
    if (createdPermId) await db.query('DELETE FROM permissions WHERE id=?', [createdPermId]).catch(() => {});
    server.close();
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
