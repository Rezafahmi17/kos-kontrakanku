/**
 * API Audit, Log, Kepatuhan, Deteksi Keamanan, Retensi/Arsip, Rantai Hash, & Linimasa Dokumen:
 * Mencakup Fitur 54, 55, 56, 57, 58, 59, 60, 61, 62, 108, 109, dan 110.
 */
const router = require('express').Router();
const db = require('../config/db');
const { auth, role } = require('../middleware/auth');
const {
  recordDecision,
  detectSuspiciousActivities,
  verifyAuditHashChain,
} = require('../utils/securityAudit');

router.use(auth);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Fitur 108: Daftar pemberitahuan keamanan milik pengguna sendiri (atau semua untuk super_admin)
router.get('/security-notices', async (req, res) => {
  const isAdmin = req.user.role === 'super_admin' && req.query.scope === 'all';
  const [rows] = isAdmin
    ? await db.query(
        `SELECT sn.*, u.name AS user_name, u.email AS user_email
         FROM security_notices sn
         LEFT JOIN users u ON u.id = sn.user_id
         ORDER BY sn.created_at DESC LIMIT 100`
      )
    : await db.query(
        `SELECT * FROM security_notices WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
        [req.user.id]
      );
  res.json(rows);
});

// Fitur 110: Penelusuran riwayat satu dokumen dari awal sampai akhir (linimasa gabungan)
router.get('/timeline', async (req, res) => {
  const docType = String(req.query.doc_type || 'rental_invoices').trim();
  const docId = String(req.query.doc_id || '').trim();
  if (!docId || !/^[a-zA-Z0-9_-]{1,60}$/.test(docType)) {
    return res.status(400).json({ message: 'Parameter doc_type dan doc_id wajib diisi' });
  }

  const events = [];

  // 1. Dari audit_logs (INSERT/UPDATE/DELETE)
  const [audRows] = await db.query(
    `SELECT a.id, a.action, a.actor_id, COALESCE(u.name, a.db_user) AS actor_name,
            a.old_values, a.new_values, a.created_at AS event_time
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.table_name = ? AND a.record_id = ?
     ORDER BY a.created_at ASC`,
    [docType, docId]
  );
  for (const r of audRows) {
    events.push({
      source: 'audit_logs',
      ref_id: r.id,
      event_type: r.action,
      summary: `${r.action} pada ${docType} #${docId}`,
      actor_id: r.actor_id,
      actor_name: r.actor_name,
      details: { old_values: r.old_values, new_values: r.new_values },
      event_time: r.event_time,
    });
  }

  // 2. Dari decision_logs (persetujuan/penolakan/pembatalan)
  const [decRows] = await db.query(
    `SELECT d.id, d.decision, d.actor_id, COALESCE(u.name, 'User #' || d.actor_id) AS actor_name,
            d.reason, d.decided_at AS event_time
     FROM decision_logs d
     LEFT JOIN users u ON u.id = d.actor_id
     WHERE d.doc_type = ? AND d.doc_id = ?
     ORDER BY d.decided_at ASC`,
    [docType, docId]
  );
  for (const r of decRows) {
    events.push({
      source: 'decision_logs',
      ref_id: r.id,
      event_type: `DECISION_${String(r.decision).toUpperCase()}`,
      summary: `Keputusan ${r.decision}: ${r.reason}`,
      actor_id: r.actor_id,
      actor_name: r.actor_name,
      details: { decision: r.decision, reason: r.reason },
      event_time: r.event_time,
    });
  }

  // 3. Dari invoice_status_logs jika dokumen adalah tagihan (rental_invoices)
  if (docType === 'rental_invoices' && /^\d+$/.test(docId)) {
    const [stRows] = await db.query(
      `SELECT l.id, l.from_status, l.to_status, l.actor_id,
              COALESCE(u.name, 'Sistem') AS actor_name, l.note, l.created_at AS event_time
       FROM invoice_status_logs l
       LEFT JOIN users u ON u.id = l.actor_id
       WHERE l.invoice_id = ?
       ORDER BY l.created_at ASC`,
      [Number(docId)]
    );
    for (const r of stRows) {
      events.push({
        source: 'invoice_status_logs',
        ref_id: r.id,
        event_type: 'STATUS_CHANGE',
        summary: `Status ${r.from_status || 'baru'} → ${r.to_status}${r.note ? ` (${r.note})` : ''}`,
        actor_id: r.actor_id,
        actor_name: r.actor_name,
        details: { from_status: r.from_status, to_status: r.to_status, note: r.note },
        event_time: r.event_time,
      });
    }
  }

  // 4. Dari activity_logs yang merujuk target_table + target_id
  if (/^\d+$/.test(docId)) {
    const [actRows] = await db.query(
      `SELECT a.id, a.action, a.user_id AS actor_id, COALESCE(u.name, 'Sistem') AS actor_name,
              a.page_path, a.created_at AS event_time
       FROM activity_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.target_table = ? AND a.target_id = ?
       ORDER BY a.created_at ASC`,
      [docType, Number(docId)]
    );
    for (const r of actRows) {
      events.push({
        source: 'activity_logs',
        ref_id: r.id,
        event_type: 'ACTIVITY',
        summary: r.action,
        actor_id: r.actor_id,
        actor_name: r.actor_name,
        details: { page_path: r.page_path },
        event_time: r.event_time,
      });
    }
  }

  events.sort((a, b) => new Date(a.event_time).getTime() - new Date(b.event_time).getTime());

  res.json({
    doc_type: docType,
    doc_id: docId,
    count: events.length,
    message: events.length ? null : 'Belum ada riwayat kejadian untuk dokumen ini.',
    events,
  });
});

