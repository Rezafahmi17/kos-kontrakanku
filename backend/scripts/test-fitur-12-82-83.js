/**
 * Bukti uji penerimaan Fitur 12 (SQL Injection), Fitur 82 (Tabel identitas eksternal),
 * dan Fitur 83 (Masuk dengan Google OAuth) terhadap PostgreSQL (Neon) + Express API.
 */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const app = require('../src/app');
const db = require('../src/config/db');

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

async function main() {
  // 1. Terapkan migrasi tabel baru bila belum ada di Neon
  const ddl = fs.readFileSync(path.join(__dirname, '../schema.postgres.sql'), 'utf8');
  await db.rawQuery(ddl);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const suffix = Date.now();
  const googleEmail = `oauth.test.${suffix}@gmail.com`;
  const secondEmail = `second.test.${suffix}@gmail.com`;

  try {
    // --- FITUR 12: Uji minimal 5 masukan SQL Injection pada proses masuk ---
    const sqliPayloads = [
      { label: "OR tautology", email: "' OR '1'='1", password: "' OR '1'='1" },
      { label: "Comment bypass", email: "admin@simkos.com' -- ", password: "x" },
      { label: "UNION SELECT", email: "' UNION SELECT 1,2,3,4,5--", password: "abc" },
      { label: "Stacked DROP TABLE", email: "x'; DROP TABLE users; --", password: "abc" },
      { label: "Boolean LIMIT bypass", email: "' OR 1=1 LIMIT 1 --", password: "abc" },
      { label: "Double-quote bypass", email: 'admin" OR ""="', password: '" OR ""="' },
    ];

    for (const p of sqliPayloads) {
      const r = await reqJson(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: p.email, password: p.password },
      });
      assert.strictEqual(r.status, 401, `Payload ${p.label} harus ditolak 401, dapat ${r.status}`);
      assert.ok(!r.data.token && !r.data.requires_2fa, `Payload ${p.label} tidak boleh tembus`);
    }
    const [countAfter] = await db.query('SELECT COUNT(*)::int AS total FROM users');
    assert.ok(countAfter[0].total > 0, 'Tabel users harus tetap utuh setelah uji SQLi');
    console.log(`FITUR 12 PASSED: ${sqliPayloads.length} payload SQL Injection ditolak (401), tabel users utuh (${countAfter[0].total} akun).`);

    // --- FITUR 83: Uji Google OAuth (pembatalan, gagal penyedia, login 1 buat akun, login 2 akun sama) ---
    // 83a. Pembatalan di penyedia
    const sCancel = await reqJson(baseUrl, '/api/auth/oauth/google/start');
    assert.strictEqual(sCancel.status, 200);
    const cbCancel = await reqJson(baseUrl, '/api/auth/oauth/google/callback', {
      method: 'POST',
      body: { state: sCancel.data.state, error: 'access_denied' },
    });
    assert.strictEqual(cbCancel.status, 400);
    console.log(`FITUR 83a PASSED (cancel): status=${cbCancel.status}, msg="${cbCancel.data.message}"`);

    // 83b. Kegagalan penyedia (state tidak valid / provider error) tidak membuat akun setengah jadi
    const cbFail = await reqJson(baseUrl, '/api/auth/oauth/google/callback', {
      method: 'POST',
      body: { state: 'invalid-state', code: 'fake-code' },
    });
    assert.strictEqual(cbFail.status, 400);
    const [beforeRows] = await db.query('SELECT id FROM users WHERE LOWER(email)=?', [googleEmail]);
    assert.strictEqual(beforeRows.length, 0, 'Gagal OAuth tidak boleh membuat akun setengah jadi');
    console.log(`FITUR 83b PASSED (fail): status=${cbFail.status}, akun setengah jadi=0`);

    // 83c. Login Google pertama kali -> buat akun lokal + external_identities
    const s1 = await reqJson(baseUrl, '/api/auth/oauth/google/start');
    const a1 = await reqJson(baseUrl, '/api/auth/oauth/google/authorize', {
      method: 'POST',
      body: { state: s1.data.state, email: googleEmail, name: 'Uji Google Satu' },
    });
    assert.strictEqual(a1.status, 200);
    const cb1 = await reqJson(baseUrl, '/api/auth/oauth/google/callback', {
      method: 'POST',
      body: { state: a1.data.state, code: a1.data.code },
    });
    assert.strictEqual(cb1.status, 200);
    assert.strictEqual(cb1.data.is_new_user, true);
    assert.ok(cb1.data.token);
    const createdUserId = cb1.data.user.id;

    // 83d. Login Google kedua kali -> mengenali user yang sama (is_new_user: false, user.id sama)
    const s2 = await reqJson(baseUrl, '/api/auth/oauth/google/start');
    const a2 = await reqJson(baseUrl, '/api/auth/oauth/google/authorize', {
      method: 'POST',
      body: { state: s2.data.state, email: googleEmail, name: 'Uji Google Satu' },
    });
    const cb2 = await reqJson(baseUrl, '/api/auth/oauth/google/callback', {
      method: 'POST',
      body: { state: a2.data.state, code: a2.data.code },
    });
    assert.strictEqual(cb2.status, 200);
    assert.strictEqual(cb2.data.is_new_user, false);
    assert.strictEqual(cb2.data.user.id, createdUserId);
    console.log(`FITUR 83c/d PASSED (first & repeat login): user_id=${createdUserId}, login1.new=${cb1.data.is_new_user}, login2.new=${cb2.data.is_new_user}`);

    // --- FITUR 82: Uji multi-penyedia per akun & larangan duplikasi identitas di akun berbeda ---
    // 82a. Satu pengguna menautkan Facebook dan X selain Google yang sudah tertaut
    const linkFb = await reqJson(baseUrl, '/api/auth/external-identities/link', {
      method: 'POST',
      token: cb2.data.token,
      body: { provider: 'facebook', provider_user_id: `fb-${suffix}`, provider_email: googleEmail },
    });
    assert.strictEqual(linkFb.status, 201);
    const linkX = await reqJson(baseUrl, '/api/auth/external-identities/link', {
      method: 'POST',
      token: cb2.data.token,
      body: { provider: 'x', provider_user_id: `x-${suffix}`, provider_email: googleEmail },
    });
    assert.strictEqual(linkX.status, 201);
    const listMine = await reqJson(baseUrl, '/api/auth/external-identities', { token: cb2.data.token });
    assert.strictEqual(listMine.data.length, 3, 'Satu akun harus bisa memiliki 3 penyedia (google, facebook, x)');

    // 82b. Buat akun kedua dan coba tautkan Facebook ID yang sama -> harus ditolak 409 oleh UNIQUE(provider, provider_user_id)
    const sOther = await reqJson(baseUrl, '/api/auth/oauth/google/start');
    const aOther = await reqJson(baseUrl, '/api/auth/oauth/google/authorize', {
      method: 'POST',
      body: { state: sOther.data.state, email: secondEmail, name: 'Uji Akun Kedua' },
    });
    const cbOther = await reqJson(baseUrl, '/api/auth/oauth/google/callback', {
      method: 'POST',
      body: { state: aOther.data.state, code: aOther.data.code },
    });
    assert.strictEqual(cbOther.status, 200);
    const dupLink = await reqJson(baseUrl, '/api/auth/external-identities/link', {
      method: 'POST',
      token: cbOther.data.token,
      body: { provider: 'facebook', provider_user_id: `fb-${suffix}` },
    });
    assert.strictEqual(dupLink.status, 409, 'Identitas eksternal sama di akun berbeda harus ditolak 409');
    console.log(`FITUR 82 PASSED: 1 akun terhubung ${listMine.data.length} penyedia (google, facebook, x), duplikasi ke akun lain ditolak ${dupLink.status}.`);
  } finally {
    // Bersihkan data uji agar database Neon tetap rapi
    await db.query('DELETE FROM users WHERE email IN (?, ?)', [googleEmail, secondEmail]).catch(() => {});
    await db.query("DELETE FROM oauth_states WHERE provider='google' AND created_at > NOW() - INTERVAL '5 minutes'").catch(() => {});
    server.close();
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
