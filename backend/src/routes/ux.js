/**
 * API Pengalaman Pengguna & Fitur Pendukung SIMKOS:
 * Mencakup Fitur 151, 152, 153, 154, 155, 156, 158, dan 159.
 */
const router = require('express').Router();
const crypto = require('crypto');
const multer = require('multer');
const db = require('../config/db');
const { auth } = require('../middleware/auth');
const { hasValidMagicBytes } = require('../middleware/upload');
const { logActivityEvent } = require('../utils/securityAudit');

const DEFAULT_NOTIF_PREFS = {
  booking: true,
  payment: true,
  complaint: true,
  mention: true,
  general: true,
  promo: false,
};

const memUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });

async function getEffectiveNotifPrefs(userId) {
  const [rows] = await db.query('SELECT notif_type, enabled FROM user_notification_preferences WHERE user_id = ?', [userId]);
  const prefs = { ...DEFAULT_NOTIF_PREFS };
  for (const r of rows) prefs[r.notif_type] = Boolean(r.enabled);
  return prefs;
}

async function sendTypedNotification(userId, notifType, title, body, link = null) {
  const type = Object.prototype.hasOwnProperty.call(DEFAULT_NOTIF_PREFS, notifType) ? notifType : 'general';
  const prefs = await getEffectiveNotifPrefs(userId);
  if (!prefs[type]) {
    return { sent: false, skipped_by_preference: true, notif_type: type };
  }
  const [ins] = await db.query(
    'INSERT INTO notifications (user_id, title, body, link, notif_type, is_read) VALUES (?, ?, ?, ?, ?, 0) RETURNING *',
    [userId, title, body, link, type]
  );
  return { sent: true, skipped_by_preference: false, notification: ins.rows[0] };
}

// =====================================================================
// Fitur 158: Terjemahan antarmuka dari basis data dengan fallback ke bahasa utama (id)
// =====================================================================
router.get('/i18n', async (req, res) => {
  const reqLang = String(req.query.lang || 'id').trim().toLowerCase().slice(0, 10) || 'id';
  const [rows] = await db.query(
    `SELECT base.t_key,
            COALESCE(tr.text_value, base.text_value) AS text_value,
            CASE WHEN tr.text_value IS NOT NULL THEN ? ELSE 'id' END AS resolved_lang
     FROM ui_translations base
     LEFT JOIN ui_translations tr ON tr.t_key = base.t_key AND tr.lang = ?
     WHERE base.lang = 'id'
     ORDER BY base.t_key ASC`,
    [reqLang, reqLang]
  );
  const messages = {};
  const fallbackKeys = [];
  for (const r of rows) {
    messages[r.t_key] = r.text_value;
    if (reqLang !== 'id' && r.resolved_lang === 'id') fallbackKeys.push(r.t_key);
  }
  res.json({ lang: reqLang, fallback_lang: 'id', fallback_keys: fallbackKeys, messages });
});

// =====================================================================
// Fitur 153: Pencarian teks penuh (FULLTEXT GIN + peringkat ts_rank)
// =====================================================================
router.get('/search/fulltext', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const target = String(req.query.target || 'properties').trim().toLowerCase();
  if (!q) return res.status(400).json({ message: 'Kata kunci pencarian (q) wajib diisi' });

  const t0 = process.hrtime.bigint();
  if (target === 'ledger') {
    const [rows] = await db.query(
      `SELECT id, property_code, city, category, status, amount, entry_date,
              ts_rank(search_tsv, plainto_tsquery('indonesian', ?))::float AS rank_score
       FROM rental_ledger_entries
       WHERE search_tsv @@ plainto_tsquery('indonesian', ?)
       ORDER BY rank_score DESC, entry_date DESC
       LIMIT 30`,
      [q, q]
    );
    return res.json({
      target: 'ledger',
      query: q,
      elapsed_ms: Number((Number(process.hrtime.bigint() - t0) / 1e6).toFixed(2)),
      count: rows.length,
      items: rows,
    });
  }

  const [rows] = await db.query(
    `SELECT id, name, type, city, address,
            ts_rank(search_tsv, plainto_tsquery('indonesian', ?))::float AS rank_score
     FROM properties
     WHERE deleted_at IS NULL AND search_tsv @@ plainto_tsquery('indonesian', ?)
     ORDER BY rank_score DESC, id DESC
     LIMIT 30`,
    [q, q]
  );
  res.json({
    target: 'properties',
    query: q,
    elapsed_ms: Number((Number(process.hrtime.bigint() - t0) / 1e6).toFixed(2)),
    count: rows.length,
    items: rows,
  });
});

