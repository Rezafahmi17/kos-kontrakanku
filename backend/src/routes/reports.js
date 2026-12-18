/**
 * API Laporan dan Analitik SIMKOS:
 * Mencakup Fitur 45, 46, 47, 48, 49, 50, 51, 52, 53, dan 103.
 */
const router = require('express').Router();
const db = require('../config/db');
const { auth } = require('../middleware/auth');
const { notify, sendMail } = require('../utils/notify');
const { logActivityEvent } = require('../utils/securityAudit');

router.use(auth);

const ALLOWED_SORT_COLS = {
  doc_date: 'COALESCE(inv.doc_date, inv.created_at::date)',
  total_amount: 'inv.total_amount',
  invoice_number: 'inv.invoice_number',
  status: 'inv.status',
};
const ALLOWED_SORT_DIRS = { asc: 'ASC', desc: 'DESC' };
const ALLOWED_STATUSES = new Set(['draft', 'submitted', 'approved', 'completed', 'cancelled']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function buildScopedFilter(req, overrideQuery = null, overrideUser = null) {
  const u = overrideUser || req.user;
  const q = overrideQuery || req.query || {};
  const orgId = Number(u.org_id || 1);
  const where = ['inv.org_id = ?'];
  const params = [orgId];

  // Fitur 53: Penyaringan otomatis menurut hak akses peran
  if (u.role === 'tenant') {
    where.push('(p.tenant_id = ? OR t.manager_id = ? OR inv.created_by = ?)');
    params.push(u.id, u.id, u.id);
  } else if (u.role === 'customer') {
    where.push('(inv.customer_id = ? OR inv.created_by = ?)');
    params.push(u.id, u.id);
  }

  const from = String(q.from || '').trim();
  const to = String(q.to || '').trim();
  const category = String(q.category || '').trim().toLowerCase();
  const status = String(q.status || '').trim().toLowerCase();

  if (from) {
    if (!DATE_RE.test(from)) return { error: 'Format tanggal "from" harus YYYY-MM-DD' };
    where.push('COALESCE(inv.doc_date, inv.created_at::date) >= ?::date');
    params.push(from);
  }
  if (to) {
    if (!DATE_RE.test(to)) return { error: 'Format tanggal "to" harus YYYY-MM-DD' };
    where.push('COALESCE(inv.doc_date, inv.created_at::date) <= ?::date');
    params.push(to);
  }
  if (category) {
    if (!/^[a-z0-9_-]{1,30}$/.test(category)) return { error: 'Format kategori tidak valid' };
    where.push("LOWER(COALESCE(p.type, 'umum')) = ?");
    params.push(category);
  }
  if (status) {
    if (!ALLOWED_STATUSES.has(status)) return { error: `Status "${status}" tidak valid` };
    where.push('inv.status = ?');
    params.push(status);
  }

  // Fitur 51: Daftar putih ketat kolom urutan & arah (anti SQL injection)
  const sortByRaw = String(q.sort_by || 'doc_date').trim().toLowerCase();
  const sortDirRaw = String(q.sort_dir || 'desc').trim().toLowerCase();
  const sortCol = ALLOWED_SORT_COLS[sortByRaw];
  const sortDir = ALLOWED_SORT_DIRS[sortDirRaw];
  if (!sortCol) {
    return { error: `Kolom urutan "${sortByRaw}" tidak diizinkan` };
  }
  if (!sortDir) {
    return { error: `Arah urutan "${sortDirRaw}" tidak diizinkan (gunakan asc atau desc)` };
  }

  return {
    whereSql: where.join(' AND '),
    params,
    orderBy: `${sortCol} ${sortDir}, inv.id DESC`,
    normalizedFilters: { from, to, category, status, sort_by: sortByRaw, sort_dir: sortDirRaw },
  };
}

async function fetchTransactionsReport(f, roleLabel) {
  const [rows] = await db.query(
    `SELECT
       inv.id,
       inv.invoice_number,
       COALESCE(inv.doc_date, inv.created_at::date) AS doc_date,
       inv.due_date,
       inv.status,
       inv.subtotal_amount,
       inv.discount_amount,
       inv.total_amount,
       fn_calculate_late_fee(inv.total_amount, inv.due_date, CURRENT_DATE) AS late_fee,
       COALESCE(p.name, 'Umum') AS property_name,
       COALESCE(p.type, 'umum') AS category,
       cu.name AS creator_name,
       COALESCE(cust.name, '-') AS customer_name,
       COUNT(it.id)::int AS item_count,
       COALESCE(SUM(it.qty), 0)::int AS total_qty
     FROM rental_invoices inv
     JOIN users cu ON cu.id = inv.created_by
     LEFT JOIN users cust ON cust.id = inv.customer_id
     LEFT JOIN properties p ON p.id = inv.property_id
     LEFT JOIN users t ON t.id = p.tenant_id
     LEFT JOIN rental_invoice_items it ON it.invoice_id = inv.id
     WHERE ${f.whereSql}
     GROUP BY inv.id, p.name, p.type, cu.name, cust.name
     ORDER BY ${f.orderBy}`,
    f.params
  );

  const summary = {
    count: rows.length,
    total_amount: Number(rows.reduce((s, r) => s + Number(r.total_amount || 0), 0).toFixed(2)),
    avg_amount: rows.length
      ? Number((rows.reduce((s, r) => s + Number(r.total_amount || 0), 0) / rows.length).toFixed(2))
      : 0,
  };

  return { role: roleLabel, summary, rows };
}

// Fitur 45, 51, 53: Laporan gabungan >= 4 tabel (rental_invoices, rental_invoice_items, properties, users) + filter dinamis aman + scope peran
router.get('/transactions', async (req, res) => {
  const f = buildScopedFilter(req);
  if (f.error) return res.status(400).json({ message: f.error });
  const data = await fetchTransactionsReport(f, req.user.role);
  res.json(data);
});

// Fitur 52: Ekspor laporan transaksi ke CSV lembar kerja (UTF-8 BOM, rapi di Excel/Sheets)
router.get('/transactions/export', async (req, res) => {
  const f = buildScopedFilter(req);
  if (f.error) return res.status(400).json({ message: f.error });

  const [rows] = await db.query(
    `SELECT
       inv.invoice_number,
       COALESCE(inv.doc_date, inv.created_at::date) AS doc_date,
       inv.status,
       COALESCE(p.name, 'Umum') AS property_name,
       COALESCE(p.type, 'umum') AS category,
       cu.name AS creator_name,
       COUNT(it.id)::int AS item_count,
       inv.total_amount
     FROM rental_invoices inv
     JOIN users cu ON cu.id = inv.created_by
     LEFT JOIN properties p ON p.id = inv.property_id
     LEFT JOIN users t ON t.id = p.tenant_id
     LEFT JOIN rental_invoice_items it ON it.invoice_id = inv.id
     WHERE ${f.whereSql}
     GROUP BY inv.id, p.name, p.type, cu.name
     ORDER BY ${f.orderBy}`,
    f.params
  );

  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['Nomor Dokumen', 'Tanggal', 'Status', 'Properti', 'Kategori', 'Pembuat', 'Jumlah Rincian', 'Total (Rp)'];
  const lines = [
    header.join(','),
    ...rows.map((r) =>
      [r.invoice_number, r.doc_date, r.status, r.property_name, r.category, r.creator_name, r.item_count, r.total_amount]
        .map(esc)
        .join(',')
    ),
  ];

  await logActivityEvent({
    userId: req.user.id,
    action: 'export_transactions_csv',
    targetTable: 'rental_invoices',
    pagePath: '/laporan',
    httpMethod: 'GET',
    ipAddress: req.ip,
    meta: { row_count: rows.length },
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="laporan-transaksi-simkos.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

// Fitur 46 & 53: Rekap dan peringkat dengan GROUP BY & agregat (SUM, AVG, COUNT, RANK)
router.get('/ranking', async (req, res) => {
  const f = buildScopedFilter(req);
  if (f.error) return res.status(400).json({ message: f.error });

  const [rows] = await db.query(
    `SELECT
       COALESCE(p.type, 'umum') AS category,
       COUNT(inv.id)::int AS tx_count,
       COALESCE(SUM(inv.total_amount), 0)::numeric(14,2) AS total_amount,
       COALESCE(ROUND(AVG(inv.total_amount), 2), 0)::numeric(14,2) AS avg_amount,
       RANK() OVER (ORDER BY COALESCE(SUM(inv.total_amount), 0) DESC)::int AS rank_no
     FROM rental_invoices inv
     LEFT JOIN properties p ON p.id = inv.property_id
     LEFT JOIN users t ON t.id = p.tenant_id
     WHERE ${f.whereSql} AND inv.status <> 'cancelled'
     GROUP BY COALESCE(p.type, 'umum')
     ORDER BY total_amount DESC, category ASC`,
    f.params
  );
  res.json(rows);
});

// Fitur 47 & 103: Dashboard ringkasan membaca langsung dari 3 PostgreSQL VIEW + data grafik interaktif
router.get('/dashboard-views', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const category = String(req.query.category || '').trim().toLowerCase();
  const fromYm = String(req.query.from_ym || '').trim();
  const toYm = String(req.query.to_ym || '').trim();

  const [kpiRows] = await db.query('SELECT * FROM v_dashboard_kpi_summary WHERE org_id=? LIMIT 1', [orgId]);

  const mWhere = ['org_id = ?'];
  const mParams = [orgId];
  if (category && /^[a-z0-9_-]{1,30}$/.test(category)) {
    mWhere.push('LOWER(category) = ?');
    mParams.push(category);
  }
  if (/^\d{4}-\d{2}$/.test(fromYm)) {
    mWhere.push('period_ym >= ?');
    mParams.push(fromYm);
  }
  if (/^\d{4}-\d{2}$/.test(toYm)) {
    mWhere.push('period_ym <= ?');
    mParams.push(toYm);
  }

  const [monthlyRows] = await db.query(
    `SELECT period_ym, SUM(tx_count)::int AS tx_count, SUM(total_amount)::numeric(14,2) AS total_amount
     FROM v_dashboard_monthly_revenue
     WHERE ${mWhere.join(' AND ')}
     GROUP BY period_ym
     ORDER BY period_ym ASC`,
    mParams
  );

  const [rankingRows] = await db.query(
    'SELECT * FROM v_dashboard_property_ranking WHERE org_id=? ORDER BY rank_no ASC LIMIT 10',
    [orgId]
  );

  res.json({
    kpi: kpiRows[0] || {
      org_id: orgId,
      total_properties: 0,
      total_rooms: 0,
      occupied_rooms: 0,
      active_invoices: 0,
      total_invoice_revenue: 0,
      total_booking_payments: 0,
    },
    monthly_chart: monthlyRows,
    property_ranking: rankingRows,
  });
});

// Fitur 48: Perbandingan antarperiode (selisih & persentase aman tanpa pembagian nol)
router.get('/compare', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const p1From = String(req.query.p1_from || '').trim();
  const p1To = String(req.query.p1_to || '').trim();
  const p2From = String(req.query.p2_from || '').trim();
  const p2To = String(req.query.p2_to || '').trim();
  if (![p1From, p1To, p2From, p2To].every((d) => DATE_RE.test(d))) {
    return res.status(400).json({ message: 'Parameter p1_from, p1_to, p2_from, dan p2_to wajib berformat YYYY-MM-DD' });
  }

  const [rows] = await db.query(
    `SELECT
       (SELECT COALESCE(SUM(total_amount), 0)::numeric(14,2) FROM rental_invoices
        WHERE org_id=? AND status <> 'cancelled' AND COALESCE(doc_date, created_at::date) BETWEEN ?::date AND ?::date) AS p1_total,
       (SELECT COUNT(*)::int FROM rental_invoices
        WHERE org_id=? AND status <> 'cancelled' AND COALESCE(doc_date, created_at::date) BETWEEN ?::date AND ?::date) AS p1_count,
       (SELECT COALESCE(SUM(total_amount), 0)::numeric(14,2) FROM rental_invoices
        WHERE org_id=? AND status <> 'cancelled' AND COALESCE(doc_date, created_at::date) BETWEEN ?::date AND ?::date) AS p2_total,
       (SELECT COUNT(*)::int FROM rental_invoices
        WHERE org_id=? AND status <> 'cancelled' AND COALESCE(doc_date, created_at::date) BETWEEN ?::date AND ?::date) AS p2_count`,
    [orgId, p1From, p1To, orgId, p1From, p1To, orgId, p2From, p2To, orgId, p2From, p2To]
  );

  const r = rows[0];
  const p1Total = Number(r.p1_total || 0);
  const p2Total = Number(r.p2_total || 0);
  const diff = Number((p2Total - p1Total).toFixed(2));
  const pctChange = p1Total === 0 ? (p2Total === 0 ? 0 : null) : Number((((p2Total - p1Total) / p1Total) * 100).toFixed(2));

  res.json({
    period_1: { from: p1From, to: p1To, count: Number(r.p1_count || 0), total: p1Total },
    period_2: { from: p2From, to: p2To, count: Number(r.p2_count || 0), total: p2Total },
    diff,
    pct_change: pctChange,
    zero_base_note: p1Total === 0 && p2Total > 0 ? 'Periode 1 bernilai 0 (tidak dilakukan pembagian nol)' : null,
  });
});

// Fitur 49: Tabel silang dinamis (baris = kategori, kolom = periode YYYY-MM)
router.get('/crosstab', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [raw] = await db.query(
    `SELECT period_ym, category, total_amount
     FROM v_dashboard_monthly_revenue
     WHERE org_id = ?
     ORDER BY period_ym ASC, category ASC`,
    [orgId]
  );

  const periodsSet = new Set();
  const byCategory = {};
  const periodTotals = {};
  let grandTotal = 0;

  for (const r of raw) {
    periodsSet.add(r.period_ym);
    if (!byCategory[r.category]) byCategory[r.category] = { category: r.category, cells: {}, row_total: 0 };
    const val = Number(r.total_amount || 0);
    byCategory[r.category].cells[r.period_ym] = Number(((byCategory[r.category].cells[r.period_ym] || 0) + val).toFixed(2));
    byCategory[r.category].row_total = Number((byCategory[r.category].row_total + val).toFixed(2));
    periodTotals[r.period_ym] = Number(((periodTotals[r.period_ym] || 0) + val).toFixed(2));
    grandTotal = Number((grandTotal + val).toFixed(2));
  }

  const periods = [...periodsSet].sort();
  const rows = Object.values(byCategory).map((row) => {
    const fullCells = {};
    for (const p of periods) fullCells[p] = row.cells[p] || 0;
    return { ...row, cells: fullCells };
  });

  res.json({ periods, rows, period_totals: periodTotals, grand_total: grandTotal });
});

// Fitur 50: Tabel ringkasan cepat & pembaruan terjadwal (sp_refresh_monthly_summaries)
router.post('/summaries/refresh', async (req, res) => {
  const t0 = Date.now();
  await db.rawQuery('CALL sp_refresh_monthly_summaries()');
  const [cnt] = await db.query('SELECT COUNT(*)::int AS c FROM report_monthly_summaries WHERE org_id=?', [Number(req.user.org_id || 1)]);
  res.json({
    refreshed: true,
    rows: cnt[0].c,
    elapsed_ms: Date.now() - t0,
    message: 'Tabel ringkasan bulanan berhasil diperbarui',
  });
});

router.get('/summaries', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const t0 = Date.now();
  const [rows] = await db.query(
    'SELECT * FROM report_monthly_summaries WHERE org_id=? ORDER BY period_ym DESC, category ASC',
    [orgId]
  );
  res.json({ source: 'report_monthly_summaries', elapsed_ms: Date.now() - t0, rows });
});

// =====================================================================
// Fitur 105: Penyimpanan laporan favorit pribadi per pengguna
// =====================================================================
router.get('/favorites', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [rows] = await db.query(
    `SELECT id, name, filters_json, created_at
     FROM report_favorites
     WHERE org_id = ? AND user_id = ?
     ORDER BY created_at DESC`,
    [orgId, req.user.id]
  );
  res.json(rows);
});

