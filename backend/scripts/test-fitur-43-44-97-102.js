/**
 * Uji penerimaan Fitur 43 (Tenggat & keterlambatan), Fitur 44 (Penutupan periode + trigger DB + stored procedure reopen),
 * Fitur 97 (Cetak dokumen tanpa ubah isi), Fitur 98 (Webhook pembayaran HMAC & deduplikasi),
 * Fitur 99 (Retur sebagian & pembalikan proporsional), Fitur 100 (Transaksi berulang idempoten & isolasi gagal),
 * Fitur 101 (Penahanan stok kamar sementara & kedaluwarsa otomatis), dan Fitur 102 (Diskon/promosi kuota & periode).
 */
const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
const bcrypt = require('bcryptjs');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const app = require('../src/app');
const db = require('../src/config/db');
const { runMigrations } = require('./migrate');
const { assignRoleByCode } = require('../src/utils/rbac');

const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || 'simkos-webhook-secret-2026';

async function reqJson(baseUrl, pathname, { method = 'GET', body, token, headers: extra = {} } = {}) {
  const headers = { ...extra };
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

async function main() {
  const mig = await runMigrations();
  console.log(`MIGRASI OK (${mig.totalFiles} berkas, baru: ${mig.newlyApplied.join(', ') || 'tidak ada'})`);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const ts = Date.now();
  const accountKey = `uji43_${ts}`;
  const pw = 'UjiAdv99';
  const pwHash = await bcrypt.hash(pw, 10);
  const cleanupInvoiceIds = [];
  const cleanupScheduleIds = [];
  const cleanupPromoCodes = [];
  const cleanupUserIds = [];
  let cleanupPropId = null;
  let cleanupRoomId = null;
  const testPeriodYm = '2024-02';

  try {
    const admin = await loginDirect(
      baseUrl,
      process.env.SUPERADMIN_EMAIL || 'admin@simkos.com',
      process.env.SUPERADMIN_PASSWORD || 'admin123'
    );
    const token = admin.token;

    // =========================================================================
    // FITUR 43: Tenggat dan perhitungan keterlambatan otomatis cocok hitungan manual
    // =========================================================================
    const fiveDaysAgo = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
    const overdueInv = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token,
      body: {
        account_key: accountKey,
        doc_date: '2024-02-10',
        due_date: fiveDaysAgo,
        items: [{ item_name: 'Sewa Kamar Terlambat', qty: 3, unit_price: 500000 }],
      },
    });
    assert.strictEqual(overdueInv.status, 201);
    cleanupInvoiceIds.push(overdueInv.data.id);

    const ovList = await reqJson(baseUrl, '/api/invoices/overdue', { token });
    const foundOv = ovList.data.find((x) => x.id === overdueInv.data.id);
    assert.ok(foundOv && foundOv.days_overdue >= 4 && foundOv.days_overdue <= 6, `Keterlambatan harus ~5 hari, dapat ${foundOv?.days_overdue}`);
    console.log(`FITUR 43 PASSED: dokumen jatuh tempo ${fiveDaysAgo} terdeteksi terlambat ${foundOv.days_overdue} hari.`);

    // =========================================================================
    // FITUR 97: Cetak dokumen sama persis & cetak ulang tidak mengubah nomor/isi
    // =========================================================================
    const pr1 = await reqJson(baseUrl, `/api/invoices/${overdueInv.data.id}/print`, { token });
    const pr2 = await reqJson(baseUrl, `/api/invoices/${overdueInv.data.id}/print`, { token });
    assert.strictEqual(pr1.status, 200);
    assert.strictEqual(pr1.data.invoice_number, overdueInv.data.invoice_number);
    assert.strictEqual(Number(pr1.data.total_amount), Number(overdueInv.data.total_amount));
    assert.strictEqual(pr1.data.verification_code, pr2.data.verification_code);
    console.log(`FITUR 97 PASSED: cetak ulang identik (nomor=${pr1.data.invoice_number}, kode=${pr1.data.verification_code}).`);

    // =========================================================================
    // FITUR 99: Retur sebagian proporsional & tolak retur melebihi sisa
    // =========================================================================
    const itemId = overdueInv.data.items[0].id;
    const balBeforeRet = (await reqJson(baseUrl, `/api/invoices/balance?account_key=${accountKey}`, { token })).data.balance;
    const ret1 = await reqJson(baseUrl, `/api/invoices/${overdueInv.data.id}/returns`, {
      method: 'POST',
      token,
      body: { item_id: itemId, return_qty: 1, reason: 'Potong 1 bulan sewa', account_key: accountKey },
    });
    assert.strictEqual(ret1.status, 201);
    assert.strictEqual(Number(ret1.data.refund_amount), 500000);
    assert.strictEqual(ret1.data.remaining_qty, 2);

    const balAfterRet = (await reqJson(baseUrl, `/api/invoices/balance?account_key=${accountKey}`, { token })).data.balance;
    assert.strictEqual(balAfterRet, balBeforeRet - 500000);

    // Retur 3 lagi padahal sisa tinggal 2 -> harus ditolak 400
    const overRet = await reqJson(baseUrl, `/api/invoices/${overdueInv.data.id}/returns`, {
      method: 'POST',
      token,
      body: { item_id: itemId, return_qty: 3, reason: 'Melebihi sisa', account_key: accountKey },
    });
    assert.strictEqual(overRet.status, 400);
    console.log(`FITUR 99 PASSED: retur 1/3 balik Rp 500.000, retur melebihi sisa ditolak (${overRet.status}).`);

    // =========================================================================
    // FITUR 44: Penutupan periode + trigger tolak ubah langsung ke DB + sp_reopen_period
    // =========================================================================
    const closeP = await reqJson(baseUrl, '/api/invoices/periods/close', {
      method: 'POST',
      token,
      body: { period_ym: testPeriodYm, reason: 'Tutup buku uji periode 2024-02' },
    });
    assert.strictEqual(closeP.status, 200);

    // Coba ubah via API -> ditolak 423 (Locked)
    const apiBlocked = await reqJson(baseUrl, `/api/invoices/${overdueInv.data.id}/status`, {
      method: 'PUT',
      token,
      body: { status: 'submitted' },
    });
    assert.strictEqual(apiBlocked.status, 423);

    // Coba ubah LANGSUNG ke PostgreSQL -> ditolak trigger P0001!
    let directDbBlocked = false;
    try {
      await db.rawQuery("UPDATE rental_invoices SET note = 'hack' WHERE id = $1", [overdueInv.data.id]);
    } catch (e) {
      if (e.code === 'P0001') directDbBlocked = true;
    }
    assert.strictEqual(directDbBlocked, true, 'Trigger DB harus menolak UPDATE langsung pada periode tertutup');

    // Buka kembali lewat prosedur tersimpan dengan alasan tercatat
    const reopenP = await reqJson(baseUrl, '/api/invoices/periods/reopen', {
      method: 'POST',
      token,
      body: { period_ym: testPeriodYm, reason: 'Koreksi audit resmi' },
    });
    assert.strictEqual(reopenP.status, 200);
    const periodsInfo = await reqJson(baseUrl, '/api/invoices/periods', { token });
    assert.ok(periodsInfo.data.logs.some((l) => l.period_ym === testPeriodYm && l.action === 'reopen' && l.reason === 'Koreksi audit resmi'));
    console.log('FITUR 44 PASSED: periode terkunci tolak API (423) & SQL langsung (P0001); reopen via procedure tercatat.');

    // =========================================================================
    // FITUR 98: Webhook simulasi pembayaran (HMAC valid vs palsu, deduplikasi ganda)
    // =========================================================================
    const pi = await reqJson(baseUrl, `/api/invoices/${overdueInv.data.id}/payment-intent`, { method: 'POST', token });
    assert.strictEqual(pi.status, 201);
    const whBody = { event_id: `evt-${ts}`, intent_code: pi.data.intent_code, status: 'paid' };

    // Panggilan balik palsu tanpa tanda tangan valid -> ditolak 401
    const fakeWh = await reqJson(baseUrl, '/api/invoices/webhook/payment', {
      method: 'POST',
      headers: { 'x-webhook-signature': 'tanda-tangan-palsu' },
      body: whBody,
    });
    assert.strictEqual(fakeWh.status, 401);

    // Panggilan balik sah bertanda tangan HMAC -> 200 (duplicate: false)
    const validSig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(JSON.stringify(whBody)).digest('hex');
    const goodWh1 = await reqJson(baseUrl, '/api/invoices/webhook/payment', {
      method: 'POST',
      headers: { 'x-webhook-signature': validSig },
      body: whBody,
    });
    assert.strictEqual(goodWh1.status, 200);
    assert.strictEqual(goodWh1.data.duplicate, false);

    // Panggilan balik ganda (event_id sama) -> 200 (duplicate: true), tidak proses dua kali!
    const goodWh2 = await reqJson(baseUrl, '/api/invoices/webhook/payment', {
      method: 'POST',
      headers: { 'x-webhook-signature': validSig },
      body: whBody,
    });
    assert.strictEqual(goodWh2.status, 200);
    assert.strictEqual(goodWh2.data.duplicate, true);
    console.log(`FITUR 98 PASSED: webhook palsu=${fakeWh.status}, sah1.dup=${goodWh1.data.duplicate}, sah2.dup=${goodWh2.data.duplicate}.`);

    // =========================================================================
    // FITUR 100: Transaksi berulang terjadwal (jalan 2x tanpa ganda, gagal 1 tidak gagalkan lain)
    // =========================================================================
    const schOk = await reqJson(baseUrl, '/api/invoices/recurring', {
      method: 'POST',
      token,
      body: { title: `Rutin Normal ${ts}`, item_name: 'Sewa Rutin', unit_price: 750000 },
    });
    const schFail = await reqJson(baseUrl, '/api/invoices/recurring', {
      method: 'POST',
      token,
      body: { title: `Rutin Error [FORCE_FAIL] ${ts}`, item_name: 'Sewa Error', unit_price: 500000 },
    });
    cleanupScheduleIds.push(schOk.data.id, schFail.data.id);

    const runPeriod = '2026-11';
    const run1 = await reqJson(baseUrl, '/api/invoices/recurring/run', { method: 'POST', token, body: { period_ym: runPeriod } });
    assert.strictEqual(run1.status, 200);
    const okRec1 = run1.data.results.find((r) => r.schedule_id === schOk.data.id);
    const failRec1 = run1.data.results.find((r) => r.schedule_id === schFail.data.id);
    assert.strictEqual(okRec1.status, 'created');
    assert.strictEqual(failRec1.status, 'failed');
    cleanupInvoiceIds.push(okRec1.invoice_id);

    // Jalankan kedua kali pada periode sama -> schOk dilewati (skipped), tidak buat dokumen ganda!
    const run2 = await reqJson(baseUrl, '/api/invoices/recurring/run', { method: 'POST', token, body: { period_ym: runPeriod } });
    const okRec2 = run2.data.results.find((r) => r.schedule_id === schOk.data.id);
    assert.strictEqual(okRec2.status, 'skipped');
    console.log('FITUR 100 PASSED: gagal 1 jadwal tidak gagalkan jadwal lain; eksekusi ke-2 pada periode sama tidak menggandakan dokumen.');

    // =========================================================================
    // FITUR 101: Penahanan stok kamar sementara & pelepasan otomatis saat kedaluwarsa
    // =========================================================================
    const [insU2] = await db.query(
      "INSERT INTO users (org_id,name,email,password,role,status,two_factor_enabled) VALUES (1,'Penyewa Dua',?,?,'customer','active',0)",
      [`hold2.${ts}@example.com`, pwHash]
    );
    cleanupUserIds.push(insU2.insertId);
    await assignRoleByCode(insU2.insertId, 'customer');
    const u2Auth = await loginDirect(baseUrl, `hold2.${ts}@example.com`, pw);

    const [pHold] = await db.query(
      "INSERT INTO properties (tenant_id,name,type,address) VALUES (?,?,'kos','Jl. Hold 1')",
      [admin.user.id, `Kos Hold ${ts}`]
    );
    cleanupPropId = pHold.insertId;
    const [rHold] = await db.query("INSERT INTO rooms (property_id,name,price,status) VALUES (?,'Kamar Hold',900000,'available')", [cleanupPropId]);
    cleanupRoomId = rHold.insertId;

    const hold1 = await reqJson(baseUrl, '/api/invoices/room-holds', { method: 'POST', token, body: { room_id: cleanupRoomId, minutes: 10 } });
    assert.strictEqual(hold1.status, 201);

    // Pengguna lain mencoba menahan kamar yang sama -> ditolak 409!
    const holdConflict = await reqJson(baseUrl, '/api/invoices/room-holds', { method: 'POST', token: u2Auth.token, body: { room_id: cleanupRoomId, minutes: 10 } });
    assert.strictEqual(holdConflict.status, 409);

    // Simulasikan penahanan pertama kedaluwarsa -> pengguna lain langsung bisa menahan otomatis!
    await db.query("UPDATE room_holds SET expires_at = NOW() - INTERVAL '1 minute' WHERE id=?", [hold1.data.id]);
    const holdAfterExp = await reqJson(baseUrl, '/api/invoices/room-holds', { method: 'POST', token: u2Auth.token, body: { room_id: cleanupRoomId, minutes: 10 } });
    assert.strictEqual(holdAfterExp.status, 201);
    console.log(`FITUR 101 PASSED: tahan stok tolak pengguna lain (${holdConflict.status}), setelah kedaluwarsa dilepas otomatis (${holdAfterExp.status}).`);

    // =========================================================================
    // FITUR 102: Diskon & promosi (3 skenario hitung manual + tolak kedaluwarsa + tolak habis kuota)
    // =========================================================================
    const expCode = `EXP${String(ts).slice(-5)}`;
    const quotaCode = `Q1${String(ts).slice(-5)}`;
    cleanupPromoCodes.push(expCode, quotaCode);

    await reqJson(baseUrl, '/api/invoices/promotions', {
      method: 'POST',
      token,
      body: { code: expCode, name: 'Promo Kadaluarsa', discount_type: 'fixed', discount_value: 50000, valid_from: '2020-01-01', valid_to: '2020-12-31', max_uses: 10 },
    });
    await reqJson(baseUrl, '/api/invoices/promotions', {
      method: 'POST',
      token,
      body: { code: quotaCode, name: 'Promo Kuota 1', discount_type: 'fixed', discount_value: 200000, min_amount: 500000, valid_from: '2025-01-01', valid_to: '2027-12-31', max_uses: 1 },
    });

    // Skenario 1: Diskon persen HEMAT10 (10% dari 1.000.000 = 100.000 -> total 900.000)
    const sc1 = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token,
      body: { account_key: accountKey, promo_code: 'HEMAT10', items: [{ item_name: 'Skenario 1', qty: 1, unit_price: 1000000 }] },
    });
    assert.strictEqual(sc1.status, 201);
    assert.strictEqual(Number(sc1.data.discount_amount), 100000);
    assert.strictEqual(Number(sc1.data.total_amount), 900000);
    cleanupInvoiceIds.push(sc1.data.id);

    // Skenario 2: Diskon persen capped max_discount (10% dari 5.000.000 = 500.000, batas 300.000 -> total 4.700.000)
    const sc2 = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token,
      body: { account_key: accountKey, promo_code: 'HEMAT10', items: [{ item_name: 'Skenario 2', qty: 1, unit_price: 5000000 }] },
    });
    assert.strictEqual(sc2.status, 201);
    assert.strictEqual(Number(sc2.data.discount_amount), 300000);
    assert.strictEqual(Number(sc2.data.total_amount), 4700000);
    cleanupInvoiceIds.push(sc2.data.id);

    // Skenario 3: Diskon nominal tetap kuota 1 (1.000.000 - 200.000 = 800.000)
    const sc3 = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token,
      body: { account_key: accountKey, promo_code: quotaCode, items: [{ item_name: 'Skenario 3', qty: 1, unit_price: 1000000 }] },
    });
    assert.strictEqual(sc3.status, 201);
    assert.strictEqual(Number(sc3.data.total_amount), 800000);
    cleanupInvoiceIds.push(sc3.data.id);

    // Promo kedaluwarsa -> ditolak 400
    const badExp = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token,
      body: { account_key: accountKey, promo_code: expCode, items: [{ item_name: 'Exp', qty: 1, unit_price: 1000000 }] },
    });
    assert.strictEqual(badExp.status, 400);

    // Promo habis kuota -> ditolak 400
    const badQuota = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token,
      body: { account_key: accountKey, promo_code: quotaCode, items: [{ item_name: 'Habis', qty: 1, unit_price: 1000000 }] },
    });
    assert.strictEqual(badQuota.status, 400);
    console.log(`FITUR 102 PASSED: 3 skenario cocok manual (900rb, 4.7jt, 800rb), kedaluwarsa=${badExp.status}, habis kuota=${badQuota.status}.`);
  } finally {
    await db.rawQuery("UPDATE accounting_periods SET status='open' WHERE period_ym=$1", [testPeriodYm]).catch(() => {});
    if (cleanupInvoiceIds.length) {
      await db.rawQuery('DELETE FROM balance_mutations WHERE account_key = $1', [accountKey]).catch(() => {});
      await db.rawQuery('DELETE FROM balance_mutations WHERE invoice_id = ANY($1::int[])', [cleanupInvoiceIds]).catch(() => {});
      await db.rawQuery('DELETE FROM rental_invoices WHERE id = ANY($1::int[])', [cleanupInvoiceIds]).catch(() => {});
    }
    if (cleanupScheduleIds.length) {
      await db.rawQuery('DELETE FROM recurring_schedules WHERE id = ANY($1::int[])', [cleanupScheduleIds]).catch(() => {});
    }
    if (cleanupPromoCodes.length) {
      await db.rawQuery('DELETE FROM promotions WHERE code = ANY($1::text[])', [cleanupPromoCodes]).catch(() => {});
    }
    if (cleanupRoomId) await db.query('DELETE FROM rooms WHERE id=?', [cleanupRoomId]).catch(() => {});
    if (cleanupPropId) await db.query('DELETE FROM properties WHERE id=?', [cleanupPropId]).catch(() => {});
    if (cleanupUserIds.length) {
      await db.rawQuery('DELETE FROM users WHERE id = ANY($1::int[])', [cleanupUserIds]).catch(() => {});
    }
    await db.rawQuery('DELETE FROM webhook_events WHERE event_id = $1', [`evt-${ts}`]).catch(() => {});
    await db.rawQuery('DELETE FROM accounting_periods WHERE period_ym = $1', [testPeriodYm]).catch(() => {});
    server.close();
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