// =====================================================================
// Fitur 154: Penyaringan lanjutan & paginasi sisi server (LIMIT/OFFSET + daftar putih)
// =====================================================================
const LEDGER_SORT_WHITELIST = {
  entry_date: 'entry_date',
  amount: 'amount',
  city: 'city',
  id: 'id',
};

router.get('/ledger/paginated', async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(Math.max(1, Number(req.query.limit || 20)), 100);
  const offset = (page - 1) * limit;

  const sortByRaw = String(req.query.sort_by || 'entry_date').trim().toLowerCase();
  const sortDirRaw = String(req.query.sort_dir || 'desc').trim().toLowerCase();
  const sortCol = LEDGER_SORT_WHITELIST[sortByRaw];
  if (!sortCol || !['asc', 'desc'].includes(sortDirRaw)) {
    return res.status(400).json({ message: 'Kolom atau arah pengurutan tidak diizinkan' });
  }

  const where = ['1=1'];
  const params = [];
  if (req.query.city) {
    where.push('city = ?');
    params.push(String(req.query.city).trim());
  }
  if (req.query.category) {
    const cat = String(req.query.category).trim().toLowerCase();
    if (!['kos', 'kontrakan'].includes(cat)) return res.status(400).json({ message: 'Kategori tidak valid' });
    where.push('category = ?');
    params.push(cat);
  }
  if (req.query.status) {
    const st = String(req.query.status).trim().toLowerCase();
    if (!['paid', 'pending', 'overdue', 'cancelled'].includes(st)) return res.status(400).json({ message: 'Status tidak valid' });
    where.push('status = ?');
    params.push(st);
  }

  const [[cnt]] = await db.query(`SELECT COUNT(*)::int AS total FROM rental_ledger_entries WHERE ${where.join(' AND ')}`, params);
  const [items] = await db.query(
    `SELECT id, property_code, city, category, status, amount, entry_date
     FROM rental_ledger_entries
     WHERE ${where.join(' AND ')}
     ORDER BY ${sortCol} ${sortDirRaw.toUpperCase()}, id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  res.json({
    page,
    limit,
    total_rows: cnt.total,
    total_pages: Math.ceil(cnt.total / limit),
    returned_rows: items.length,
    items,
  });
});

// Semua endpoint di bawah ini wajib login
router.use(auth);

// =====================================================================
// Fitur 151 & 152: Notifikasi pribadi dengan jumlah belum dibaca akurat & preferensi per jenis
// =====================================================================
router.get('/notifications', async (req, res) => {
  const [items] = await db.query(
    'SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50',
    [req.user.id]
  );
  const [[cnt]] = await db.query(
    'SELECT COUNT(*)::int AS unread_count FROM notifications WHERE user_id = ? AND is_read = 0',
    [req.user.id]
  );
  res.json({ unread_count: cnt.unread_count, items });
});

router.put('/notifications/:id/read', async (req, res) => {
  const [, raw] = await db.query(
    'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?',
    [Number(req.params.id), req.user.id]
  );
  if (!raw.rowCount) return res.status(404).json({ message: 'Notifikasi tidak ditemukan atau bukan milik Anda' });
  const [[cnt]] = await db.query('SELECT COUNT(*)::int AS unread_count FROM notifications WHERE user_id = ? AND is_read = 0', [req.user.id]);
  res.json({ read: true, unread_count: cnt.unread_count });
});

router.get('/notification-prefs', async (req, res) => {
  const prefs = await getEffectiveNotifPrefs(req.user.id);
  res.json({ preferences: prefs });
});

router.put('/notification-prefs', async (req, res) => {
  const incoming = req.body.preferences || {};
  for (const [k, v] of Object.entries(incoming)) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_NOTIF_PREFS, k)) continue;
    await db.query(
      `INSERT INTO user_notification_preferences (user_id, notif_type, enabled, updated_at)
       VALUES (?, ?, ?, NOW())
       ON CONFLICT (user_id, notif_type) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()
       RETURNING user_id`,
      [req.user.id, k, Boolean(v)]
    );
  }
  const prefs = await getEffectiveNotifPrefs(req.user.id);
  res.json({ preferences: prefs });
});

router.post('/notifications/dispatch-test', async (req, res) => {
  const notifType = String(req.body.notif_type || 'general').trim();
  const title = String(req.body.title || 'Pemberitahuan').trim();
  const body = String(req.body.body || 'Isi pemberitahuan').trim();
  const result = await sendTypedNotification(req.user.id, notifType, title, body, '/notifikasi');
  res.json(result);
});

// =====================================================================
// Fitur 158: Simpan pilihan bahasa pengguna agar diingat lintas sesi
// =====================================================================
router.put('/language', async (req, res) => {
  const lang = String(req.body.lang || 'id').trim().toLowerCase();
  if (!['id', 'en'].includes(lang)) {
    return res.status(400).json({ message: 'Bahasa yang didukung adalah id atau en' });
  }
  await db.query('UPDATE users SET preferred_lang = ? WHERE id = ?', [lang, req.user.id]);
  res.json({ preferred_lang: lang });
});

router.get('/language', async (req, res) => {
  const [[row]] = await db.query('SELECT preferred_lang FROM users WHERE id = ?', [req.user.id]);
  res.json({ preferred_lang: row?.preferred_lang || 'id' });
});

// =====================================================================
// Fitur 155: Pengelolaan berkas dengan versi, pratinjau, pulihkan versi lama, & kuota
// =====================================================================
router.put('/files/quota', async (req, res) => {
  if (req.user.role !== 'super_admin') return res.status(403).json({ message: 'Hanya Super Admin yang bisa mengubah kuota berkas' });
  const targetUserId = Number(req.body.user_id || req.user.id);
  const maxBytes = Math.max(100, Number(req.body.max_bytes || 10485760));
  await db.query(
    `INSERT INTO user_storage_quotas (user_id, max_bytes, updated_at)
     VALUES (?, ?, NOW())
     ON CONFLICT (user_id) DO UPDATE SET max_bytes = EXCLUDED.max_bytes, updated_at = NOW()
     RETURNING user_id`,
    [targetUserId, maxBytes]
  );
  res.json({ user_id: targetUserId, max_bytes: maxBytes });
});

router.post('/files', memUpload.single('file'), async (req, res) => {
  const file = req.file;
  const fileKey = String(req.body.file_key || '').trim();
  const title = String(req.body.title || fileKey || 'Berkas').trim();
  const note = req.body.note ? String(req.body.note).trim() : null;

  if (!file || !fileKey) return res.status(400).json({ message: 'file dan file_key wajib diisi' });
  if (!hasValidMagicBytes(file.buffer, file.mimetype)) {
    return res.status(400).json({ message: 'Isi berkas tidak sesuai dengan format gambar/PDF yang sah' });
  }

  // Cek kuota penyimpanan per pengguna
  const [qRows] = await db.query('SELECT max_bytes FROM user_storage_quotas WHERE user_id = ? LIMIT 1', [req.user.id]);
  const maxBytes = qRows.length ? Number(qRows[0].max_bytes) : 10485760;
  const [[used]] = await db.query(
    `SELECT COALESCE(SUM(v.size_bytes), 0)::bigint AS used_bytes
     FROM managed_file_versions v
     JOIN managed_files f ON f.id = v.file_id
     WHERE f.owner_id = ?`,
    [req.user.id]
  );

  if (Number(used.used_bytes) + file.size > maxBytes) {
    return res.status(413).json({
      message: `Unggahan ditolak: melebihi kuota penyimpanan (${Number(used.used_bytes) + file.size} / ${maxBytes} byte)`,
      quota_exceeded: true,
    });
  }

  const extMap = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'application/pdf': '.pdf' };
  const storedName = `${crypto.randomBytes(16).toString('hex')}${extMap[file.mimetype] || '.bin'}`;
  await db.rawQuery('INSERT INTO uploaded_files (filename, mime_type, data) VALUES ($1, $2, $3)', [
    storedName,
    file.mimetype,
    file.buffer,
  ]);

  const [existing] = await db.query('SELECT * FROM managed_files WHERE owner_id = ? AND file_key = ? LIMIT 1', [req.user.id, fileKey]);
  let fileId;
  let versionNo;
  if (existing.length) {
    fileId = existing[0].id;
    const [[mv]] = await db.query('SELECT COALESCE(MAX(version_no), 0)::int AS max_v FROM managed_file_versions WHERE file_id = ?', [fileId]);
    versionNo = mv.max_v + 1;
    await db.query('UPDATE managed_files SET title = ?, current_version = ?, updated_at = NOW() WHERE id = ?', [title, versionNo, fileId]);
  } else {
    versionNo = 1;
    const [fIns] = await db.query(
      'INSERT INTO managed_files (org_id, owner_id, file_key, title, current_version) VALUES (?, ?, ?, ?, 1) RETURNING id',
      [Number(req.user.org_id || 1), req.user.id, fileKey, title]
    );
    fileId = fIns.insertId;
  }

  const [vIns] = await db.query(
    `INSERT INTO managed_file_versions (file_id, version_no, stored_filename, mime_type, size_bytes, uploaded_by, note)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    [fileId, versionNo, storedName, file.mimetype, file.size, req.user.id, note]
  );

  res.status(201).json({
    file_id: fileId,
    file_key: fileKey,
    current_version: versionNo,
    version: vIns.rows[0],
    preview_url: `/uploads/${storedName}`,
  });
});