router.post('/favorites', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const name = String(req.body.name || '').trim();
  if (!name || name.length > 120) {
    return res.status(400).json({ message: 'Nama laporan favorit wajib diisi (maks 120 karakter)' });
  }
  const f = buildScopedFilter(req, req.body.filters || {});
  if (f.error) return res.status(400).json({ message: f.error });

  const [ins] = await db.query(
    `INSERT INTO report_favorites (org_id, user_id, name, filters_json)
     VALUES (?, ?, ?, ?::jsonb)
     ON CONFLICT (user_id, name)
     DO UPDATE SET filters_json = EXCLUDED.filters_json
     RETURNING id, name, filters_json, created_at`,
    [orgId, req.user.id, name, JSON.stringify(f.normalizedFilters)]
  );
  res.status(201).json(ins.rows[0]);
});

router.get('/favorites/:id/run', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const favId = Number(req.params.id);
  const [favs] = await db.query(
    'SELECT id, name, filters_json, created_at FROM report_favorites WHERE id = ? AND user_id = ? AND org_id = ? LIMIT 1',
    [favId, req.user.id, orgId]
  );
  if (!favs.length) {
    return res.status(404).json({ message: 'Laporan favorit tidak ditemukan atau bukan milik Anda' });
  }
  const fav = favs[0];
  const f = buildScopedFilter(req, fav.filters_json || {});
  if (f.error) return res.status(400).json({ message: f.error });
  const report = await fetchTransactionsReport(f, req.user.role);
  res.json({ favorite: fav, ...report });
});