// Semua endpoint audit manajemen di bawah ini khusus super_admin / tenant
router.use(role('super_admin', 'tenant'));

// Fitur 54 & 59: Laporan audit perubahan (filter pengguna, tabel, record_id, aksi, rentang waktu)
router.get('/changes', async (req, res) => {
  const where = ['1=1'];
  const params = [];

  if (req.query.user_id && /^\d+$/.test(String(req.query.user_id))) {
    where.push('a.actor_id = ?');
    params.push(Number(req.query.user_id));
  }
  if (req.query.table_name) {
    where.push('a.table_name = ?');
    params.push(String(req.query.table_name).trim());
  }
  if (req.query.record_id) {
    where.push('a.record_id = ?');
    params.push(String(req.query.record_id).trim());
  }
  if (req.query.action && ['INSERT', 'UPDATE', 'DELETE'].includes(String(req.query.action).toUpperCase())) {
    where.push('a.action = ?');
    params.push(String(req.query.action).toUpperCase());
  }
  if (req.query.from && DATE_RE.test(String(req.query.from))) {
    where.push('a.created_at::date >= ?::date');
    params.push(String(req.query.from));
  }
  if (req.query.to && DATE_RE.test(String(req.query.to))) {
    where.push('a.created_at::date <= ?::date');
    params.push(String(req.query.to));
  }

  const limit = Math.min(Math.max(Number(req.query.limit || 100), 1), 300);
  params.push(limit);

  const [rows] = await db.query(
    `SELECT a.*, COALESCE(u.name, a.db_user) AS actor_name
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_id
     WHERE ${where.join(' AND ')}
     ORDER BY a.id DESC
     LIMIT ?`,
    params
  );
  res.json(rows);
});

// Fitur 54 & 58: Penolakan tegas penghapusan/pengubahan baris audit lewat aplikasi
router.delete('/changes/:id', (req, res) => {
  res.status(403).json({ message: 'Baris audit bersifat permanen (hanya-tambah) dan tidak dapat dihapus lewat aplikasi' });
});
router.put('/changes/:id', (req, res) => {
  res.status(403).json({ message: 'Baris audit tidak dapat diubah setelah dicatat' });
});

// Fitur 56: Pencarian log aktivitas pengguna menurut pengguna, aksi, & rentang waktu
router.get('/activities', async (req, res) => {
  const where = ['1=1'];
  const params = [];

  if (req.query.user_id && /^\d+$/.test(String(req.query.user_id))) {
    where.push('a.user_id = ?');
    params.push(Number(req.query.user_id));
  }
  if (req.query.action) {
    where.push('LOWER(a.action) LIKE ?');
    params.push(`%${String(req.query.action).trim().toLowerCase()}%`);
  }
  if (req.query.from && DATE_RE.test(String(req.query.from))) {
    where.push('a.created_at::date >= ?::date');
    params.push(String(req.query.from));
  }
  if (req.query.to && DATE_RE.test(String(req.query.to))) {
    where.push('a.created_at::date <= ?::date');
    params.push(String(req.query.to));
  }

  const [rows] = await db.query(
    `SELECT a.*, COALESCE(u.name, 'Sistem') AS user_name, u.email AS user_email
     FROM activity_logs a
     LEFT JOIN users u ON u.id = a.user_id
     WHERE ${where.join(' AND ')}
     ORDER BY a.id DESC
     LIMIT 150`,
    params
  );
  res.json(rows);
});

// Fitur 57: Log kesalahan aplikasi & basis data terstruktur
router.get('/errors', async (req, res) => {
  const sev = String(req.query.severity || '').trim().toLowerCase();
  const [rows] = sev && ['info', 'warning', 'error', 'critical'].includes(sev)
    ? await db.query(
        `SELECT e.*, u.name AS user_name FROM error_logs e LEFT JOIN users u ON u.id = e.user_id
         WHERE e.severity = ? ORDER BY e.id DESC LIMIT 100`,
        [sev]
      )
    : await db.query(
        `SELECT e.*, u.name AS user_name FROM error_logs e LEFT JOIN users u ON u.id = e.user_id
         ORDER BY e.id DESC LIMIT 100`
      );
  res.json(rows);
});