router.get('/files/:id/versions', async (req, res) => {
  const fileId = Number(req.params.id);
  const [fRows] = await db.query('SELECT * FROM managed_files WHERE id = ? AND owner_id = ? LIMIT 1', [fileId, req.user.id]);
  if (!fRows.length) return res.status(404).json({ message: 'Berkas tidak ditemukan' });
  const [versions] = await db.query('SELECT * FROM managed_file_versions WHERE file_id = ? ORDER BY version_no DESC', [fileId]);
  res.json({ file: fRows[0], versions });
});

router.post('/files/:id/restore/:versionNo', async (req, res) => {
  const fileId = Number(req.params.id);
  const versionNo = Number(req.params.versionNo);
  const [fRows] = await db.query('SELECT * FROM managed_files WHERE id = ? AND owner_id = ? LIMIT 1', [fileId, req.user.id]);
  if (!fRows.length) return res.status(404).json({ message: 'Berkas tidak ditemukan' });
  const [vRows] = await db.query('SELECT * FROM managed_file_versions WHERE file_id = ? AND version_no = ? LIMIT 1', [fileId, versionNo]);
  if (!vRows.length) return res.status(404).json({ message: 'Versi berkas tidak ditemukan' });

  await db.query('UPDATE managed_files SET current_version = ?, updated_at = NOW() WHERE id = ?', [versionNo, fileId]);
  res.json({ restored: true, file_id: fileId, current_version: versionNo, preview_url: `/uploads/${vRows[0].stored_filename}` });
});