router.delete('/favorites/:id', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const favId = Number(req.params.id);
  const [, raw] = await db.query(
    'DELETE FROM report_favorites WHERE id = ? AND user_id = ? AND org_id = ?',
    [favId, req.user.id, orgId]
  );
  if (!raw.rowCount) {
    return res.status(404).json({ message: 'Laporan favorit tidak ditemukan atau bukan milik Anda' });
  }
  res.json({ deleted: true, id: favId });
});

// =====================================================================
// Fitur 104: Laporan terjadwal dikirim lewat surel (pola outbox + retry terbatas)
// =====================================================================
const ALLOWED_FREQS = new Set(['daily', 'weekly', 'monthly']);
const FREQ_INTERVAL = { daily: '1 day', weekly: '7 days', monthly: '1 month' };

function isAuthorizedReportRecipient(userRow) {
  return Boolean(userRow && userRow.status === 'active' && ['super_admin', 'tenant'].includes(userRow.role));
}

router.get('/schedules', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [schedules] = await db.query(
    `SELECT s.*, u.name AS recipient_name, u.email AS recipient_email, u.role AS recipient_role
     FROM report_schedules s
     JOIN users u ON u.id = s.recipient_user_id
     WHERE s.org_id = ?
     ORDER BY s.id DESC`,
    [orgId]
  );
  const [outbox] = await db.query(
    `SELECT o.*, s.name AS schedule_name
     FROM report_email_outbox o
     LEFT JOIN report_schedules s ON s.id = o.schedule_id
     WHERE o.org_id = ?
     ORDER BY o.id DESC
     LIMIT 30`,
    [orgId]
  );
  const [recipients] = await db.query(
    `SELECT id, name, email, role FROM users
     WHERE org_id = ? AND status = 'active' AND role IN ('super_admin', 'tenant')
     ORDER BY role ASC, name ASC`,
    [orgId]
  );
  res.json({ schedules, outbox, recipients });
});

