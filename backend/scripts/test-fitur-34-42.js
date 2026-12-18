/**
 * Uji penerimaan Fitur 34-42 (Transaksi Kepala & Rincian, Penomoran Otomatis Paralel, Mutasi Saldo,
 * Alur Status, Persetujuan Bertingkat, Pembatalan Pembalik Saldo, Atomik Rollback, Idempotensi, Lampiran).
 */
const assert = require('assert');
const http = require('http');
const path = require('path');
const bcrypt = require('bcryptjs');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const app = require('../src/app');
const db = require('../src/config/db');
const { runMigrations } = require('./migrate');
const { assignRoleByCode } = require('../src/utils/rbac');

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
  const accountKey = `uji_acct_${ts}`;
  const pw = 'UjiTransaksi99';
  const pwHash = await bcrypt.hash(pw, 10);
  const createdInvoiceIds = [];
  const createdUserIds = [];

  try {
    const admin1 = await loginDirect(
      baseUrl,
      process.env.SUPERADMIN_EMAIL || 'admin@simkos.com',
      process.env.SUPERADMIN_PASSWORD || 'admin123'
    );
    const t1 = admin1.token;

    // Buat 2 pemeriksa berbeda untuk uji persetujuan bertingkat (Fitur 38)
    const mkApprover = async (idx) => {
      const em = `approver${idx}.${ts}@example.com`;
      const [ins] = await db.query(
        "INSERT INTO users (org_id,name,email,password,role,status,two_factor_enabled) VALUES (1,?,?,?,'super_admin','active',0)",
        [`Penyetuju ${idx}`, em, pwHash]
      );
      createdUserIds.push(ins.insertId);
      await assignRoleByCode(ins.insertId, 'super_admin');
      return loginDirect(baseUrl, em, pw);
    };
    const app1 = await mkApprover(1);
    const app2 = await mkApprover(2);

    // =========================================================================
    // FITUR 34: Kepala & rincian (total dihitung dari rincian, tanpa rincian ditolak)
    // =========================================================================
    const emptyItems = await reqJson(baseUrl, '/api/invoices', { method: 'POST', token: t1, body: { items: [], account_key: accountKey } });
    assert.strictEqual(emptyItems.status, 400);

    const invSmall = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token: t1,
      body: {
        account_key: accountKey,
        invoice_number: 'NOMOR-PALSU-USER', // harus diabaikan sistem
        items: [
          { item_name: 'Sewa Kamar A1', qty: 1, unit_price: 1500000 },
          { item_name: 'Biaya Listrik & Air', qty: 2, unit_price: 150000 },
        ],
      },
    });
    assert.strictEqual(invSmall.status, 201);
    assert.strictEqual(Number(invSmall.data.total_amount), 1800000);
    assert.strictEqual(invSmall.data.items.length, 2);
    assert.notStrictEqual(invSmall.data.invoice_number, 'NOMOR-PALSU-USER');
    createdInvoiceIds.push(invSmall.data.id);

    const reopened = await reqJson(baseUrl, `/api/invoices/${invSmall.data.id}`, { token: t1 });
    assert.strictEqual(reopened.status, 200);
    assert.strictEqual(reopened.data.items.length, 2);
    console.log(`FITUR 34 PASSED: dokumen ${invSmall.data.invoice_number} (2 rincian, total=1800000), tanpa rincian ditolak 400.`);

    // =========================================================================
    // FITUR 35: Nomor otomatis berurutan tanpa bentrok meski 2 permintaan paralel
    // =========================================================================
    const [pA, pB] = await Promise.all([
      reqJson(baseUrl, '/api/invoices', {
        method: 'POST',
        token: t1,
        body: { account_key: accountKey, items: [{ item_name: 'Paralel A', qty: 1, unit_price: 100000 }] },
      }),
      reqJson(baseUrl, '/api/invoices', {
        method: 'POST',
        token: t1,
        body: { account_key: accountKey, items: [{ item_name: 'Paralel B', qty: 1, unit_price: 100000 }] },
      }),
    ]);
    assert.strictEqual(pA.status, 201);
    assert.strictEqual(pB.status, 201);
    assert.notStrictEqual(pA.data.invoice_number, pB.data.invoice_number);
    createdInvoiceIds.push(pA.data.id, pB.data.id);
    console.log(`FITUR 35 PASSED: nomor paralel unik (${pA.data.invoice_number} vs ${pB.data.invoice_number}).`);

    // =========================================================================
    // FITUR 36: Saldo sama persis dengan penjumlahan mutasinya
    // =========================================================================
    const bal1 = await reqJson(baseUrl, `/api/invoices/balance?account_key=${accountKey}`, { token: t1 });
    assert.strictEqual(bal1.data.balance, 2000000); // 1.800.000 + 100.000 + 100.000
    assert.strictEqual(bal1.data.total_mutations, 3);
    console.log(`FITUR 36 PASSED: saldo=${bal1.data.balance} sama dengan jumlah ${bal1.data.total_mutations} mutasi.`);

    // =========================================================================
    // FITUR 37 & 38: Alur status + persetujuan bertingkat (kecil 1 tingkat, besar 2 tingkat, pembuat ditolak)
    // =========================================================================
    // Transisi tidak sah: draft langsung completed -> ditolak 400
    const badJump = await reqJson(baseUrl, `/api/invoices/${invSmall.data.id}/status`, {
      method: 'PUT',
      token: t1,
      body: { status: 'completed' },
    });
    assert.strictEqual(badJump.status, 400);

    // Ajukan invSmall (1.8jt -> 1 tingkat)
    const subSmall = await reqJson(baseUrl, `/api/invoices/${invSmall.data.id}/status`, {
      method: 'PUT',
      token: t1,
      body: { status: 'submitted' },
    });
    assert.strictEqual(subSmall.status, 200);

    // Pembuat tidak boleh menyetujui sendiri -> 403
    const selfApp = await reqJson(baseUrl, `/api/invoices/${invSmall.data.id}/approve`, {
      method: 'POST',
      token: t1,
      body: { decision: 'approved' },
    });
    assert.strictEqual(selfApp.status, 403);

    // Penyetuju 1 menyetujui dokumen kecil -> langsung 'approved' (1/1)
    const okSmallApp = await reqJson(baseUrl, `/api/invoices/${invSmall.data.id}/approve`, {
      method: 'POST',
      token: app1.token,
      body: { decision: 'approved' },
    });
    assert.strictEqual(okSmallApp.status, 200);
    assert.strictEqual(okSmallApp.data.status, 'approved');

    // Dokumen besar (>= 5jt -> butuh 2 tingkat persetujuan!)
    const invBig = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token: t1,
      body: { account_key: accountKey, items: [{ item_name: 'Sewa Kontrakan 1 Tahun', qty: 1, unit_price: 8000000 }] },
    });
    assert.strictEqual(invBig.status, 201);
    assert.strictEqual(invBig.data.required_approvals, 2);
    createdInvoiceIds.push(invBig.data.id);

    await reqJson(baseUrl, `/api/invoices/${invBig.data.id}/status`, { method: 'PUT', token: t1, body: { status: 'submitted' } });
    const bigL1 = await reqJson(baseUrl, `/api/invoices/${invBig.data.id}/approve`, { method: 'POST', token: app1.token, body: { decision: 'approved' } });
    assert.strictEqual(bigL1.status, 200);
    assert.strictEqual(bigL1.data.status, 'submitted', 'Setelah tingkat 1 dari 2, status masih submitted');
    const bigL2 = await reqJson(baseUrl, `/api/invoices/${invBig.data.id}/approve`, { method: 'POST', token: app2.token, body: { decision: 'approved' } });
    assert.strictEqual(bigL2.status, 200);
    assert.strictEqual(bigL2.data.status, 'approved', 'Setelah tingkat 2 dari 2, status menjadi approved');
    console.log('FITUR 37 & 38 PASSED: lompat status ditolak 400, kecil=1 tingkat, besar=2 tingkat, self-approve ditolak 403.');

    // =========================================================================
    // FITUR 39: Pembatalan membalik saldo & pembatalan kedua ditolak
    // =========================================================================
    const balBeforeCancel = (await reqJson(baseUrl, `/api/invoices/balance?account_key=${accountKey}`, { token: t1 })).data.balance;
    const cancel1 = await reqJson(baseUrl, `/api/invoices/${invBig.data.id}/cancel`, { method: 'POST', token: t1, body: { note: 'Uji batal' } });
    assert.strictEqual(cancel1.status, 200);
    const balAfterCancel = (await reqJson(baseUrl, `/api/invoices/balance?account_key=${accountKey}`, { token: t1 })).data.balance;
    assert.strictEqual(balAfterCancel, balBeforeCancel - 8000000, 'Saldo setelah pembatalan harus kembali seperti semula');
    const cancel2 = await reqJson(baseUrl, `/api/invoices/${invBig.data.id}/cancel`, { method: 'POST', token: t1, body: { note: 'Uji batal kedua' } });
    assert.strictEqual(cancel2.status, 409, 'Pembatalan kedua harus ditolak 409');
    console.log(`FITUR 39 PASSED: saldo balik (${balBeforeCancel} -> ${balAfterCancel}), pembatalan kedua ditolak (${cancel2.status}).`);

    // =========================================================================
    // FITUR 40: Proses atomik — kegagalan sengaja pada langkah akhir membatalkan seluruh perubahan (ROLLBACK)
    // =========================================================================
    const [cntInvBefore] = await db.query('SELECT COUNT(*)::int AS c FROM rental_invoices');
    const [cntItemBefore] = await db.query('SELECT COUNT(*)::int AS c FROM rental_invoice_items');
    const balBeforeFail = (await reqJson(baseUrl, `/api/invoices/balance?account_key=${accountKey}`, { token: t1 })).data.balance;

    const failTx = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token: t1,
      body: {
        account_key: accountKey,
        simulate_final_step_error: true,
        items: [{ item_name: 'Harus Rollback', qty: 1, unit_price: 999000 }],
      },
    });
    assert.strictEqual(failTx.status, 500);

    const [cntInvAfter] = await db.query('SELECT COUNT(*)::int AS c FROM rental_invoices');
    const [cntItemAfter] = await db.query('SELECT COUNT(*)::int AS c FROM rental_invoice_items');
    const balAfterFail = (await reqJson(baseUrl, `/api/invoices/balance?account_key=${accountKey}`, { token: t1 })).data.balance;
    assert.strictEqual(cntInvAfter[0].c, cntInvBefore[0].c, 'ROLLBACK harus membatalkan insert header');
    assert.strictEqual(cntItemAfter[0].c, cntItemBefore[0].c, 'ROLLBACK harus membatalkan insert items');
    assert.strictEqual(balAfterFail, balBeforeFail, 'ROLLBACK harus membatalkan mutasi saldo');
    console.log('FITUR 40 PASSED: kegagalan di langkah akhir membatalkan 100% perubahan (header, item, mutasi = 0 perubahan).');

    // =========================================================================
    // FITUR 41: Idempotensi permintaan (kunci sama -> 1 dokumen, kunci beda -> dokumen berbeda)
    // =========================================================================
    const key1 = `idem-key-A-${ts}`;
    const key2 = `idem-key-B-${ts}`;
    const id1 = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token: t1,
      headers: { 'Idempotency-Key': key1 },
      body: { account_key: accountKey, items: [{ item_name: 'Uji Idempoten', qty: 1, unit_price: 250000 }] },
    });
    const id1Replay = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token: t1,
      headers: { 'Idempotency-Key': key1 },
      body: { account_key: accountKey, items: [{ item_name: 'Uji Idempoten', qty: 1, unit_price: 250000 }] },
    });
    const id2 = await reqJson(baseUrl, '/api/invoices', {
      method: 'POST',
      token: t1,
      headers: { 'Idempotency-Key': key2 },
      body: { account_key: accountKey, items: [{ item_name: 'Uji Idempoten 2', qty: 1, unit_price: 250000 }] },
    });
    assert.strictEqual(id1.status, 201);
    assert.strictEqual(id1Replay.status, 201);
    assert.strictEqual(id1Replay.data.id, id1.data.id, 'Kunci sama harus mengembalikan dokumen yang sama');
    assert.strictEqual(id1Replay.data.idempotent_replay, true);
    assert.notStrictEqual(id2.data.id, id1.data.id, 'Kunci berbeda harus membuat dokumen berbeda');
    createdInvoiceIds.push(id1.data.id, id2.data.id);
    console.log(`FITUR 41 PASSED: kunci sama -> 1 dokumen (#${id1.data.id}), kunci berbeda -> dokumen baru (#${id2.data.id}).`);

    // =========================================================================
    // FITUR 42: Lampiran dokumen (tolak jenis/ukuran terlarang, valid diterima & ikut terhapus bersama dokumen)
    // =========================================================================
    const uploadAttach = async (invId, filename, mime, buf) => {
      const fd = new FormData();
      fd.append('file', new Blob([buf], { type: mime }), filename);
      const r = await fetch(`${baseUrl}/api/invoices/${invId}/attachments`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${t1}` },
        body: fd,
      });
      return { status: r.status, data: await r.json().catch(() => ({})) };
    };

    const badMime = await uploadAttach(id2.data.id, 'malware.exe', 'application/x-msdownload', Buffer.from('MZ'));
    assert.strictEqual(badMime.status, 400, 'File .exe harus ditolak 400');

    const tooBig = await uploadAttach(id2.data.id, 'besar.pdf', 'application/pdf', Buffer.alloc(2 * 1024 * 1024 + 100, 65));
    assert.strictEqual(tooBig.status, 400, 'File > 2 MB harus ditolak 400');

    const goodPdf = await uploadAttach(id2.data.id, 'kontrak.pdf', 'application/pdf', Buffer.from('%PDF-1.4\n%test'));
    assert.strictEqual(goodPdf.status, 201);

    // Hapus dokumen -> lampiran ikut terhapus bersama dokumen!
    const delDoc = await reqJson(baseUrl, `/api/invoices/${id2.data.id}`, { method: 'DELETE', token: t1 });
    assert.strictEqual(delDoc.status, 200);
    const [attAfterDel] = await db.query('SELECT COUNT(*)::int AS c FROM invoice_attachments WHERE invoice_id=?', [id2.data.id]);
    assert.strictEqual(attAfterDel[0].c, 0, 'Lampiran harus ikut terhapus bersama dokumennya');
    console.log(`FITUR 42 PASSED: exe=${badMime.status}, >2MB=${tooBig.status}, pdf=${goodPdf.status}, cascade delete lampiran=0.`);
  } finally {
    if (createdInvoiceIds.length) {
      await db.rawQuery('DELETE FROM balance_mutations WHERE account_key = $1', [accountKey]).catch(() => {});
      await db.rawQuery('DELETE FROM rental_invoices WHERE id = ANY($1::int[])', [createdInvoiceIds]).catch(() => {});
    }
    await db.rawQuery('DELETE FROM idempotency_keys WHERE key_value LIKE $1', [`%-${ts}`]).catch(() => {});
    if (createdUserIds.length) {
      await db.rawQuery('DELETE FROM users WHERE id = ANY($1::int[])', [createdUserIds]).catch(() => {});
    }
    server.close();
    await db.pool.end();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