// =====================================================================
// Fitur 156: Ekspor data pribadi pengguna dalam 1 berkas JSON terstruktur & tercatat
// =====================================================================
router.get('/export-my-data', async (req, res) => {
  const uid = req.user.id;
  const [[profile]] = await db.query(
    'SELECT id, name, email, phone, role, status, preferred_lang, created_at FROM users WHERE id = ?',
    [uid]
  );
  const [bookings] = await db.query('SELECT id, room_id, status, start_date, created_at FROM bookings WHERE customer_id = ?', [uid]);
  const [invoices] = await db.query(
    'SELECT id, invoice_number, status, total_amount, doc_date, due_date FROM rental_invoices WHERE customer_id = ? OR created_by = ?',
    [uid, uid]
  );
  const [notifications] = await db.query('SELECT id, notif_type, title, body, is_read, created_at FROM notifications WHERE user_id = ?', [uid]);
  const [consents] = await db.query('SELECT id, policy_version, consented_at FROM user_privacy_consents WHERE user_id = ?', [uid]);
  const [files] = await db.query('SELECT id, file_key, title, current_version, created_at FROM managed_files WHERE owner_id = ?', [uid]);

  const totalRecords = 1 + bookings.length + invoices.length + notifications.length + consents.length + files.length;
  const [expLog] = await db.query(
    'INSERT INTO data_export_logs (user_id, format, record_count) VALUES (?, \'json\', ?) RETURNING id, created_at',
    [uid, totalRecords]
  );
  await logActivityEvent({
    userId: uid,
    action: 'export_personal_data',
    targetTable: 'users',
    targetId: uid,
    pagePath: '/profil',
    httpMethod: 'GET',
    ipAddress: req.ip,
    meta: { export_log_id: expLog.rows[0].id, record_count: totalRecords },
  });

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="simkos-data-pribadi-user-${uid}.json"`);
  res.json({
    export_id: expLog.rows[0].id,
    exported_at: expLog.rows[0].created_at,
    owner_user_id: uid,
    profile,
    bookings,
    invoices,
    notifications,
    privacy_consents: consents,
    managed_files: files,
  });
});

// =====================================================================
// Fitur 159: Komentar dokumen dengan penyebutan pengguna (@mention) & jejak hapus
// =====================================================================
async function canUserViewDocument(userRow, docType, docId) {
  if (!userRow || userRow.status !== 'active') return false;
  if (userRow.role === 'super_admin') return true;
  if (docType === 'rental_invoices' && /^\d+$/.test(String(docId))) {
    const [rows] = await db.query(
      `SELECT inv.customer_id, inv.created_by, p.tenant_id
       FROM rental_invoices inv
       LEFT JOIN properties p ON p.id = inv.property_id
       WHERE inv.id = ? LIMIT 1`,
      [Number(docId)]
    );
    if (!rows.length) return false;
    const r = rows[0];
    return [r.customer_id, r.created_by, r.tenant_id].some((x) => Number(x) === Number(userRow.id));
  }
  return userRow.role === 'tenant';
}

router.post('/documents/:docType/:docId/comments', async (req, res) => {
  const docType = String(req.params.docType || '').trim();
  const docId = String(req.params.docId || '').trim();
  const body = String(req.body.body || '').trim();
  const mentionIds = Array.isArray(req.body.mentioned_user_ids) ? [...new Set(req.body.mentioned_user_ids.map(Number).filter(Boolean))] : [];

  if (!body) return res.status(400).json({ message: 'Isi komentar wajib diisi' });

  const [ins] = await db.query(
    'INSERT INTO document_comments (org_id, doc_type, doc_id, author_id, body) VALUES (?, ?, ?, ?, ?) RETURNING *',
    [Number(req.user.org_id || 1), docType, docId, req.user.id, body]
  );
  const comment = ins.rows[0];

  const acceptedMentions = [];
  const rejectedMentions = [];

  for (const targetUid of mentionIds) {
    const [uRows] = await db.query('SELECT id, name, role, status FROM users WHERE id = ? LIMIT 1', [targetUid]);
    const allowed = uRows.length && (await canUserViewDocument(uRows[0], docType, docId));
    if (!allowed) {
      rejectedMentions.push({ user_id: targetUid, reason: 'Pengguna tidak berhak melihat dokumen ini' });
      continue;
    }
    await db.query('INSERT INTO comment_mentions (comment_id, mentioned_user_id) VALUES (?, ?)', [comment.id, targetUid]);
    await sendTypedNotification(
      targetUid,
      'mention',
      `${req.user.name} menyebut Anda pada ${docType} #${docId}`,
      body.slice(0, 180),
      '/tagihan'
    );
    acceptedMentions.push({ user_id: targetUid, name: uRows[0].name });
  }

  res.status(201).json({ comment, accepted_mentions: acceptedMentions, rejected_mentions: rejectedMentions });
});