router.post('/schedules', async (req, res) => {
  if (!['super_admin', 'tenant'].includes(req.user.role)) {
    return res.status(403).json({ message: 'Hanya admin/pengelola yang dapat membuat jadwal kirim laporan' });
  }
  const orgId = Number(req.user.org_id || 1);
  const name = String(req.body.name || '').trim();
  const frequency = String(req.body.frequency || 'monthly').trim().toLowerCase();
  const recipientUserId = Number(req.body.recipient_user_id || req.user.id);
  const nextRunAt = req.body.next_run_at ? String(req.body.next_run_at).trim() : null;

  if (!name || !ALLOWED_FREQS.has(frequency)) {
    return res.status(400).json({ message: 'Nama jadwal dan frekuensi (daily/weekly/monthly) wajib valid' });
  }
  const f = buildScopedFilter(req, req.body.filters || {});
  if (f.error) return res.status(400).json({ message: f.error });

  const [uRows] = await db.query(
    'SELECT id, org_id, name, email, role, status FROM users WHERE id = ? AND org_id = ? LIMIT 1',
    [recipientUserId, orgId]
  );
  if (!uRows.length || !isAuthorizedReportRecipient(uRows[0])) {
    return res.status(403).json({ message: 'Penerima tidak berhak atau akun tidak aktif untuk menerima laporan terjadwal' });
  }

  const [ins] = await db.query(
    `INSERT INTO report_schedules (org_id, name, frequency, filters_json, recipient_user_id, next_run_at, created_by)
     VALUES (?, ?, ?, ?::jsonb, ?, COALESCE(?::timestamptz, NOW()), ?)
     RETURNING *`,
    [orgId, name, frequency, JSON.stringify(f.normalizedFilters), recipientUserId, nextRunAt, req.user.id]
  );
  res.status(201).json(ins.rows[0]);
});

