/**
 * Uji penerimaan Fitur 21 (Hak sementara & kedaluwarsa), Fitur 22 (Persetujuan perubahan hak oleh orang kedua),
 * Fitur 90 (Multi organisasi & isolasi lintas org), Fitur 91 (Tinjauan hak berkala), dan
 * Fitur 92 (Pemisahan tugas pada dokumen penting di level server & constraint DB).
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
    assert.strictEqual(v.status, 200);
    return v.data;
  }
  assert.strictEqual(r.status, 200, `Login gagal (${r.status}): ${r.data.message}`);
  return r.data;
}

async function runMigrations() {
  await db.rawQuery(`
    CREATE TABLE IF NOT EXISTS organizations (
      id SERIAL PRIMARY KEY,
      code VARCHAR(50) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO organizations (id, code, name) VALUES (1, 'simkos-default', 'SIMKOS Utama') ON CONFLICT (id) DO NOTHING;
  `);

  for (const tbl of ['users', 'properties', 'rooms', 'bookings', 'payments', 'messages', 'complaints']) {
    await db.rawQuery(`ALTER TABLE ${tbl} ADD COLUMN IF NOT EXISTS org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON DELETE RESTRICT`);
    await db.rawQuery(`CREATE INDEX IF NOT EXISTS idx_${tbl}_org ON ${tbl} (org_id)`);
  }
  await db.rawQuery('ALTER TABLE user_roles ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NULL');
  await db.rawQuery('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS approved_by INT NULL REFERENCES users(id) ON DELETE SET NULL');
  await db.rawQuery(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_booking_sod') THEN
        ALTER TABLE bookings ADD CONSTRAINT chk_booking_sod CHECK (approved_by IS NULL OR approved_by <> customer_id);
      END IF;
    END $$;
  `);

  // Drop views yang menambah kolom org_id agar CREATE OR REPLACE VIEW mulus
  await db.rawQuery('DROP VIEW IF EXISTS v_owned_bookings, v_owned_payments, v_team_properties');

  const ddl = fs.readFileSync(path.join(__dirname, '../schema.postgres.sql'), 'utf8');
  await db.rawQuery(ddl);
  await seedRbac();

  const rolesSql = fs.readFileSync(path.join(__dirname, '../sql/db-roles-least-privilege.sql'), 'utf8');
  await db.rawQuery(rolesSql);
}

async function main() {
  await runMigrations();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const ts = Date.now();
  const pw = 'UjiAkses99';
  const pwHash = await bcrypt.hash(pw, 10);
  const createdUserIds = [];
  const createdOrgIds = [];
  let tempRoleId = null;

  try {
    const admin1Auth = await loginDirect(
      baseUrl,
      process.env.SUPERADMIN_EMAIL || 'admin@simkos.com',
      process.env.SUPERADMIN_PASSWORD || 'admin123'
    );
    const admin1Token = admin1Auth.token;

    // Buat Admin Kedua untuk uji maker-checker (Fitur 22 & 92)
    const [insAdmin2] = await db.query(
      "INSERT INTO users (org_id,name,email,password,role,status,two_factor_enabled) VALUES (1,'Admin Kedua',?,?,'super_admin','active',0)",
      [`admin2.${ts}@example.com`, pwHash]
    );
    createdUserIds.push(insAdmin2.insertId);
    await assignRoleByCode(insAdmin2.insertId, 'super_admin');
    const admin2Auth = await loginDirect(baseUrl, `admin2.${ts}@example.com`, pw);
    const admin2Token = admin2Auth.token;

    // Buat pengguna target biasa (customer)
    const [insTarget] = await db.query(
      "INSERT INTO users (org_id,name,email,password,role,status,two_factor_enabled) VALUES (1,'Target Uji',?,?,'customer','active',0)",
      [`target.${ts}@example.com`, pwHash]
    );
    createdUserIds.push(insTarget.insertId);
    await assignRoleByCode(insTarget.insertId, 'customer');
    const targetAuth = await loginDirect(baseUrl, `target.${ts}@example.com`, pw);
    const targetToken = targetAuth.token;

    const allRoles = await reqJson(baseUrl, '/api/admin/rbac/roles', { token: admin1Token });
    const tenantRole = allRoles.data.find((r) => r.code === 'tenant');
    const superAdminRole = allRoles.data.find((r) => r.code === 'super_admin');
    tempRoleId = tenantRole.id;

    // =========================================================================
    // FITUR 21: Pemberian hak sementara dengan tanggal berakhir & catatan
    // =========================================================================
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const grantTmp = await reqJson(baseUrl, `/api/admin/rbac/users/${insTarget.insertId}/temporary-role`, {
      method: 'POST',
      token: admin1Token,
      body: { role_id: tempRoleId, expires_at: futureIso, note: 'Akses sementara 1 jam' },
    });
    assert.strictEqual(grantTmp.status, 201);

    const meActive = await reqJson(baseUrl, '/api/auth/me', { token: targetToken });
    assert.ok(meActive.data.user.permissions.includes('properties.manage'), 'Hak sementara harus aktif sebelum kedaluwarsa');

    // Simulasikan waktu berakhir sudah lewat -> hak otomatis berhenti berlaku & tercatat 'expire'
    await db.query("UPDATE user_roles SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id=? AND role_id=?", [
      insTarget.insertId,
      tempRoleId,
    ]);
    const meExpired = await reqJson(baseUrl, '/api/auth/me', { token: targetToken });
    assert.ok(!meExpired.data.user.permissions.includes('properties.manage'), 'Hak sementara harus otomatis hilang setelah kedaluwarsa');

    const grantLogs = await reqJson(baseUrl, '/api/admin/rbac/grant-logs', { token: admin1Token });
    const myLogActions = grantLogs.data.filter((l) => l.user_id === insTarget.insertId).map((l) => l.action);
    assert.ok(myLogActions.includes('grant') && myLogActions.includes('expire'), 'Pemberian & kedaluwarsa harus tercatat');
    console.log(`FITUR 21 PASSED: hak sementara aktif lalu otomatis hangus; log=${JSON.stringify(myLogActions)}`);

    // =========================================================================
    // FITUR 22: Persetujuan perubahan hak sensitif (maker-checker)
    // =========================================================================
    const createReq = await reqJson(baseUrl, '/api/admin/rbac/access-requests', {
      method: 'POST',
      token: admin1Token,
      body: { target_user_id: insTarget.insertId, role_id: superAdminRole.id, change_type: 'grant', reason: 'Promosi admin darurat' },
    });
    assert.strictEqual(createReq.status, 201);
    const accessReqId = createReq.data.id;

    // Sebelum disetujui -> hak belum berlaku!
    const meBeforeApp = await reqJson(baseUrl, '/api/auth/me', { token: targetToken });
    assert.ok(!meBeforeApp.data.user.permissions.includes('roles.manage'), 'Hak sensitif tidak boleh berlaku sebelum disetujui');

    // Pengaju mencoba menyetujui pengajuannya sendiri -> ditolak 403!
    const selfApprove = await reqJson(baseUrl, `/api/admin/rbac/access-requests/${accessReqId}/decide`, {
      method: 'PUT',
      token: admin1Token,
      body: { decision: 'approved', note: 'Coba setujui sendiri' },
    });
    assert.strictEqual(selfApprove.status, 403);

    // Admin kedua menyetujui -> berhasil 200 dan hak langsung aktif!
    const secondApprove = await reqJson(baseUrl, `/api/admin/rbac/access-requests/${accessReqId}/decide`, {
      method: 'PUT',
      token: admin2Token,
      body: { decision: 'approved', note: 'Terverifikasi oleh admin kedua' },
    });
    assert.strictEqual(secondApprove.status, 200);
    const meAfterApp = await reqJson(baseUrl, '/api/auth/me', { token: targetToken });
    assert.ok(meAfterApp.data.user.permissions.includes('roles.manage'), 'Setelah disetujui admin kedua, hak harus aktif');
    console.log(`FITUR 22 PASSED: belum berlaku saat pending, self-approve=${selfApprove.status}, admin2-approve=${secondApprove.status}.`);

    // =========================================================================
    // FITUR 91: Tinjauan hak akses berkala (tampil terakhir masuk + catat keep/revoke)
    // =========================================================================
    const revList = await reqJson(baseUrl, '/api/admin/rbac/access-reviews', { token: admin1Token });
    assert.strictEqual(revList.status, 200);
    const targetRow = revList.data.users.find((u) => u.id === insTarget.insertId);
    assert.ok(targetRow && targetRow.last_login_at, 'Halaman tinjauan harus menampilkan waktu terakhir masuk');

    const keepRes = await reqJson(baseUrl, '/api/admin/rbac/access-reviews', {
      method: 'POST',
      token: admin1Token,
      body: { target_user_id: insTarget.insertId, decision: 'keep', note: 'Masih aktif triwulan ini' },
    });
    assert.strictEqual(keepRes.status, 201);

    const revokeRes = await reqJson(baseUrl, '/api/admin/rbac/access-reviews', {
      method: 'POST',
      token: admin1Token,
      body: { target_user_id: insTarget.insertId, decision: 'revoke', revoked_role_id: superAdminRole.id, note: 'Tidak lagi memerlukan hak admin' },
    });
    assert.strictEqual(revokeRes.status, 201);
    const meAfterRevoke = await reqJson(baseUrl, '/api/auth/me', { token: targetToken });
    assert.ok(!meAfterRevoke.data.user.permissions.includes('roles.manage'), 'Hak yang dicabut saat tinjauan harus segera hilang');
    console.log('FITUR 91 PASSED: tinjauan tampilkan peran & last_login_at, keputusan keep & revoke tercatat serta diterapkan.');

    // =========================================================================
    // FITUR 90: Pemisahan data antarorganisasi (multi organisasi + uji silang alamat langsung)
    // =========================================================================
    const orgA = await reqJson(baseUrl, '/api/admin/organizations', {
      method: 'POST',
      token: admin1Token,
      body: { code: `org_a_${ts}`, name: 'Organisasi Kos A' },
    });
    const orgB = await reqJson(baseUrl, '/api/admin/organizations', {
      method: 'POST',
      token: admin1Token,
      body: { code: `org_b_${ts}`, name: 'Organisasi Kos B' },
    });
    assert.strictEqual(orgA.status, 201);
    assert.strictEqual(orgB.status, 201);
    createdOrgIds.push(orgA.data.id, orgB.data.id);

    const [uOrgA] = await db.query(
      "INSERT INTO users (org_id,name,email,password,role,status,two_factor_enabled) VALUES (?,'Tenan Org A',?,?,'tenant','active',0)",
      [orgA.data.id, `orga.${ts}@example.com`, pwHash]
    );
    const [uOrgB] = await db.query(
      "INSERT INTO users (org_id,name,email,password,role,status,two_factor_enabled) VALUES (?,'Tenan Org B',?,?,'tenant','active',0)",
      [orgB.data.id, `orgb.${ts}@example.com`, pwHash]
    );
    createdUserIds.push(uOrgA.insertId, uOrgB.insertId);
    await assignRoleByCode(uOrgA.insertId, 'tenant');
    await assignRoleByCode(uOrgB.insertId, 'tenant');

    const [propOrgA] = await db.query(
      "INSERT INTO properties (org_id,tenant_id,name,type,address) VALUES (?,?,?,'kos','Jl. Org A')",
      [orgA.data.id, uOrgA.insertId, `Properti Org A ${ts}`]
    );
    const [propOrgB] = await db.query(
      "INSERT INTO properties (org_id,tenant_id,name,type,address) VALUES (?,?,?,'kos','Jl. Org B')",
      [orgB.data.id, uOrgB.insertId, `Properti Org B ${ts}`]
    );

    const authOrgA = await loginDirect(baseUrl, `orga.${ts}@example.com`, pw);
    const authOrgB = await loginDirect(baseUrl, `orgb.${ts}@example.com`, pw);

    const listA = await reqJson(baseUrl, '/api/team/properties', { token: authOrgA.token });
    const listB = await reqJson(baseUrl, '/api/team/properties', { token: authOrgB.token });
    assert.strictEqual(listA.data.length, 1);
    assert.strictEqual(listA.data[0].id, propOrgA.insertId);
    assert.strictEqual(listB.data.length, 1);
    assert.strictEqual(listB.data[0].id, propOrgB.insertId);

    // Uji silang alamat langsung: Org A mengakses ID properti milik Org B -> ditolak 404!
    const crossDirect = await reqJson(baseUrl, `/api/team/properties/${propOrgB.insertId}`, { token: authOrgA.token });
    assert.strictEqual(crossDirect.status, 404, 'Org A tidak boleh bisa mengakses properti Org B lewat alamat langsung');
    console.log(`FITUR 90 PASSED: data Org A & Org B terpisah total, akses silang langsung ditolak (${crossDirect.status}).`);

    // =========================================================================
    // FITUR 92: Pemisahan tugas pada dokumen penting (API + CHECK constraint PostgreSQL)
    // =========================================================================
    const docCreate = await reqJson(baseUrl, '/api/documents', {
      method: 'POST',
      token: admin1Token,
      body: { title: `Kontrak Sewa Penting ${ts}`, doc_type: 'kontrak_sewa', amount: 15000000 },
    });
    assert.strictEqual(docCreate.status, 201);
    const docId = docCreate.data.id;

    // 1. Pembuat mencoba menyetujui dokumennya sendiri via panggilan langsung API -> ditolak 403
    const selfDocApp = await reqJson(baseUrl, `/api/documents/${docId}/approve`, {
      method: 'PUT',
      token: admin1Token,
      body: { decision: 'approved' },
    });
    assert.strictEqual(selfDocApp.status, 403);

    // 2. Uji batasan langsung di PostgreSQL (CHECK chk_doc_maker_checker -> 23514 check_violation)
    let dbBlocked = false;
    try {
      await db.rawQuery("UPDATE important_documents SET approved_by = created_by, status = 'approved' WHERE id = $1", [docId]);
    } catch (e) {
      if (e.code === '23514') dbBlocked = true;
    }
    assert.strictEqual(dbBlocked, true, 'PostgreSQL CHECK constraint chk_doc_maker_checker harus menolak self-approval langsung');

    // 3. Admin kedua (orang berbeda) menyetujui -> berhasil 200
    const otherDocApp = await reqJson(baseUrl, `/api/documents/${docId}/approve`, {
      method: 'PUT',
      token: admin2Token,
      body: { decision: 'approved', note: 'Disetujui pemeriksa kedua' },
    });
    assert.strictEqual(otherDocApp.status, 200);
    await db.query('DELETE FROM important_documents WHERE id=?', [docId]);
    console.log(`FITUR 92 PASSED: self-approve API=${selfDocApp.status}, DB CHECK constraint=23514, admin2-approve=${otherDocApp.status}.`);
  } finally {
    if (createdUserIds.length) {
      await db.rawQuery('DELETE FROM users WHERE id = ANY($1::int[])', [createdUserIds]).catch(() => {});
    }
    if (createdOrgIds.length) {
      await db.rawQuery('DELETE FROM organizations WHERE id = ANY($1::int[])', [createdOrgIds]).catch(() => {});
    }
    server.close();
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
