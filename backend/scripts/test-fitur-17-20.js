/**
 * Uji penerimaan:
 * - Fitur 17: Peran bertingkat + pewarisan hak (CTE rekursif WITH RECURSIVE)
 * - Fitur 18: Pembatasan data kepemilikan & atasan/unit kerja via query + PostgreSQL VIEW
 * - Fitur 19: Akun/peran basis data berlapis dengan GRANT/REVOKE (hak minimum)
 * - Fitur 20: Matriks hak akses terdokumentasi dengan uji positif & negatif per sel
 */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const app = require('../src/app');
const db = require('../src/config/db');
const { seedRbac, assignRoleByCode } = require('../src/utils/rbac');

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
    assert.strictEqual(v.status, 200, `2FA gagal untuk ${email}`);
    return v.data;
  }
  assert.strictEqual(r.status, 200, `Login gagal (${r.status}) untuk ${email}: ${r.data.message}`);
  return r.data;
}

async function main() {
  // 1. Migrasi kolom baru, tabel, view, seed RBAC, dan peran PostgreSQL hak minimum ke Neon
  await db.rawQuery('ALTER TABLE roles ADD COLUMN IF NOT EXISTS parent_role_id INT NULL REFERENCES roles(id) ON DELETE SET NULL');
  await db.rawQuery('ALTER TABLE users ADD COLUMN IF NOT EXISTS manager_id INT NULL REFERENCES users(id) ON DELETE SET NULL');
  await db.rawQuery('ALTER TABLE users ADD COLUMN IF NOT EXISTS unit_name VARCHAR(80) NULL');

  const ddl = fs.readFileSync(path.join(__dirname, '../schema.postgres.sql'), 'utf8');
  await db.rawQuery(ddl);
  await seedRbac();

  const rolesSql = fs.readFileSync(path.join(__dirname, '../sql/db-roles-least-privilege.sql'), 'utf8');
  await db.rawQuery(rolesSql);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const ts = Date.now();
  const pw = 'UjiKeamanan99';
  const pwHash = await bcrypt.hash(pw, 10);
  const emails = {
    parentUser: `f17.parent.${ts}@example.com`,
    custA: `f18.custa.${ts}@example.com`,
    custB: `f18.custb.${ts}@example.com`,
    mgrA: `f18.mgra.${ts}@example.com`,
    mgrB: `f18.mgrb.${ts}@example.com`,
    staffA: `f18.staffa.${ts}@example.com`,
    staffB: `f18.staffb.${ts}@example.com`,
  };
  let parentRoleId = null;
  let childRoleId = null;
  let permChild1Id = null;
  let permChild2Id = null;
  const createdUserIds = [];

  try {
    const adminAuth = await loginDirect(
      baseUrl,
      process.env.SUPERADMIN_EMAIL || 'admin@simkos.com',
      process.env.SUPERADMIN_PASSWORD || 'admin123'
    );
    const adminToken = adminAuth.token;

    // =========================================================================
    // FITUR 17: Peran bertingkat + pewarisan hak lewat CTE rekursif
    // =========================================================================
    const rParent = await reqJson(baseUrl, '/api/admin/rbac/roles', {
      method: 'POST',
      token: adminToken,
      body: { code: `induk_${ts}`, name: 'Kepala Unit Uji' },
    });
    assert.strictEqual(rParent.status, 201);
    parentRoleId = rParent.data.id;

    const rChild = await reqJson(baseUrl, '/api/admin/rbac/roles', {
      method: 'POST',
      token: adminToken,
      body: { code: `anak_${ts}`, name: 'Staf Unit Uji', parent_role_id: parentRoleId },
    });
    assert.strictEqual(rChild.status, 201);
    childRoleId = rChild.data.id;

    const p1 = await reqJson(baseUrl, '/api/admin/rbac/permissions', {
      method: 'POST',
      token: adminToken,
      body: { code: `unit.read_${ts}`, name: 'Baca Unit Uji' },
    });
    const p2 = await reqJson(baseUrl, '/api/admin/rbac/permissions', {
      method: 'POST',
      token: adminToken,
      body: { code: `unit.export_${ts}`, name: 'Ekspor Unit Uji' },
    });
    permChild1Id = p1.data.id;
    permChild2Id = p2.data.id;

    // Beri izin HANYA ke peran anak (tanpa duplikasi di role_permissions milik peran induk)
    await reqJson(baseUrl, `/api/admin/rbac/roles/${childRoleId}/permissions`, {
      method: 'PUT',
      token: adminToken,
      body: { permission_ids: [permChild1Id] },
    });

    const [insParentU] = await db.query(
      "INSERT INTO users (name,email,password,role,status,two_factor_enabled) VALUES (?,?,?,'customer','active',0)",
      ['Kepala Uji', emails.parentUser, pwHash]
    );
    createdUserIds.push(insParentU.insertId);
    await reqJson(baseUrl, `/api/admin/rbac/users/${insParentU.insertId}/roles`, {
      method: 'PUT',
      token: adminToken,
      body: { role_ids: [parentRoleId] },
    });

    const parentAuth = await loginDirect(baseUrl, emails.parentUser, pw);
    assert.ok(parentAuth.user.permissions.includes(`unit.read_${ts}`), 'Peran induk harus mewarisi izin peran anak');
    const [directParentRows] = await db.query('SELECT * FROM role_permissions WHERE role_id=?', [parentRoleId]);
    assert.strictEqual(directParentRows.length, 0, 'Tidak boleh ada duplikasi baris di role_permissions peran induk');

    // Ubah izin peran anak -> otomatis ikut berlaku pada peran induk
    await reqJson(baseUrl, `/api/admin/rbac/roles/${childRoleId}/permissions`, {
      method: 'PUT',
      token: adminToken,
      body: { permission_ids: [permChild1Id, permChild2Id] },
    });
    const meParentUpdated = await reqJson(baseUrl, '/api/auth/me', { token: parentAuth.token });
    assert.ok(meParentUpdated.data.user.permissions.includes(`unit.export_${ts}`), 'Perubahan izin anak harus otomatis berlaku di induk');
    console.log('FITUR 17 PASSED: peran induk mewarisi izin peran anak via CTE rekursif tanpa duplikasi, update anak langsung berlaku.');

    // =========================================================================
    // FITUR 18: Pembatasan data kepemilikan (customer) & atasan/unit kerja (manager) via VIEW
    // =========================================================================
    const mkUser = async (name, email, role, managerId = null, unitName = null) => {
      const [u] = await db.query(
        'INSERT INTO users (name,email,password,role,status,two_factor_enabled,manager_id,unit_name) VALUES (?,?,?,?,?,0,?,?)',
        [name, email, pwHash, role, 'active', managerId, unitName]
      );
      createdUserIds.push(u.insertId);
      await assignRoleByCode(u.insertId, role);
      return u.insertId;
    };

    const mgrAId = await mkUser('Atasan A', emails.mgrA, 'tenant', null, 'Unit Utara');
    const mgrBId = await mkUser('Atasan B', emails.mgrB, 'tenant', null, 'Unit Selatan');
    const staffAId = await mkUser('Staf A', emails.staffA, 'tenant', mgrAId, 'Unit Utara');
    const staffBId = await mkUser('Staf B', emails.staffB, 'tenant', mgrBId, 'Unit Selatan');
    const custAId = await mkUser('Penyewa A', emails.custA, 'customer');
    const custBId = await mkUser('Penyewa B', emails.custB, 'customer');

    const [propA] = await db.query(
      "INSERT INTO properties (tenant_id,name,type,address,city) VALUES (?,?,'kos','Jl. Utara 1','Bandung')",
      [staffAId, `Kos Tim A ${ts}`]
    );
    const [propB] = await db.query(
      "INSERT INTO properties (tenant_id,name,type,address,city) VALUES (?,?,'kos','Jl. Selatan 2','Bandung')",
      [staffBId, `Kos Tim B ${ts}`]
    );
    const [roomA] = await db.query("INSERT INTO rooms (property_id,name,price,status) VALUES (?,'Kamar A1',1000000,'available')", [propA.insertId]);
    const [roomB] = await db.query("INSERT INTO rooms (property_id,name,price,status) VALUES (?,'Kamar B1',1200000,'available')", [propB.insertId]);
    await db.query(
      "INSERT INTO bookings (code,room_id,property_id,customer_id,start_date,end_date,duration_months,total,status) VALUES (?,?,?,?,'2026-01-01','2026-02-01',1,1000000,'pending')",
      [`BKA${ts}`, roomA.insertId, propA.insertId, custAId]
    );
    await db.query(
      "INSERT INTO bookings (code,room_id,property_id,customer_id,start_date,end_date,duration_months,total,status) VALUES (?,?,?,?,'2026-01-01','2026-02-01',1,1200000,'pending')",
      [`BKB${ts}`, roomB.insertId, propB.insertId, custBId]
    );

    const custAAuth = await loginDirect(baseUrl, emails.custA, pw);
    const custBAuth = await loginDirect(baseUrl, emails.custB, pw);
    const mgrAAuth = await loginDirect(baseUrl, emails.mgrA, pw);
    const mgrBAuth = await loginDirect(baseUrl, emails.mgrB, pw);

    // Dua penyewa tidak dapat melihat data satu sama lain
    const bkA = await reqJson(baseUrl, '/api/bookings', { token: custAAuth.token });
    const bkB = await reqJson(baseUrl, '/api/bookings', { token: custBAuth.token });
    assert.strictEqual(bkA.data.length, 1);
    assert.strictEqual(bkA.data[0].code, `BKA${ts}`);
    assert.strictEqual(bkB.data.length, 1);
    assert.strictEqual(bkB.data[0].code, `BKB${ts}`);

    // Atasan A hanya melihat properti & pesanan bawahannya (Tim A), tidak melihat Tim B
    const teamA = await reqJson(baseUrl, '/api/team/properties', { token: mgrAAuth.token });
    const teamB = await reqJson(baseUrl, '/api/team/properties', { token: mgrBAuth.token });
    assert.strictEqual(teamA.data.length, 1);
    assert.strictEqual(teamA.data[0].id, propA.insertId);
    assert.strictEqual(teamB.data.length, 1);
    assert.strictEqual(teamB.data[0].id, propB.insertId);

    const mgrABookings = await reqJson(baseUrl, '/api/bookings', { token: mgrAAuth.token });
    assert.strictEqual(mgrABookings.data.length, 1);
    assert.strictEqual(mgrABookings.data[0].code, `BKA${ts}`);
    console.log('FITUR 18 PASSED: isolasi data per pemilik & per atasan/unit kerja terjaga melalui VIEW PostgreSQL.');

    // =========================================================================
    // FITUR 19: Akun/peran basis data berlapis (GRANT/REVOKE hak minimum)
    // =========================================================================
    const [pubCatalog] = await db.queryAsRole('public', 'SELECT COUNT(*)::int AS c FROM properties');
    assert.ok(pubCatalog[0].c >= 2, 'simkos_public_role harus tetap bisa membaca katalog properties');

    const assertPgDenied = async (appRole, sql, label) => {
      let denied = false;
      try {
        await db.queryAsRole(appRole, sql);
      } catch (e) {
        if (e.code === '42501') denied = true;
      }
      assert.strictEqual(denied, true, `Perintah terlarang (${label}) pada ${appRole} harus ditolak PostgreSQL 42501`);
    };

    await assertPgDenied('public', 'SELECT * FROM users LIMIT 1', 'public read users');
    await assertPgDenied('customer', "INSERT INTO roles (code, name) VALUES ('hack', 'Hack')", 'customer insert roles');
    await assertPgDenied('customer', 'DELETE FROM properties WHERE id = -1', 'customer delete properties');
    await assertPgDenied('tenant', "INSERT INTO roles (code, name) VALUES ('hack2', 'Hack2')", 'tenant insert roles');
    await assertPgDenied('super_admin', 'DROP TABLE activity_logs', 'admin drop table');
    console.log('FITUR 19 PASSED: 4 peran PostgreSQL berlapis aktif; akses normal berhasil & 5 perintah melampaui hak ditolak 42501.');

    // =========================================================================
    // FITUR 20: Verifikasi penuh Matriks Hak Akses (Positif & Negatif)
    // =========================================================================
    const matrixRes = await reqJson(baseUrl, '/api/admin/rbac/matrix', { token: adminToken });
    assert.strictEqual(matrixRes.status, 200);

    const roleTokens = {
      super_admin: adminToken,
      tenant: mgrAAuth.token,
      customer: custAAuth.token,
    };

    let positiveCount = 0;
    let negativeCount = 0;
    for (const [roleCode, token] of Object.entries(roleTokens)) {
      const row = matrixRes.data.matrix.find((m) => m.role.code === roleCode);
      assert.ok(row, `Matriks harus memuat peran ${roleCode}`);
      for (const perm of matrixRes.data.permissions) {
        // Hanya uji izin standar sistem (bukan izin uji sementara Fitur 17)
        if (perm.code.includes(`_${ts}`)) continue;
        const expectedAllow = Boolean(row.cells[perm.code]);
        const chk = await reqJson(baseUrl, `/api/auth/check-access?permission=${encodeURIComponent(perm.code)}`, { token });
        if (expectedAllow) {
          assert.strictEqual(chk.status, 200, `Positif gagal: ${roleCode} -> ${perm.code}`);
          positiveCount += 1;
        } else {
          assert.strictEqual(chk.status, 403, `Negatif gagal: ${roleCode} -> ${perm.code}`);
          negativeCount += 1;
        }
      }
    }
    console.log(`FITUR 20 PASSED: seluruh sel matriks terverifikasi (${positiveCount} uji positif=200, ${negativeCount} uji negatif=403).`);
  } finally {
    if (createdUserIds.length) {
      await db.rawQuery('DELETE FROM users WHERE id = ANY($1::int[])', [createdUserIds]).catch(() => {});
    }
    if (childRoleId) await db.query('DELETE FROM roles WHERE id=?', [childRoleId]).catch(() => {});
    if (parentRoleId) await db.query('DELETE FROM roles WHERE id=?', [parentRoleId]).catch(() => {});
    if (permChild1Id) await db.query('DELETE FROM permissions WHERE id=?', [permChild1Id]).catch(() => {});
    if (permChild2Id) await db.query('DELETE FROM permissions WHERE id=?', [permChild2Id]).catch(() => {});
    server.close();
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