router.get('/documents/:docType/:docId/comments', async (req, res) => {
  const [rows] = await db.query(
    `SELECT c.id, c.doc_type, c.doc_id, c.author_id, u.name AS author_name,
            CASE WHEN c.is_deleted THEN '[Komentar ini telah dihapus]' ELSE c.body END AS body,
            c.is_deleted, c.deleted_by, d.name AS deleted_by_name, c.deleted_at, c.created_at
     FROM document_comments c
     JOIN users u ON u.id = c.author_id
     LEFT JOIN users d ON d.id = c.deleted_by
     WHERE c.doc_type = ? AND c.doc_id = ?
     ORDER BY c.created_at ASC`,
    [String(req.params.docType), String(req.params.docId)]
  );
  res.json(rows);
});

router.delete('/comments/:id', async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await db.query(
    `UPDATE document_comments
     SET is_deleted = TRUE, deleted_by = ?, deleted_at = NOW()
     WHERE id = ? AND (author_id = ? OR ? = 'super_admin') AND is_deleted = FALSE
     RETURNING id, is_deleted, deleted_by, deleted_at`,
    [req.user.id, id, req.user.id, req.user.role]
  );
  if (!rows.length) return res.status(404).json({ message: 'Komentar tidak ditemukan atau tidak boleh dihapus' });
  res.json({ soft_deleted: true, trace: rows[0] });
});

module.exports = router;
