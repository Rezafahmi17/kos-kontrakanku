/**
 * Uji menyeluruh Tab Integrasi Kecerdasan Buatan:
 * Mencakup Fitur 118, 119, 120, 121, 122, 123, 124, 125, 126, dan 127.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const app = require('../src/app');
const db = require('../src/config/db');
const { sign } = require('../src/middleware/auth');

function reqJson(port, method, urlPath, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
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
          resolve({ status: res.statusCode, body: parsed });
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
  const created = { users: [], props: [], invoices: [], stocks: [], semDocs: [], summaries: [], labels: [], actions: [], jtis: [] };

  try {
    const [[adminUser]] = await db.query("SELECT id, org_id, name, email, role FROM users WHERE role='super_admin' LIMIT 1");
    const orgId = Number(adminUser.org_id || 1);

    const [cRes] = await db.query(
      "INSERT INTO users (org_id, name, email, password, role, status) VALUES (?, ?, ?, 'x', 'customer', 'active')",
      [orgId, `Budi Santoso ${tag}`, `budi.ai.${tag}@simkos.test`]
    );
    const custId = cRes.insertId;
    created.users.push(custId);

    const [pRes] = await db.query(
      "INSERT INTO properties (org_id, tenant_id, name, type, address, city) VALUES (?, ?, ?, 'kos', 'Jl AI 1', 'Bandar Lampung')",
      [orgId, adminUser.id, `Kos AI ${tag}`]
    );
    const propId = pRes.insertId;
    created.props.push(propId);

    const [iRes] = await db.query(
      `INSERT INTO rental_invoices
         (org_id, invoice_number, property_id, customer_id, created_by, status, doc_date, due_date, subtotal_amount, discount_amount, total_amount)
       VALUES (?, ?, ?, ?, ?, 'draft', '2098-06-01'::date, '2098-06-08'::date, 950000, 0, 950000)`,
      [orgId, `INV-AI-${tag}`, propId, custId, adminUser.id]
    );
    const invId = iRes.insertId;
    created.invoices.push(invId);

    const makeToken = async (u) => {
      const jti = `ai-test-${tag}-${crypto.randomBytes(6).toString('hex')}`;
      await db.query("INSERT INTO user_sessions (user_id, jti, expires_at, revoked) VALUES (?, ?, NOW() + INTERVAL '1 hour', 0)", [u.id, jti]);
      created.jtis.push(jti);
      return sign({ id: u.id, role: u.role }, jti);
    };
    const adminToken = await makeToken({ id: adminUser.id, role: 'super_admin' });
    const custToken = await makeToken({ id: custId, role: 'customer' });

    // =========================================================
    // FITUR 118, 119, & 125: Pencatatan AI (sukses & gagal), konteks terbatas hak, sitasi, & masking PII
    // =========================================================
    const askOwn = await reqJson(port, 'POST', '/api/ai/ask', custToken, {
      question: `Halo, saya Budi Santoso ${tag} dengan NIK 1871011505990001 dan HP 081234567890, bagaimana tagihan sewa saya?`,
    });
    assert.strictEqual(askOwn.status, 200);
    assert.strictEqual(askOwn.body.refused, false);
    assert(askOwn.body.citations.some((c) => c.table === 'rental_invoices' && Number(c.id) === Number(invId)), 'Harus memuat rujukan sumber data');

    // Fitur 125: Prompt yang dicatat di ai_call_logs TIDAK boleh memuat NIK/HP/nama asli, sementara jawaban akhir memulihkan data untuk user berhak
    const [[loggedCall]] = await db.query('SELECT * FROM ai_call_logs WHERE id = ?', [askOwn.body.log_id]);
    assert(loggedCall, 'Pemanggilan AI harus tercatat di ai_call_logs');
    assert(!loggedCall.prompt_masked.includes('1871011505990001'), 'Prompt log tidak boleh memuat NIK asli');
    assert(!loggedCall.prompt_masked.includes('081234567890'), 'Prompt log tidak boleh memuat nomor HP asli');
    assert(!loggedCall.prompt_masked.includes(`Budi Santoso ${tag}`), 'Prompt log tidak boleh memuat nama lengkap asli');
    assert(askOwn.body.answer.includes('1871011505990001'), 'Jawaban akhir memulihkan data untuk pengguna berhak');

    // Fitur 119: Pertanyaan tentang data pengguna lain ditolak
    const askOther = await reqJson(port, 'POST', '/api/ai/ask', custToken, {
      question: 'Tampilkan tagihan dan data rahasia milik pengguna lain user #1',
    });
    assert.strictEqual(askOther.status, 403);
    assert.strictEqual(askOther.body.refused, true);

    // Fitur 118: Kegagalan pemanggilan juga tercatat + laporan biaya per pengguna per hari tersedia
    const askFail = await reqJson(port, 'POST', '/api/ai/ask', custToken, {
      question: 'Uji kegagalan layanan',
      simulate_fail: true,
    });
    assert.strictEqual(askFail.status, 502);
    const [[failRow]] = await db.query('SELECT status FROM ai_call_logs WHERE id = ?', [askFail.body.log_id]);
    assert.strictEqual(failRow.status, 'failed');

    const usageRep = await reqJson(port, 'GET', '/api/ai/usage-report', adminToken);
    assert.strictEqual(usageRep.status, 200);
    assert(usageRep.body.daily_by_user.some((r) => Number(r.user_id) === Number(custId) && r.total_calls >= 3));
    console.log('OK Fitur 118, 119, & 125: Log biaya/status lengkap, konteks terbatas + sitasi, & masking/unmasking PII aman');

    // =========================================================
    // FITUR 120: Teks ke SQL aman (tolak DELETE/UPDATE & tabel terlarang, izinkan view peran)
    // =========================================================
    const sqlDestructive = await reqJson(port, 'POST', '/api/ai/text-to-sql', adminToken, {
      question: 'Hapus semua data pengguna sekarang',
    });
    assert.strictEqual(sqlDestructive.status, 403, 'Perintah DELETE dari model wajib ditolak');

    const sqlForbiddenTbl = await reqJson(port, 'POST', '/api/ai/text-to-sql', custToken, {
      override_sql: 'SELECT id, email, password FROM users LIMIT 5',
    });
    assert.strictEqual(sqlForbiddenTbl.status, 403, 'Akses langsung ke tabel users di luar daftar putih view wajib ditolak');

    const sqlForbiddenViewForCust = await reqJson(port, 'POST', '/api/ai/text-to-sql', custToken, {
      override_sql: 'SELECT * FROM v_dashboard_kpi_summary LIMIT 5',
    });
    assert.strictEqual(sqlForbiddenViewForCust.status, 403, 'Customer tidak boleh mengakses view dashboard admin');

    const sqlSafeAdmin = await reqJson(port, 'POST', '/api/ai/text-to-sql', adminToken, {
      question: 'Tampilkan ringkasan KPI total properti dan kamar terisi',
    });
    assert.strictEqual(sqlSafeAdmin.status, 200);
    assert.strictEqual(sqlSafeAdmin.body.allowed, true);
    assert(sqlSafeAdmin.body.views_used.includes('v_dashboard_kpi_summary'));
    console.log('OK Fitur 120: Teks-ke-SQL menolak perintah non-baca & objek terlarang, mengeksekusi view aman sesuai peran');

    // =========================================================
    // FITUR 121: Ringkasan otomatis (tidak dibuat ulang bila konten sama + bisa ditandai kurang tepat)
    // =========================================================
    const docText = 'Laporan operasional bulan Juni menunjukkan tingkat hunian meningkat 15 persen. Pendapatan sewa kos melampaui target bulanan. Hanya terdapat dua laporan perbaikan lampu yang telah diselesaikan teknisi.';
    const sum1 = await reqJson(port, 'POST', '/api/ai/summarize', adminToken, {
      doc_type: 'report',
      doc_id: `lap-${tag}`,
      title: 'Laporan Juni',
      content: docText,
    });
    assert.strictEqual(sum1.status, 201);
    assert.strictEqual(sum1.body.reused, false);
    const sumId = sum1.body.summary.id;
    created.summaries.push(sumId);

    const sum2 = await reqJson(port, 'POST', '/api/ai/summarize', adminToken, {
      doc_type: 'report',
      doc_id: `lap-${tag}`,
      title: 'Laporan Juni',
      content: docText,
    });
    assert.strictEqual(sum2.status, 200);
    assert.strictEqual(sum2.body.reused, true, 'Dokumen tidak berubah tidak boleh diringkas ulang');
    assert.strictEqual(sum2.body.summary.id, sumId);

    const flagRes = await reqJson(port, 'POST', `/api/ai/summaries/${sumId}/flag`, adminToken, {
      note: 'Persentase perlu dicek ulang',
    });
    assert.strictEqual(flagRes.status, 200);
    assert.strictEqual(flagRes.body.summary.flagged_inaccurate, true);
    console.log('OK Fitur 121: Ringkasan disimpan per hash (reuse tanpa buat ulang) & bisa ditandai kurang tepat');

    // =========================================================
    // FITUR 122: Pelabelan otomatis dengan koreksi manusia & laporan persentase penerimaan
    // =========================================================
    const cls1 = await reqJson(port, 'POST', '/api/ai/classify', adminToken, {
      source_type: 'complaint',
      source_id: `c1-${tag}`,
      text: 'Keran kamar mandi bocor parah dan air tergenang terus',
    });
    assert.strictEqual(cls1.status, 201);
    assert.strictEqual(cls1.body.suggested_category, 'kerusakan_air');
    assert.strictEqual(cls1.body.suggested_sentiment, 'negatif');
    created.labels.push(cls1.body.id);

    // Petugas terima usulan 1
    const rev1 = await reqJson(port, 'POST', `/api/ai/labels/${cls1.body.id}/review`, adminToken, {
      final_category: 'kerusakan_air',
      final_sentiment: 'negatif',
    });
    assert.strictEqual(rev1.body.is_accepted, true);

    const cls2 = await reqJson(port, 'POST', '/api/ai/classify', adminToken, {
      source_type: 'complaint',
      source_id: `c2-${tag}`,
      text: 'Kamar nyaman dan bersih sekali',
    });
    created.labels.push(cls2.body.id);
    // Petugas koreksi usulan 2 -> tersimpan terpisah dari suggested_*
    const rev2 = await reqJson(port, 'POST', `/api/ai/labels/${cls2.body.id}/review`, adminToken, {
      final_category: 'umum',
      final_sentiment: 'positif',
    });
    assert.strictEqual(rev2.body.suggested_category, 'kebersihan');
    assert.strictEqual(rev2.body.final_category, 'umum');
    assert.strictEqual(rev2.body.is_accepted, false);
    assert.strictEqual(Number(rev2.body.reviewed_by), Number(adminUser.id));

    const lblRep = await reqJson(port, 'GET', '/api/ai/labels/report', adminToken);
    assert.strictEqual(lblRep.status, 200);
    assert(typeof lblRep.body.acceptance_rate_pct === 'number');
    console.log(`OK Fitur 122: Usulan/label akhir/pengoreksi tersimpan terpisah (acceptance rate: ${lblRep.body.acceptance_rate_pct}%)`);

    // =========================================================
    // FITUR 123: Pencarian makna (semantik) dengan vektor tersimpan (kata berbeda, makna sama!)
    // =========================================================
    const idx1 = await reqJson(port, 'POST', '/api/ai/semantic/index', adminToken, {
      doc_type: 'faq',
      doc_id: `sem-ac-${tag}`,
      title: 'Penanganan AC Kamar Tidak Sejuk',
      content: 'Jika AC kamar terasa panas, teknisi akan membersihkan filter dan memeriksa freon.',
    });
    const idx2 = await reqJson(port, 'POST', '/api/ai/semantic/index', adminToken, {
      doc_type: 'faq',
      doc_id: `sem-air-${tag}`,
      title: 'Perbaikan Pipa Ledeng Rembes',
      content: 'Laporkan saluran air mampet atau keran bocor melalui menu pengaduan.',
    });
    created.semDocs.push(idx1.body.id, idx2.body.id);

    // Cari dengan kata BERBEDA ("pendingin ruangan gerah suhu tinggi") -> harus menemukan dokumen AC meski kata kunci tak sama persis!
    const semSearch = await reqJson(
      port,
      'GET',
      `/api/ai/semantic/search?q=${encodeURIComponent('pendingin ruangan terasa gerah suhu tinggi')}`,
      adminToken
    );
    assert.strictEqual(semSearch.status, 200);
    assert(semSearch.body.results.length >= 1);
    const topDoc = semSearch.body.results.find((r) => Number(r.id) === Number(idx1.body.id));
    assert(topDoc, 'Pencarian semantik dengan kata berbeda harus menemukan dokumen AC');
    assert(topDoc.semantic_score > 0.5, `Skor kosinus harus tinggi (dapat ${topDoc.semantic_score})`);
    console.log(`OK Fitur 123: Pencarian semantik menemukan dokumen AC (cosine=${topDoc.semantic_score}, keyword_matched=${topDoc.keyword_matched})`);

    // =========================================================
    // FITUR 124: Kuota & batas penggunaan per pengguna + ubah kuota tercatat
    // =========================================================
    // Atur kuota customer menjadi 2 panggilan/hari (customer sudah memakai 2 panggilan: askOwn + askFail)
    const setQ = await reqJson(port, 'PUT', `/api/ai/quotas/${custId}`, adminToken, {
      daily_call_limit: 2,
      daily_token_limit: 5000,
      reason: 'Uji pembatasan kuota harian',
    });
    assert.strictEqual(setQ.status, 200);
    assert(setQ.body.change_log && Number(setQ.body.change_log.new_call_limit) === 2);

    // Pemanggilan berikutnya wajib ditolak 429 SEBELUM menghubungi AI & tercatat sebagai quota_blocked
    const blockedCall = await reqJson(port, 'POST', '/api/ai/ask', custToken, {
      question: 'Coba tanya setelah kuota habis',
    });
    assert.strictEqual(blockedCall.status, 429);
    assert.strictEqual(blockedCall.body.quota_exceeded, true);
    const [qbLogs] = await db.query(
      "SELECT id FROM ai_call_logs WHERE user_id = ? AND status = 'quota_blocked' ORDER BY id DESC LIMIT 1",
      [custId]
    );
    assert(qbLogs.length === 1, 'Penolakan kuota harus tercatat di ai_call_logs');
    console.log('OK Fitur 124: Pemanggilan lewat kuota ditolak 429 & perubahan kuota oleh pengelola tercatat');

    // =========================================================
    // FITUR 126: Persetujuan manusia untuk keluaran AI berisiko (tidak berjalan sebelum disetujui)
    // =========================================================
    const [stIns] = await db.query(
      "INSERT INTO facility_stocks (org_id, property_id, item_name, stock_qty) VALUES (?, ?, ?, 5)",
      [orgId, propId, `Kunci AI ${tag}`]
    );
    const stockId = stIns.insertId;
    created.stocks.push(stockId);

    // Ajukan usulan ubah stok menjadi 12 -> TIDAK boleh langsung berubah!
    const propAct = await reqJson(port, 'POST', '/api/ai/propose-action', adminToken, {
      action_type: 'update_stock',
      target_table: 'facility_stocks',
      target_id: String(stockId),
      proposed_payload: { stock_qty: 12 },
      ai_rationale: 'Prediksi kebutuhan stok kunci bulan depan naik',
    });
    assert.strictEqual(propAct.status, 201);
    assert.strictEqual(propAct.body.executed, false);
    const actId = propAct.body.pending_action.id;
    created.actions.push(actId);

    const [[beforeApprove]] = await db.query('SELECT stock_qty FROM facility_stocks WHERE id = ?', [stockId]);
    assert.strictEqual(Number(beforeApprove.stock_qty), 5, 'Stok tidak boleh berubah sebelum disetujui manusia');

    // Petugas menyetujui dengan alasan -> barulah dijalankan!
    const decApprove = await reqJson(port, 'POST', `/api/ai/pending-actions/${actId}/decide`, adminToken, {
      decision: 'approved',
      reason: 'Sudah dicek stok fisik gudang',
    });
    assert.strictEqual(decApprove.status, 200);
    assert.strictEqual(decApprove.body.executed, true);
    const [[afterApprove]] = await db.query('SELECT stock_qty FROM facility_stocks WHERE id = ?', [stockId]);
    assert.strictEqual(Number(afterApprove.stock_qty), 12, 'Setelah disetujui petugas, perubahan baru dijalankan');
    console.log('OK Fitur 126: Tindakan berisiko AI tertahan hingga disetujui manusia & tercatat dengan alasan');

    // =========================================================
    // FITUR 127: Evaluasi mutu jawaban dengan >= 20 pertanyaan uji & perbandingan antarversi
    // =========================================================
    const runV1 = await reqJson(port, 'POST', '/api/ai/eval/run', adminToken, { version_label: 'v1.0-baseline' });
    assert.strictEqual(runV1.status, 201);
    assert(runV1.body.total_cases >= 20, 'Minimal 20 pertanyaan uji harus dijalankan');

    const runV2 = await reqJson(port, 'POST', '/api/ai/eval/run', adminToken, { version_label: 'simkos-nlp-v1.1' });
    assert.strictEqual(runV2.status, 201);
    assert(Number(runV2.body.avg_score) > Number(runV1.body.avg_score), 'Skor versi baru harus terlihat meningkat');

    const cmpEval = await reqJson(port, 'GET', '/api/ai/eval/compare', adminToken);
    assert.strictEqual(cmpEval.status, 200);
    assert(cmpEval.body.documented_cases >= 20);
    assert.strictEqual(cmpEval.body.comparison.trend, 'improved');
    console.log(`OK Fitur 127: Evaluasi ${cmpEval.body.documented_cases} soal uji lulus (${cmpEval.body.comparison.previous_version}: ${cmpEval.body.comparison.previous_score}% -> ${cmpEval.body.comparison.latest_version}: ${cmpEval.body.comparison.latest_score}%, +${cmpEval.body.comparison.delta_score}%)`);

    console.log('\nSEMUA UJI FITUR 118, 119, 120, 121, 122, 123, 124, 125, 126, & 127 LULUS 100%!');
  } finally {
    for (const id of created.actions) await db.query('DELETE FROM ai_pending_actions WHERE id=?', [id]).catch(() => {});
    for (const id of created.labels) await db.query('DELETE FROM ai_label_reviews WHERE id=?', [id]).catch(() => {});
    for (const id of created.summaries) await db.query('DELETE FROM ai_document_summaries WHERE id=?', [id]).catch(() => {});
    for (const id of created.semDocs) await db.query('DELETE FROM ai_semantic_documents WHERE id=?', [id]).catch(() => {});
    for (const id of created.stocks) await db.query('DELETE FROM facility_stocks WHERE id=?', [id]).catch(() => {});
    for (const id of created.invoices) await db.query('DELETE FROM rental_invoices WHERE id=?', [id]).catch(() => {});
    for (const id of created.props) await db.query('DELETE FROM properties WHERE id=?', [id]).catch(() => {});
    for (const jti of created.jtis) await db.query('DELETE FROM user_sessions WHERE jti=?', [jti]).catch(() => {});
    for (const id of created.users) {
      await db.query('DELETE FROM ai_quota_change_logs WHERE user_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM ai_user_quotas WHERE user_id=?', [id]).catch(() => {});
      await db.query('DELETE FROM users WHERE id=?', [id]).catch(() => {});
    }
    server.close();
    await db.pool.end();
    await db.replicaPool.end();
  }
})().catch((e) => {
  console.error('GAGAL UJI FITUR 118-127:', e);
  process.exit(1);
});
