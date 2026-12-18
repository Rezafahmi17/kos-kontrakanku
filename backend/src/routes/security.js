/**
 * API Keamanan Aplikasi & Data SIMKOS:
 * Mencakup Fitur 140, 141, 143, 144, 145, 148, dan 149.
 */
const router = require('express').Router();
const db = require('../config/db');
const { auth, role } = require('../middleware/auth');
const { ensureSessionCsrfToken, setSecureSessionCookie, requireCsrf } = require('../middleware/csrf');
const { upload } = require('../middleware/upload');
const { encryptPii, decryptPii, maskNik, maskAccountNumber, encodeHtml } = require('../utils/piiCrypto');
const { logActivityEvent } = require('../utils/securityAudit');

router.use(auth);

// Fitur 140 & 145: Ambil token CSRF acak unik milik sesi aktif + atur cookie sesi HttpOnly & SameSite
router.get('/csrf-token', async (req, res) => {
  const token = await ensureSessionCsrfToken(req.sessionJti, req.user.id);
  setSecureSessionCookie(res, req.sessionJti);
  res.json({ csrf_token: token, session_jti: req.sessionJti });
});

// Fitur 141: Contoh output encoding aman untuk masukan teks berisi skrip
router.post('/xss-preview', (req, res) => {
  const raw = String(req.body.text || '');
  res.json({ encoded_html: encodeHtml(raw), is_safe: true });
});

// Fitur 140 & 143: Simpan data pribadi (NIK & nomor rekening) terenkripsi AES-256-GCM (wajib CSRF)
router.put('/pii', requireCsrf, async (req, res) => {
  const nik = req.body.nik !== undefined ? String(req.body.nik).trim() : null;
  const bankAcc = req.body.bank_account !== undefined ? String(req.body.bank_account).trim() : null;

  if (nik) {
    const [[chk]] = await db.query('SELECT fn_is_valid_nik(?) AS ok', [nik]);
    if (!chk.ok) return res.status(400).json({ message: 'Format NIK 16 digit tidak valid' });
  }
  if (bankAcc && !/^[0-9]{8,20}$/.test(bankAcc)) {
    return res.status(400).json({ message: 'Nomor rekening harus 8-20 digit angka' });
  }

  const nikEnc = nik ? encryptPii(nik) : null;
  const accEnc = bankAcc ? encryptPii(bankAcc) : null;

  await db.query(
    `UPDATE users
     SET nik = NULL,
         nik_encrypted = COALESCE(?, nik_encrypted),
         bank_account_encrypted = COALESCE(?, bank_account_encrypted)
     WHERE id = ?`,
    [nikEnc, accEnc, req.user.id]
  );

  res.json({
    saved: true,
    encrypted: true,
    nik_masked: nik ? maskNik(nik) : null,
    bank_account_masked: bankAcc ? maskAccountNumber(bankAcc) : null,
  });
});

// Fitur 144: Unggah berkas aman (magic-bytes + nama acak + di luar folder web)
router.post('/upload-check', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'Berkas wajib diunggah' });
  res.status(201).json({
    uploaded: true,
    filename: req.file.filename,
    mime_type: req.file.mimetype,
    url: `/uploads/${req.file.filename}`,
  });
});

// Fitur 149: Penyamaran data pada tampilan & ekspor sesuai hak akses + log saat baca data penuh
async function fetchPiiRows(req, wantUnmask, actionName) {
  const isSuperAdmin = req.user.role === 'super_admin';
  const canUnmask = isSuperAdmin && wantUnmask;
  const orgId = Number(req.user.org_id || 1);

  const [rows] = isSuperAdmin
    ? await db.query(
        `SELECT id, name, email, role, nik_encrypted, bank_account_encrypted
         FROM users WHERE org_id = ? AND (nik_encrypted IS NOT NULL OR bank_account_encrypted IS NOT NULL)
         ORDER BY id ASC LIMIT 100`,
        [orgId]
      )
    : await db.query(
        `SELECT id, name, email, role, nik_encrypted, bank_account_encrypted
         FROM users WHERE id = ?`,
        [req.user.id]
      );

  if (canUnmask) {
    await logActivityEvent({
      userId: req.user.id,
      action: actionName,
      targetTable: 'users',
      pagePath: '/admin/audit',
      httpMethod: req.method,
      ipAddress: req.ip,
      meta: { unmasked_row_count: rows.length },
    });
  }

  const mapped = rows.map((r) => {
    const plainNik = r.nik_encrypted ? decryptPii(r.nik_encrypted) : null;
    const plainAcc = r.bank_account_encrypted ? decryptPii(r.bank_account_encrypted) : null;
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      nik: canUnmask ? plainNik : maskNik(plainNik),
      bank_account: canUnmask ? plainAcc : maskAccountNumber(plainAcc),
      masked: !canUnmask,
    };
  });

  return { unmasked: canUnmask, rows: mapped };
}