// Enqueue laporan jatuh tempo ke tabel outbox dalam satu transaksi atomik
router.post('/schedules/run-due', async (req, res) => {
  if (!['super_admin', 'tenant'].includes(req.user.role)) {
    return res.status(403).json({ message: 'Tidak memiliki izin menjalankan jadwal laporan' });
  }
  const orgId = Number(req.user.org_id || 1);
  const targetId = req.body.schedule_id ? Number(req.body.schedule_id) : null;
  const maxAttempts = Math.min(Math.max(Number(req.body.max_attempts || 3), 1), 10);

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const dueSql = targetId
      ? `SELECT s.*, u.id AS r_id, u.org_id AS r_org, u.name AS r_name, u.email AS r_email, u.role AS r_role, u.status AS r_status
         FROM report_schedules s
         JOIN users u ON u.id = s.recipient_user_id
         WHERE s.org_id = $1 AND s.is_active = TRUE AND s.id = $2 AND s.next_run_at <= NOW()
         FOR UPDATE OF s`
      : `SELECT s.*, u.id AS r_id, u.org_id AS r_org, u.name AS r_name, u.email AS r_email, u.role AS r_role, u.status AS r_status
         FROM report_schedules s
         JOIN users u ON u.id = s.recipient_user_id
         WHERE s.org_id = $1 AND s.is_active = TRUE AND s.next_run_at <= NOW()
         FOR UPDATE OF s`;
    const dueRes = await client.query(dueSql, targetId ? [orgId, targetId] : [orgId]);

    let enqueued = 0;
    let skipped = 0;
    const outboxIds = [];

    for (const s of dueRes.rows) {
      const recipient = { id: s.r_id, org_id: s.r_org, name: s.r_name, email: s.r_email, role: s.r_role, status: s.r_status };
      const intervalStr = FREQ_INTERVAL[s.frequency] || '1 month';

      if (!isAuthorizedReportRecipient(recipient)) {
        const sk = await client.query(
          `INSERT INTO report_email_outbox
             (org_id, schedule_id, recipient_user_id, recipient_email, subject, payload_json, status, attempts, max_attempts, last_error)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'skipped_unauthorized', 0, $7, 'Penerima tidak berhak menerima laporan terjadwal')
           RETURNING id`,
          [orgId, s.id, recipient.id, recipient.email, `[SIMKOS] ${s.name}`, JSON.stringify({ skipped: true }), maxAttempts]
        );
        outboxIds.push(sk.rows[0].id);
        skipped++;
      } else {
        const f = buildScopedFilter(req, s.filters_json || {}, recipient);
        const reportData = f.error ? { summary: { count: 0, total_amount: 0, avg_amount: 0 }, rows: [] } : await fetchTransactionsReport(f, recipient.role);
        const payload = {
          schedule_name: s.name,
          frequency: s.frequency,
          recipient_role: recipient.role,
          generated_at: new Date().toISOString(),
          summary: reportData.summary,
          row_count: reportData.rows.length,
        };
        const ob = await client.query(
          `INSERT INTO report_email_outbox
             (org_id, schedule_id, recipient_user_id, recipient_email, subject, payload_json, status, attempts, max_attempts, next_retry_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending', 0, $7, NOW())
           RETURNING id`,
          [orgId, s.id, recipient.id, recipient.email, `[SIMKOS] Laporan Terjadwal: ${s.name}`, JSON.stringify(payload), maxAttempts]
        );
        outboxIds.push(ob.rows[0].id);
        enqueued++;
      }

      await client.query(
        `UPDATE report_schedules
         SET last_run_at = NOW(), next_run_at = NOW() + $1::interval
         WHERE id = $2`,
        [intervalStr, s.id]
      );
    }

    await client.query('COMMIT');
    res.json({ processed_schedules: dueRes.rows.length, enqueued, skipped, outbox_ids: outboxIds });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
});

