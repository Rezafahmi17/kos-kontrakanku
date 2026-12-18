require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const app = require('../src/app');
const db = require('../src/config/db');
const { sign } = require('../src/middleware/auth');

function reqJson(port, method, path, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          let parsed = data;
          try { parsed = JSON.parse(data); } catch {}
          resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw: data });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

(async () => {
  const server = app.listen(0);
  const port = server.address().port;
  const tag = Date.now();
  const created = { users: [], props: [], invoices: [], jtis: [] };

  try {
    const [[adminUser]] = await db.query("SELECT id, org_id, name, email, role FROM users WHERE role='super_admin' LIMIT 1");
    assert(adminUser, 'super_admin harus ada di database');
    const orgId = Number(adminUser.org_id || 1);

    // Buat 2 user sementara (tenant & customer) + 2 properti (kos & kontrakan) untuk uji terisolasi
    const [tRes] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'tenant', 'active')",
      [orgId, `Tenant Report ${tag}`, `tenant.rep.${tag}@simkos.test`]
    );
    const tenantId = tRes.insertId;
    created.users.push(tenantId);

    const [cRes] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'customer', 'active')",
      [orgId, `Customer Report ${tag}`, `cust.rep.${tag}@simkos.test`]
    );
    const customerId = cRes.insertId;
    created.users.push(customerId);

    const [pKosRes] = await db.query(
      "INSERT INTO properties (org_id, tenant_id, name, type, address, city) VALUES (?, ?, ?, 'kos', 'Jl Uji 1', 'Bandar Lampung')",
      [orgId, tenantId, `Kos Analitik ${tag}`]
    );
    const propKosId = pKosRes.insertId;
    created.props.push(propKosId);

    const [pKonRes] = await db.query(
      "INSERT INTO properties (org_id, tenant_id, name, type, address, city) VALUES (?, ?, ?, 'kontrakan', 'Jl Uji 2', 'Bandar Lampung')",
      [orgId, adminUser.id, `Kontrakan Analitik ${tag}`]
    );
    const propKonId = pKonRes.insertId;
    created.props.push(propKonId);

    // Masukkan 3 tagihan uji di tahun 2098 (agar tidak tercampur data asli)
    const insertInv = async ({ num, propId, custId, createdBy, docDate, amount, status = 'completed' }) => {
      const [r] = await db.query(
        `INSERT INTO rental_invoices
          (org_id, invoice_number, property_id, customer_id, created_by, status, doc_date, due_date, subtotal_amount, discount_amount, total_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?::date, (?::date + INTERVAL '7 day')::date, ?, 0, ?)`,
        [orgId, num, propId, custId, createdBy, status, docDate, docDate, amount, amount]
      );
      const id = r.insertId;
      created.invoices.push(id);
      await db.query(
        'INSERT INTO rental_invoice_items (invoice_id, item_name, qty, unit_price, subtotal) VALUES (?, ?, 1, ?, ?)',
        [id, `Item ${num}`, amount, amount]
      );
      return id;
    };

    // Inv 1: Jan 2098, kos (milik tenantId, customerId), Rp 1.000.000
    await insertInv({
      num: `INV-REP-${tag}-1`,
      propId: propKosId,
      custId: customerId,
      createdBy: tenantId,
      docDate: '2098-01-15',
      amount: 1000000,
    });
    // Inv 2: Feb 2098, kontrakan (milik adminUser, customer null), Rp 3.000.000
    await insertInv({
      num: `INV-REP-${tag}-2`,
      propId: propKonId,
      custId: null,
      createdBy: adminUser.id,
      docDate: '2098-02-10',
      amount: 3000000,
    });
    // Inv 3: Feb 2098, kos (milik tenantId, customerId), Rp 1.500.000
    await insertInv({
      num: `INV-REP-${tag}-3`,
      propId: propKosId,
      custId: customerId,
      createdBy: tenantId,
      docDate: '2098-02-20',
      amount: 1500000,
    });

    const createSessionToken = async (u) => {
      const jti = `rep-test-${tag}-${crypto.randomBytes(6).toString('hex')}`;
      await db.query(
        "INSERT INTO user_sessions (user_id, jti, expires_at, revoked) VALUES (?, ?, NOW() + INTERVAL '1 hour', 0)",
        [u.id, jti]
      );
      created.jtis.push(jti);
      return sign({ id: u.id, role: u.role }, jti);
    };
    const adminToken = await createSessionToken({ id: adminUser.id, role: 'super_admin' });
    const tenantToken = await createSessionToken({ id: tenantId, role: 'tenant' });
    const custToken = await createSessionToken({ id: customerId, role: 'customer' });

    // --- FITUR 45: Laporan gabungan >=3 tabel + filter tanggal ---
    const r45All = await reqJson(port, 'GET', '/api/reports/transactions?from=2098-01-01&to=2098-02-28', adminToken);
    assert.strictEqual(r45All.status, 200);
    assert.strictEqual(r45All.body.summary.count, 3, 'Total 3 transaksi pada Jan-Feb 2098');
    assert.strictEqual(r45All.body.summary.total_amount, 5500000, 'Total gabungan harus 5.500.000');
    assert(r45All.body.rows[0].property_name && r45All.body.rows[0].creator_name && r45All.body.rows[0].item_count >= 1);

    const r45Jan = await reqJson(port, 'GET', '/api/reports/transactions?from=2098-01-01&to=2098-01-31', adminToken);
    assert.strictEqual(r45Jan.status, 200);
    assert.strictEqual(r45Jan.body.summary.count, 1, 'Filter Jan 2098 harus 1 transaksi');
    assert.strictEqual(r45Jan.body.summary.total_amount, 1000000, 'Filter Jan 2098 harus 1.000.000');
    console.log('OK Fitur 45: Laporan gabungan multi-tabel & penyaring tanggal cocok dengan hitungan manual');

    // --- FITUR 46: Rekap dan peringkat dengan GROUP BY & agregat ---
    const r46 = await reqJson(port, 'GET', '/api/reports/ranking?from=2098-01-01&to=2098-02-28', adminToken);
    assert.strictEqual(r46.status, 200);
    assert.strictEqual(r46.body.length, 2);
    assert.strictEqual(r46.body[0].category, 'kontrakan');
    assert.strictEqual(Number(r46.body[0].rank_no), 1);
    assert.strictEqual(Number(r46.body[0].total_amount), 3000000);
    assert.strictEqual(r46.body[1].category, 'kos');
    assert.strictEqual(Number(r46.body[1].rank_no), 2);
    assert.strictEqual(Number(r46.body[1].tx_count), 2);
    assert.strictEqual(Number(r46.body[1].total_amount), 2500000);
    assert.strictEqual(Number(r46.body[1].avg_amount), 1250000);
    console.log('OK Fitur 46: Rekap GROUP BY (COUNT, SUM, AVG, RANK) urut benar & cocok manual');

    // --- FITUR 47 & 103: Dashboard dari >=2 PostgreSQL VIEW + grafik interaktif berubah saat data berubah ---
    const dvBefore = await reqJson(port, 'GET', '/api/reports/dashboard-views?from_ym=2098-01&to_ym=2098-02', adminToken);
    assert.strictEqual(dvBefore.status, 200);
    const activeBefore = Number(dvBefore.body.kpi.active_invoices);
    const revBefore = Number(dvBefore.body.kpi.total_invoice_revenue);
    assert.strictEqual(dvBefore.body.monthly_chart.length, 2);
    assert(dvBefore.body.property_ranking.length >= 2, 'View property ranking harus terbaca');

    // Filter kategori grafik (Fitur 103)
    const dvKos = await reqJson(port, 'GET', '/api/reports/dashboard-views?from_ym=2098-01&to_ym=2098-02&category=kos', adminToken);
    assert.strictEqual(dvKos.status, 200);
    const kosChartSum = dvKos.body.monthly_chart.reduce((s, m) => s + Number(m.total_amount), 0);
    assert.strictEqual(kosChartSum, 2500000, 'Grafik terfilter kategori kos harus cocok 2.500.000');

    // Tambah 1 transaksi baru -> verifikasi angka view dashboard berubah real-time
    await insertInv({
      num: `INV-REP-${tag}-4`,
      propId: propKosId,
      custId: customerId,
      createdBy: tenantId,
      docDate: '2098-02-25',
      amount: 500000,
    });
    const dvAfter = await reqJson(port, 'GET', '/api/reports/dashboard-views?from_ym=2098-01&to_ym=2098-02', adminToken);
    assert.strictEqual(Number(dvAfter.body.kpi.active_invoices), activeBefore + 1);
    assert.strictEqual(Number(dvAfter.body.kpi.total_invoice_revenue), Number((revBefore + 500000).toFixed(2)));
    const febBar = dvAfter.body.monthly_chart.find((m) => m.period_ym === '2098-02');
    assert.strictEqual(Number(febBar.total_amount), 5000000, 'Grafik Feb 2098 otomatis naik ke 5.000.000');
    console.log('OK Fitur 47 & 103: 3 PostgreSQL VIEW aktif, angka dashboard & grafik berubah real-time sesuai filter');

    // --- FITUR 48: Perbandingan antarperiode (normal & basis nol tanpa pembagian nol) ---
    const cmpNormal = await reqJson(
      port,
      'GET',
      '/api/reports/compare?p1_from=2098-01-01&p1_to=2098-01-31&p2_from=2098-02-01&p2_to=2098-02-28',
      adminToken
    );
    assert.strictEqual(cmpNormal.status, 200);
    assert.strictEqual(cmpNormal.body.period_1.total, 1000000);
    assert.strictEqual(cmpNormal.body.period_2.total, 5000000);
    assert.strictEqual(cmpNormal.body.diff, 4000000);
    assert.strictEqual(cmpNormal.body.pct_change, 400);

    const cmpZero = await reqJson(
      port,
      'GET',
      '/api/reports/compare?p1_from=2097-01-01&p1_to=2097-01-31&p2_from=2098-02-01&p2_to=2098-02-28',
      adminToken
    );
    assert.strictEqual(cmpZero.status, 200);
    assert.strictEqual(cmpZero.body.period_1.total, 0);
    assert.strictEqual(cmpZero.body.pct_change, null, 'Basis nol tidak boleh menghasilkan Infinity/NaN');
    assert(cmpZero.body.zero_base_note, 'Catatan basis nol harus muncul');
    console.log('OK Fitur 48: Perbandingan antarperiode & penanganan basis nol aman tanpa error');

    // --- FITUR 49: Tabel silang dinamis kategori x periode ---
    const r49 = await reqJson(port, 'GET', '/api/reports/crosstab', adminToken);
    assert.strictEqual(r49.status, 200);
    assert(r49.body.periods.includes('2098-01') && r49.body.periods.includes('2098-02'));
    const kosRow = r49.body.rows.find((r) => r.category === 'kos');
    const konRow = r49.body.rows.find((r) => r.category === 'kontrakan');
    assert.strictEqual(Number(kosRow.cells['2098-01']), 1000000);
    assert.strictEqual(Number(kosRow.cells['2098-02']), 2000000);
    assert.strictEqual(Number(konRow.cells['2098-02']), 3000000);
    console.log('OK Fitur 49: Tabel silang dinamis kategori x periode cocok dengan rekap');

    // --- FITUR 50: Tabel ringkasan terjadwal (report_monthly_summaries) cocok dengan view asli ---
    const refRes = await reqJson(port, 'POST', '/api/reports/summaries/refresh', adminToken);
    assert.strictEqual(refRes.status, 200);
    assert.strictEqual(refRes.body.refreshed, true);
    const sumRes = await reqJson(port, 'GET', '/api/reports/summaries', adminToken);
    assert.strictEqual(sumRes.status, 200);
    const sumKosFeb = sumRes.body.rows.find((r) => r.period_ym === '2098-02' && r.category === 'kos');
    assert(sumKosFeb, 'Ringkasan 2098-02 kos harus ada di report_monthly_summaries');
    assert.strictEqual(Number(sumKosFeb.total_amount), 2000000);
    assert.strictEqual(Number(sumKosFeb.tx_count), 2);
    console.log('OK Fitur 50: Tabel ringkasan terjadwal (sp_refresh_monthly_summaries) identik dengan query asli');

    // --- FITUR 51: Penyaring dinamis aman dari SQL injection (daftar putih) ---
    const sqli1 = await reqJson(port, 'GET', '/api/reports/transactions?sort_by=total_amount;DROP%20TABLE%20users--', adminToken);
    assert.strictEqual(sqli1.status, 400, 'SQLi di sort_by wajib ditolak 400');
    const sqli2 = await reqJson(port, 'GET', '/api/reports/transactions?sort_dir=desc;SELECT%201', adminToken);
    assert.strictEqual(sqli2.status, 400, 'SQLi di sort_dir wajib ditolak 400');
    const sqli3 = await reqJson(port, 'GET', '/api/reports/transactions?from=2098-01-01%27%20OR%201=1--', adminToken);
    assert.strictEqual(sqli3.status, 400, 'SQLi di tanggal wajib ditolak 400');
    const sqli4 = await reqJson(port, 'GET', '/api/reports/transactions?status=completed%27%20OR%201=1--', adminToken);
    assert.strictEqual(sqli4.status, 400, 'SQLi di status wajib ditolak 400');
    const validCombo = await reqJson(
      port,
      'GET',
      '/api/reports/transactions?from=2098-01-01&to=2098-02-28&category=kos&status=completed&sort_by=total_amount&sort_dir=asc',
      adminToken
    );
    assert.strictEqual(validCombo.status, 200);
    assert.strictEqual(validCombo.body.rows.length, 3);
    assert(Number(validCombo.body.rows[0].total_amount) <= Number(validCombo.body.rows[2].total_amount));
    console.log('OK Fitur 51: Daftar putih urutan & filter menolak seluruh percobaan SQL injection');

    // --- FITUR 52: Ekspor CSV lembar kerja UTF-8 BOM ---
    const csvRes = await reqJson(port, 'GET', '/api/reports/transactions/export?from=2098-01-01&to=2098-02-28', adminToken);
    assert.strictEqual(csvRes.status, 200);
    assert((csvRes.headers['content-type'] || '').includes('text/csv'));
    assert(csvRes.raw.startsWith('\uFEFFNomor Dokumen,Tanggal,Status,Properti,Kategori,Pembuat,Jumlah Rincian,Total (Rp)'));
    const csvLines = csvRes.raw.trim().split(/\r?\n/);
    assert.strictEqual(csvLines.length, 5, '1 header + 4 baris transaksi');
    console.log('OK Fitur 52: Ekspor CSV UTF-8 BOM valid dengan kolom & jumlah baris tepat');

    // --- FITUR 53: Laporan menyesuaikan hak akses peran ---
    const adminScope = await reqJson(port, 'GET', '/api/reports/transactions?from=2098-01-01&to=2098-02-28', adminToken);
    const tenantScope = await reqJson(port, 'GET', '/api/reports/transactions?from=2098-01-01&to=2098-02-28', tenantToken);
    const custScope = await reqJson(port, 'GET', '/api/reports/transactions?from=2098-01-01&to=2098-02-28', custToken);
    assert.strictEqual(adminScope.body.summary.count, 4, 'super_admin melihat semua (4 tagihan)');
    assert.strictEqual(adminScope.body.summary.total_amount, 6000000);
    assert.strictEqual(tenantScope.body.summary.count, 3, 'tenant hanya melihat unit miliknya (3 tagihan kos)');
    assert.strictEqual(tenantScope.body.summary.total_amount, 3000000);
    assert.strictEqual(custScope.body.summary.count, 3, 'customer hanya melihat tagihan miliknya (3 tagihan)');
    assert.strictEqual(custScope.body.summary.total_amount, 3000000);
    console.log('OK Fitur 53: Isi dan total laporan otomatis berbeda sesuai peran (super_admin vs tenant vs customer)');

    console.log('\nSEMUA UJI FITUR 45, 46, 47, 48, 49, 50, 51, 52, 53, & 103 LULUS 100%!');
  } finally {
    for (const jti of created.jtis) {
      await db.query('DELETE FROM user_sessions WHERE jti=?', [jti]).catch(() => {});
    }
    for (const id of created.invoices) {
      await db.query('DELETE FROM rental_invoice_items WHERE invoice_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM rental_invoices WHERE id=?', [id]).catch(() => {});
    }
    for (const id of created.props) {
      await db.query('DELETE FROM properties WHERE id=?', [id]).catch(() => {});
    }
    for (const id of created.users) {
      await db.query('DELETE FROM users WHERE id=?', [id]).catch(() => {});
    }
    await db.query("DELETE FROM users WHERE email LIKE '%.rep.%@simkos.test'").catch(() => {});
    await db.rawQuery('CALL sp_refresh_monthly_summaries()').catch(() => {});
    server.close();
    await db.pool.end();
  }
})().catch((e) => {
  console.error('GAGAL UJI FITUR 45-53 & 103:', e);
  process.exit(1);
});