router.get('/pii-directory', async (req, res) => {
  const wantUnmask = req.query.unmask === '1';
  if (wantUnmask && req.user.role !== 'super_admin') {
    return res.status(403).json({ message: 'Anda tidak memiliki hak melihat data pribadi penuh tanpa penyamaran' });
  }
  const data = await fetchPiiRows(req, wantUnmask, 'view_unmasked_pii');
  res.json(data);
});

router.get('/pii-directory/export', async (req, res) => {
  const wantUnmask = req.query.unmask === '1';
  if (wantUnmask && req.user.role !== 'super_admin') {
    return res.status(403).json({ message: 'Anda tidak memiliki hak mengekspor data pribadi penuh tanpa penyamaran' });
  }
  const data = await fetchPiiRows(req, wantUnmask, 'export_unmasked_pii');
  const lines = [
    'ID,Nama,Email,Peran,NIK,Rekening',
    ...data.rows.map((r) => `${r.id},"${String(r.name).replace(/"/g, '""')}",${r.email},${r.role},${r.nik || ''},${r.bank_account || ''}`),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="data-pribadi-simkos.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

// Fitur 148: Persetujuan kebijakan privasi (versi & waktu) + permintaan hak hapus data (status & batas waktu)
router.post('/privacy/consent', requireCsrf, async (req, res) => {
  const policyVersion = String(req.body.policy_version || 'v1.0-2026').trim();
  const [ins] = await db.query(
    `INSERT INTO user_privacy_consents (user_id, policy_version, ip_address, user_agent)
     VALUES (?, ?, ?, ?) RETURNING *`,
    [req.user.id, policyVersion, req.ip || null, String(req.headers['user-agent'] || '').slice(0, 255)]
  );
  res.status(201).json({ consent: ins.rows[0] });
});

router.post('/privacy/deletion-request', requireCsrf, async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ message: 'Alasan permintaan penghapusan data wajib diisi' });
  const [ins] = await db.query(
    `INSERT INTO data_deletion_requests (user_id, reason, status, deadline_at)
     VALUES (?, ?, 'pending', NOW() + INTERVAL '30 days') RETURNING *`,
    [req.user.id, reason]
  );
  res.status(201).json({ request: ins.rows[0] });
});

router.get('/privacy/status', async (req, res) => {
  const [consents] = await db.query(
    'SELECT * FROM user_privacy_consents WHERE user_id = ? ORDER BY consented_at DESC LIMIT 10',
    [req.user.id]
  );
  const [deletions] = await db.query(
    'SELECT * FROM data_deletion_requests WHERE user_id = ? ORDER BY requested_at DESC LIMIT 10',
    [req.user.id]
  );
  res.json({ consents, deletion_requests: deletions });
});

router.post('/privacy/deletion-requests/:id/process', role('super_admin'), requireCsrf, async (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body.status || '').trim().toLowerCase();
  const note = String(req.body.note || '').trim();
  if (!['approved', 'completed', 'rejected'].includes(status) || !note) {
    return res.status(400).json({ message: 'status (approved/completed/rejected) dan note wajib diisi' });
  }
  const [rows] = await db.query(
    `UPDATE data_deletion_requests
     SET status = ?, processed_by = ?, processed_at = NOW(), processor_note = ?
     WHERE id = ? RETURNING *`,
    [status, req.user.id, note, id]
  );
  if (!rows.length) return res.status(404).json({ message: 'Permintaan hapus data tidak ditemukan' });
  res.json({ request: rows[0] });
});

module.exports = router;