// Worker pemroses antrean outbox surel dengan retry terbatas & pencatatan error
router.post('/outbox/process', async (req, res) => {
  if (!['super_admin', 'tenant'].includes(req.user.role)) {
    return res.status(403).json({ message: 'Tidak memiliki izin memproses antrean surel laporan' });
  }
  const orgId = Number(req.user.org_id || 1);
  const outboxId = req.body.outbox_id ? Number(req.body.outbox_id) : null;
  const simulateFail = Boolean(req.body.simulate_fail);
  const immediateRetry = Boolean(req.body.immediate_retry);

  const [items] = await db.query(
    outboxId
      ? `SELECT o.*, u.role AS r_role, u.status AS r_status
         FROM report_email_outbox o
         JOIN users u ON u.id = o.recipient_user_id
         WHERE o.org_id = ? AND o.id = ? AND o.status IN ('pending', 'retrying') AND o.attempts < o.max_attempts AND o.next_retry_at <= NOW()`
      : `SELECT o.*, u.role AS r_role, u.status AS r_status
         FROM report_email_outbox o
         JOIN users u ON u.id = o.recipient_user_id
         WHERE o.org_id = ? AND o.status IN ('pending', 'retrying') AND o.attempts < o.max_attempts AND o.next_retry_at <= NOW()
         ORDER BY o.id ASC LIMIT 20`,
    outboxId ? [orgId, outboxId] : [orgId]
  );

  const results = [];
  for (const item of items) {
    if (!isAuthorizedReportRecipient({ role: item.r_role, status: item.r_status })) {
      await db.query(
        "UPDATE report_email_outbox SET status='skipped_unauthorized', last_error='Hak akses penerima dicabut sebelum pengiriman' WHERE id=?",
        [item.id]
      );
      results.push({ id: item.id, status: 'skipped_unauthorized' });
      continue;
    }

    const nextAttempt = Number(item.attempts || 0) + 1;
    const shouldFail = simulateFail || String(item.recipient_email || '').endsWith('@invalid.test');

    if (shouldFail) {
      const errMsg = `Gagal kirim surel ke ${item.recipient_email} (percobaan ${nextAttempt}/${item.max_attempts}): SMTP timeout`;
      const reachedLimit = nextAttempt >= Number(item.max_attempts || 3);
      const nextStatus = reachedLimit ? 'failed' : 'retrying';
      const delayInterval = immediateRetry ? '0 seconds' : `${nextAttempt * 5} minutes`;
      await db.query(
        `UPDATE report_email_outbox
         SET attempts = ?, status = ?, last_error = ?, next_retry_at = NOW() + ?::interval
         WHERE id = ?`,
        [nextAttempt, nextStatus, errMsg, delayInterval, item.id]
      );
      results.push({ id: item.id, status: nextStatus, attempts: nextAttempt, max_attempts: item.max_attempts, last_error: errMsg });
    } else {
      const emailBody = `Halo,\n\nBerikut ringkasan laporan terjadwal "${item.payload_json?.schedule_name || item.subject}":\n- Jumlah transaksi: ${item.payload_json?.row_count ?? 0}\n- Total nominal: Rp ${Number(item.payload_json?.summary?.total_amount || 0).toLocaleString('id-ID')}\n\nBuka halaman Laporan di SIMKOS untuk rincian lengkap.`;
      await sendMail({ to: item.recipient_email, subject: item.subject, text: emailBody });
      await db.query(
        `UPDATE report_email_outbox
         SET attempts = ?, status = 'sent', sent_at = NOW(), last_error = NULL
         WHERE id = ?`,
        [nextAttempt, item.id]
      );
      await notify(
        item.recipient_user_id,
        item.subject,
        `Laporan terjadwal telah dikirim ke ${item.recipient_email} (${item.payload_json?.row_count ?? 0} baris transaksi).`,
        '/laporan'
      );
      results.push({ id: item.id, status: 'sent', attempts: nextAttempt, recipient_email: item.recipient_email });
    }
  }

  res.json({ processed: results.length, results });
});

module.exports = router;