// Fitur 57: Endpoint uji kesalahan disengaja untuk membuktikan pencatatan terstruktur + pesan ramah pengguna
router.post('/test-error', role('super_admin'), async (req, res, next) => {
  const err = new Error('Simulasi gangguan teknis basis data untuk pengujian log terstruktur');
  err.status = 500;
  err.severity = 'error';
  err.location = 'routes/audit.js:test-error';
  err.isSimulatedTechnicalError = true;
  next(err);
});

// Fitur 60: Deteksi & daftar peringatan aktivitas mencurigakan
router.get('/alerts', async (req, res) => {
  const [rows] = await db.query(
    `SELECT s.*, u.name AS user_name
     FROM security_alerts s
     LEFT JOIN users u ON u.id = s.user_id
     ORDER BY s.id DESC LIMIT 100`
  );
  res.json(rows);
});

router.post('/detect-suspicious', async (req, res) => {
  const alerts = await detectSuspiciousActivities({
    loginThreshold: Number(req.body.login_threshold || 5),
    deleteThreshold: Number(req.body.delete_threshold || 5),
    windowMinutes: Number(req.body.window_minutes || 15),
  });
  res.json({ detected: alerts.length, alerts });
});

// Fitur 61: Retensi & pengarsipan log lama
router.post('/archive', role('super_admin'), async (req, res) => {
  const days = Math.max(Number(req.body.retention_days || 90), 1);
  await db.rawQuery('CALL sp_archive_old_logs($1)', [days]);
  const [aCnt] = await db.query('SELECT COUNT(*)::int AS c FROM audit_logs_archive');
  const [actCnt] = await db.query('SELECT COUNT(*)::int AS c FROM activity_logs_archive');
  res.json({
    archived: true,
    retention_days: days,
    audit_archive_total: aCnt[0].c,
    activity_archive_total: actCnt[0].c,
    message: `Pengarsipan log lebih lama dari ${days} hari berhasil dijalankan`,
  });
});

router.get('/archives', async (req, res) => {
  const [auditArchives] = await db.query(
    `SELECT a.*, COALESCE(u.name, a.db_user) AS actor_name
     FROM audit_logs_archive a
     LEFT JOIN users u ON u.id = a.actor_id
     ORDER BY a.id DESC LIMIT 100`
  );
  const [activityArchives] = await db.query(
    `SELECT a.*, COALESCE(u.name, 'Sistem') AS user_name
     FROM activity_logs_archive a
     LEFT JOIN users u ON u.id = a.user_id
     ORDER BY a.id DESC LIMIT 100`
  );
  res.json({ audit_archives: auditArchives, activity_archives: activityArchives });
});

// Fitur 62: Jejak persetujuan & keputusan dokumen penting (immutable)
router.get('/decisions', async (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (req.query.doc_type) {
    where.push('d.doc_type = ?');
    params.push(String(req.query.doc_type).trim());
  }
  if (req.query.doc_id) {
    where.push('d.doc_id = ?');
    params.push(String(req.query.doc_id).trim());
  }
  const [rows] = await db.query(
    `SELECT d.*, COALESCE(u.name, 'User #' || d.actor_id) AS actor_name
     FROM decision_logs d
     LEFT JOIN users u ON u.id = d.actor_id
     WHERE ${where.join(' AND ')}
     ORDER BY d.id DESC LIMIT 100`,
    params
  );
  res.json(rows);
});

router.post('/decisions', async (req, res) => {
  const docType = String(req.body.doc_type || '').trim();
  const docId = String(req.body.doc_id || '').trim();
  const decision = String(req.body.decision || '').trim().toLowerCase();
  const reason = String(req.body.reason || '').trim();
  if (!docType || !docId || !['approved', 'rejected', 'cancelled'].includes(decision) || !reason) {
    return res.status(400).json({ message: 'doc_type, doc_id, decision (approved/rejected/cancelled), dan reason wajib diisi' });
  }
  const row = await recordDecision({
    orgId: req.user.org_id || 1,
    docType,
    docId,
    decision,
    actorId: req.user.id,
    reason,
  });
  res.status(201).json(row);
});

router.put('/decisions/:id', (req, res) => {
  res.status(403).json({ message: 'Catatan keputusan dokumen tidak dapat diubah setelah tersimpan' });
});
router.delete('/decisions/:id', (req, res) => {
  res.status(403).json({ message: 'Catatan keputusan dokumen tidak dapat dihapus setelah tersimpan' });
});

// Fitur 109: Verifikasi rantai hash SHA-256 log audit dari halaman pengelola
router.get('/verify-chain', async (req, res) => {
  const result = await verifyAuditHashChain();
  res.json(result);
});

module.exports = router;
