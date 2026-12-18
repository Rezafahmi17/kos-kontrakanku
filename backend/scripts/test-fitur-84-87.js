/**
 * Uji penerimaan Fitur 84 (Google/Facebook/X), Fitur 85 (Taut/Lepas akun sosial & blokir lepas terakhir tanpa sandi),
 * Fitur 86 (Penggabungan akun saat surel sudah terdaftar), dan Fitur 87 (Masuk tanpa sandi lewat tautan sekali pakai).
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

async function doOAuth(baseUrl, provider, email, name) {
  const s = await reqJson(baseUrl, `/api/auth/oauth/${provider}/start`);
  assert.strictEqual(s.status, 200, `${provider} start harus 200`);
  const a = await reqJson(baseUrl, `/api/auth/oauth/${provider}/authorize`, {
    method: 'POST',
    body: { state: s.data.state, email, name },
  });
  assert.strictEqual(a.status, 200, `${provider} authorize harus 200`);
  return reqJson(baseUrl, `/api/auth/oauth/${provider}/callback`, {
    method: 'POST',
    body: { state: a.data.state, code: a.data.code },
  });
}

async function main() {
  // Migrasi kolom baru + tabel baru ke Neon
  await db.rawQuery('ALTER TABLE users ADD COLUMN IF NOT EXISTS has_password SMALLINT NOT NULL DEFAULT 1');
  const ddl = fs.readFileSync(path.join(__dirname, '../schema.postgres.sql'), 'utf8');
  await db.rawQuery(ddl);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const ts = Date.now();
  const gEmail = `f84.google.${ts}@gmail.com`;
  const fbEmail = `f84.fb.${ts}@facebook.com`;
  const xEmail = `f84.x.${ts}@x.com`;
  const localEmail = `f86.local.${ts}@example.com`;
  const localPass = 'RahasiaKu99';

  try {
    // --- FITUR 84: Ketiga penyedia (Google, Facebook, X) memakai pola & rute generik yang sama ---
    const rg = await doOAuth(baseUrl, 'google', gEmail, 'User Google');
    const rfb = await doOAuth(baseUrl, 'facebook', fbEmail, 'User Facebook');
    const rx = await doOAuth(baseUrl, 'x', xEmail, 'User X');
    assert.strictEqual(rg.status, 200);
    assert.strictEqual(rfb.status, 200);
    assert.strictEqual(rx.status, 200);
    assert.ok(rg.data.token && rfb.data.token && rx.data.token);
    console.log('FITUR 84 PASSED: Google, Facebook, dan X berhasil masuk lewat rute generik.');

    // --- FITUR 85: Pelepasan akun sosial terakhir tanpa sandi ditolak; penautan & pelepasan tercatat ---
    const listG = await reqJson(baseUrl, '/api/auth/external-identities', { token: rg.data.token });
    assert.strictEqual(listG.data.length, 1);
    const onlyId = listG.data[0].id;
    const blockUnlink = await reqJson(baseUrl, `/api/auth/external-identities/${onlyId}`, {
      method: 'DELETE',
      token: rg.data.token,
    });
    assert.strictEqual(blockUnlink.status, 400, 'Lepas akun sosial terakhir tanpa sandi harus ditolak 400');

    // Tautkan penyedia kedua (Facebook), lalu lepas Facebook -> diizinkan dan tercatat pada riwayat
    const addSecond = await reqJson(baseUrl, '/api/auth/external-identities/link', {
      method: 'POST',
      token: rg.data.token,
      body: { provider: 'facebook', provider_user_id: `fb-extra-${ts}`, provider_email: gEmail },
    });
    assert.strictEqual(addSecond.status, 201);
    const okUnlink = await reqJson(baseUrl, `/api/auth/external-identities/${addSecond.data.id}`, {
      method: 'DELETE',
      token: rg.data.token,
    });
    assert.strictEqual(okUnlink.status, 200);
    const hist = await reqJson(baseUrl, '/api/auth/external-identities/history', { token: rg.data.token });
    const actions = hist.data.map((h) => h.action);
    assert.ok(actions.includes('link_facebook') && actions.includes('unlink_facebook'), 'Riwayat link & unlink harus tercatat');
    console.log(`FITUR 85 PASSED: blokir lepas terakhir=${blockUnlink.status}, riwayat tercatat=${JSON.stringify(actions)}`);

    // --- FITUR 86: Penggabungan akun saat surel sudah terdaftar wajib bukti kepemilikan akun lama ---
    const reg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Pemilik Lama', email: localEmail, password: localPass, role: 'customer' },
    });
    assert.strictEqual(reg.status, 201);

    // Masuk via Google memakai surel yang sudah terdaftar -> TIDAK langsung diberi token
    const mergeInit = await doOAuth(baseUrl, 'google', localEmail, 'Penyerang / Pemilik');
    assert.strictEqual(mergeInit.status, 200);
    assert.strictEqual(mergeInit.data.requires_merge_verification, true);
    assert.ok(!mergeInit.data.token, 'Tidak boleh otomatis memberi token saat email sudah terdaftar');

    // Konfirmasi dengan sandi salah -> ditolak 401
    const badMerge = await reqJson(baseUrl, '/api/auth/oauth/confirm-merge', {
      method: 'POST',
      body: { merge_token: mergeInit.data.merge_token, password: 'SandiSalah99' },
    });
    assert.strictEqual(badMerge.status, 401);

    // Konfirmasi dengan sandi akun lama yang benar -> berhasil digabung dan mendapat token
    const okMerge = await reqJson(baseUrl, '/api/auth/oauth/confirm-merge', {
      method: 'POST',
      body: { merge_token: mergeInit.data.merge_token, password: localPass },
    });
    assert.strictEqual(okMerge.status, 200);
    assert.strictEqual(okMerge.data.merged, true);
    assert.ok(okMerge.data.token);
    console.log(`FITUR 86 PASSED: auto-login diblokir, sandi salah=${badMerge.status}, sandi benar merged=${okMerge.data.merged}`);

    // --- FITUR 87: Masuk tanpa kata sandi lewat tautan sekali pakai (token tersimpan sebagai hash) ---
    const reqMagic = await reqJson(baseUrl, '/api/auth/magic-link/request', {
      method: 'POST',
      body: { email: localEmail, origin: 'http://localhost:3000' },
    });
    assert.strictEqual(reqMagic.status, 200);
    assert.ok(reqMagic.data.dev_magic_link);
    const rawMagicToken = new URL(reqMagic.data.dev_magic_link).searchParams.get('magic_token');
    assert.ok(rawMagicToken);

    // Verifikasi token di database tersimpan sebagai hash, bukan teks asli
    const [dbTokens] = await db.query('SELECT token_hash FROM magic_login_tokens WHERE email=? ORDER BY id DESC LIMIT 1', [localEmail]);
    assert.ok(dbTokens[0] && dbTokens[0].token_hash !== rawMagicToken && dbTokens[0].token_hash.length === 64);

    // Pakai sekali -> berhasil 200
    const use1 = await reqJson(baseUrl, '/api/auth/magic-link/verify', {
      method: 'POST',
      body: { token: rawMagicToken },
    });
    assert.strictEqual(use1.status, 200);
    assert.ok(use1.data.token);

    // Pakai kedua kali -> ditolak 401
    const use2 = await reqJson(baseUrl, '/api/auth/magic-link/verify', {
      method: 'POST',
      body: { token: rawMagicToken },
    });
    assert.strictEqual(use2.status, 401);

    // Uji token kedaluwarsa -> ditolak 401
    const reqExp = await reqJson(baseUrl, '/api/auth/magic-link/request', {
      method: 'POST',
      body: { email: localEmail, origin: 'http://localhost:3000' },
    });
    const expToken = new URL(reqExp.data.dev_magic_link).searchParams.get('magic_token');
    await db.query("UPDATE magic_login_tokens SET expires_at = NOW() - INTERVAL '1 minute' WHERE email=? AND used=0", [localEmail]);
    const useExp = await reqJson(baseUrl, '/api/auth/magic-link/verify', {
      method: 'POST',
      body: { token: expToken },
    });
    assert.strictEqual(useExp.status, 401);
    console.log(`FITUR 87 PASSED: hash_len=${dbTokens[0].token_hash.length}, use1=${use1.status}, reuse=${use2.status}, expired=${useExp.status}`);
  } finally {
    await db.query('DELETE FROM users WHERE email IN (?, ?, ?, ?)', [gEmail, fbEmail, xEmail, localEmail]).catch(() => {});
    await db.query("DELETE FROM oauth_states WHERE created_at > NOW() - INTERVAL '5 minutes'").catch(() => {});
    server.close();
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
