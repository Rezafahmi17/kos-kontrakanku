/**
 * API Laporan dan Analitik SIMKOS:
 * Mencakup Fitur 45, 46, 47, 48, 49, 50, 51, 52, 53, dan 103.
 */
const router = require('express').Router();
const db = require('../config/db');
const { auth } = require('../middleware/auth');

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

function buildScopedFilter(req) {
  const orgId = Number(req.user.org_id || 1);
  const where = ['inv.org_id = ?'];
  const params = [orgId];

  // Fitur 53: Penyaringan otomatis menurut hak akses peran
  if (req.user.role === 'tenant') {
    where.push('(p.tenant_id = ? OR t.manager_id = ? OR inv.created_by = ?)');
    params.push(req.user.id, req.user.id, req.user.id);
  } else if (req.user.role === 'customer') {
    where.push('(inv.customer_id = ? OR inv.created_by = ?)');
    params.push(req.user.id, req.user.id);
  }

  const from = String(req.query.from || '').trim();
  const to = String(req.query.to || '').trim();
  const category = String(req.query.category || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim().toLowerCase();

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
  const sortByRaw = String(req.query.sort_by || 'doc_date').trim().toLowerCase();
  const sortDirRaw = String(req.query.sort_dir || 'desc').trim().toLowerCase();
  const sortCol = ALLOWED_SORT_COLS[sortByRaw];
  const sortDir = ALLOWED_SORT_DIRS[sortDirRaw];
  if (!sortCol) {
    return { error: `Kolom urutan "${sortByRaw}" tidak diizinkan` };
  }
  if (!sortDir) {
    return { error: `Arah urutan "${sortDirRaw}" tidak diizinkan (gunakan asc atau desc)` };
  }

  return { whereSql: where.join(' AND '), params, orderBy: `${sortCol} ${sortDir}, inv.id DESC` };
}

// Fitur 45, 51, 53: Laporan gabungan >= 4 tabel (rental_invoices, rental_invoice_items, properties, users) + filter dinamis aman + scope peran
router.get('/transactions', async (req, res) => {
  const f = buildScopedFilter(req);
  if (f.error) return res.status(400).json({ message: f.error });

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

  res.json({ role: req.user.role, summary, rows });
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

module.exports = router;
