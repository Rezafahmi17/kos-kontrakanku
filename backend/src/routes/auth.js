const router = require('express').Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { auth, sign } = require('../middleware/auth');
const { upload, uploadDocs, removeFile } = require('../middleware/upload');
const { notify, logActivity, sendMail } = require('../utils/notify');
const { validatePassword } = require('../utils/passwordPolicy');

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 5;

// Daftar akun (customer langsung aktif, tenan wajib unggah identitas + surat perjanjian PDF & menunggu konfirmasi Super Admin)
router.post(
  '/register',
  uploadDocs.fields([
    { name: 'identity_doc', maxCount: 1 },
    { name: 'agreement_pdf', maxCount: 1 },
  ]),
  async (req, res) => {
    const idFile = req.files?.identity_doc?.[0]?.filename || null;
    const pdfFile = req.files?.agreement_pdf?.[0]?.filename || null;
    const cleanup = () => {
      if (idFile) removeFile(idFile);
      if (pdfFile) removeFile(pdfFile);
    };

    try {
      const name = String(req.body.name || '').trim();
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const phone = req.body.phone ? String(req.body.phone).trim() : null;
      const role = req.body.role;

      if (!name || !email || !password) {
        cleanup();
        return res.status(400).json({ message: 'Nama, email, dan sandi wajib diisi' });
      }
      if (!emailRe.test(email)) {
        cleanup();
        return res.status(400).json({ message: 'Format email tidak valid' });
      }
      const pwErr = validatePassword(password);
      if (pwErr) {
        cleanup();
        return res.status(400).json({ message: pwErr });
      }
      const r = role === 'tenant' ? 'tenant' : 'customer';
      if (r === 'tenant' && (!idFile || !pdfFile)) {
        cleanup();
        return res.status(400).json({
          message: 'Identitas diri dan surat perjanjian PDF wajib diunggah untuk pendaftaran Admin Tenan',
        });
      }
      const [dup] = await db.query('SELECT id FROM users WHERE LOWER(email)=?', [email]);
      if (dup.length) {
        cleanup();
        return res.status(409).json({ message: 'Email sudah terdaftar' });
      }
      const hash = await bcrypt.hash(password, 10);
      const status = r === 'tenant' ? 'pending' : 'active';
      const [ins] = await db.query(
        'INSERT INTO users (name,email,password,phone,role,status,identity_doc,agreement_pdf) VALUES (?,?,?,?,?,?,?,?)',
        [name, email, hash, phone, r, status, idFile, pdfFile]
      );
      if (r === 'tenant') {
        const [admins] = await db.query("SELECT id FROM users WHERE role='super_admin'");
        for (const a of admins) {
          await notify(a.id, 'Pendaftaran tenan baru', `${name} menunggu konfirmasi & verifikasi dokumen`, '/admin/tenan');
        }
        return res.status(201).json({
          message: 'Pendaftaran berhasil. Dokumen Anda sedang ditinjau dan akun aktif setelah dikonfirmasi Super Admin.',
          pending: true,
        });
      }
      await notify(ins.insertId, 'Selamat datang di SIMKOS', 'Mulai cari kos atau kontrakan impian Anda', '/');
      res.status(201).json({ message: 'Pendaftaran berhasil. Silakan login.' });
    } catch (e) {
      cleanup();
      res.status(500).json({ message: e.message });
    }
  }
);

router.post('/login', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const [rows] = await db.query('SELECT * FROM users WHERE LOWER(email)=? LIMIT 1', [email]);
    const u = rows[0];

    if (!u) {
      return res.status(401).json({ message: 'Email atau sandi salah' });
    }

    // Cek apakah akun masih dikunci sementara
    if (u.locked_until) {
      const unlockTime = new Date(u.locked_until).getTime();
      const now = Date.now();
      if (unlockTime > now) {
        const sisaDetik = Math.max(1, Math.ceil((unlockTime - now) / 1000));
        const teksWaktu = sisaDetik >= 60 ? `${Math.ceil(sisaDetik / 60)} menit` : `${sisaDetik} detik`;
        return res.status(423).json({
          message: `Akun dikunci sementara karena ${MAX_FAILED_ATTEMPTS} kali gagal masuk. Coba lagi dalam ${teksWaktu}.`,
        });
      }
      // Waktu penguncian sudah habis -> buka kunci otomatis
      await db.query('UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=?', [u.id]);
      u.failed_attempts = 0;
      u.locked_until = null;
    }

    const ok = await bcrypt.compare(password, u.password);
    if (!ok) {
      const attempts = Number(u.failed_attempts || 0) + 1;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        await db.query(
          `UPDATE users SET failed_attempts=?, locked_until = NOW() + INTERVAL '${LOCK_MINUTES} minutes' WHERE id=?`,
          [attempts, u.id]
        );
        await logActivity(u.id, 'login_locked', 'users', u.id);
        return res.status(423).json({
          message: `Akun dikunci sementara selama ${LOCK_MINUTES} menit karena ${MAX_FAILED_ATTEMPTS} kali percobaan masuk gagal.`,
        });
      }
      await db.query('UPDATE users SET failed_attempts=? WHERE id=?', [attempts, u.id]);
      return res.status(401).json({ message: 'Email atau sandi salah' });
    }

    if (Number(u.failed_attempts || 0) > 0 || u.locked_until) {
      await db.query('UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=?', [u.id]);
    }

    if (u.status === 'pending') return res.status(403).json({ message: 'Akun tenan Anda masih menunggu konfirmasi Super Admin' });
    if (u.status === 'rejected') return res.status(403).json({ message: 'Pendaftaran akun Anda ditolak' });
    if (u.status === 'suspended') return res.status(403).json({ message: 'Akun Anda dinonaktifkan' });

    delete u.password;
    delete u.failed_attempts;
    delete u.locked_until;
    await logActivity(u.id, 'login', 'users', u.id);
    res.json({ token: sign(u), user: u });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// Lupa sandi — tahap 1: minta kode OTP ke email
router.post('/forgot-password', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!emailRe.test(email)) return res.status(400).json({ message: 'Format email tidak valid' });
  const [rows] = await db.query('SELECT id, name, email FROM users WHERE LOWER(email)=?', [email]);
  const u = rows[0];
  if (!u) return res.status(404).json({ message: 'Alamat email tidak terdaftar di sistem' });

  const otp = String(crypto.randomInt(100000, 1000000));
  await db.query('DELETE FROM password_resets WHERE email=?', [u.email]);
  await db.query(
    "INSERT INTO password_resets (email, token, expires_at) VALUES (?, ?, NOW() + INTERVAL '15 minutes')",
    [u.email, otp]
  );

  const mailed = await sendMail({
    to: u.email,
    subject: 'Kode Reset Kata Sandi SIMKOS',
    text: `Halo ${u.name},\n\nBerikut kode verifikasi untuk mengatur ulang kata sandi akun SIMKOS Anda:\n\n${otp}\n\nKode berlaku selama 15 menit. Abaikan email ini jika Anda tidak meminta pengaturan ulang sandi.`,
  });

  res.json({
    message: mailed
      ? `Kode verifikasi telah dikirim ke ${u.email}. Berlaku 15 menit.`
      : 'Kode verifikasi dibuat (SMTP belum aktif di server). Gunakan kode di bawah ini:',
    dev_otp: mailed ? undefined : otp,
  });
});

// Lupa sandi — tahap 2: verifikasi OTP & simpan sandi baru
router.post('/reset-password', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const otp = String(req.body.otp || '').trim();
  const new_password = String(req.body.new_password || '');

  if (!emailRe.test(email)) return res.status(400).json({ message: 'Format email tidak valid' });
  if (!/^\d{6}$/.test(otp)) return res.status(400).json({ message: 'Kode verifikasi harus 6 digit angka' });
  const pwErr = validatePassword(new_password);
  if (pwErr) return res.status(400).json({ message: pwErr });

  const [resets] = await db.query(
    'SELECT * FROM password_resets WHERE LOWER(email)=? AND token=? AND used=0 AND expires_at > NOW() ORDER BY id DESC LIMIT 1',
    [email, otp]
  );
  if (!resets.length) {
    return res.status(400).json({ message: 'Kode verifikasi salah atau sudah kedaluwarsa' });
  }

  const hash = await bcrypt.hash(new_password, 10);
  await db.query('UPDATE users SET password=? WHERE LOWER(email)=?', [hash, email]);
  await db.query('UPDATE password_resets SET used=1 WHERE LOWER(email)=?', [email]);

  const [users] = await db.query('SELECT id, name FROM users WHERE LOWER(email)=?', [email]);
  if (users[0]) {
    await notify(users[0].id, 'Kata sandi diperbarui', 'Kata sandi akun Anda berhasil diatur ulang melalui fitur lupa sandi', '/profil');
    sendMail({
      to: email,
      subject: 'Kata Sandi SIMKOS Diperbarui',
      text: `Halo ${users[0].name},\n\nKata sandi akun SIMKOS Anda baru saja diperbarui. Jika bukan Anda, segera hubungi administrator.`,
    });
  }

  res.json({ message: 'Kata sandi berhasil diperbarui. Silakan masuk dengan sandi baru Anda.' });
});

router.get('/me', auth, (req, res) => res.json({ user: req.user }));

// Profil: edit foto, email, sandi
router.put('/profile', auth, upload.single('photo'), async (req, res) => {
  try {
    const { name, email, phone, current_password, new_password } = req.body;
    const [rows] = await db.query('SELECT * FROM users WHERE id=?', [req.user.id]);
    const u = rows[0];
    const fields = [], vals = [];
    if (name) { fields.push('name=?'); vals.push(name); }
    if (phone !== undefined) { fields.push('phone=?'); vals.push(phone || null); }
    if (email && email.trim().toLowerCase() !== u.email.toLowerCase()) {
      const cleanEmail = email.trim().toLowerCase();
      if (!emailRe.test(cleanEmail)) return res.status(400).json({ message: 'Format email tidak valid' });
      const [dup] = await db.query('SELECT id FROM users WHERE LOWER(email)=? AND id<>?', [cleanEmail, u.id]);
      if (dup.length) return res.status(409).json({ message: 'Email sudah dipakai akun lain' });
      fields.push('email=?'); vals.push(cleanEmail);
    }
    if (new_password) {
      const pwErr = validatePassword(new_password);
      if (pwErr) return res.status(400).json({ message: pwErr });
      if (!(await bcrypt.compare(current_password || '', u.password))) return res.status(400).json({ message: 'Sandi saat ini salah' });
      fields.push('password=?'); vals.push(await bcrypt.hash(new_password, 10));
    }
    if (req.file) { fields.push('photo=?'); vals.push(req.file.filename); removeFile(u.photo); }
    if (fields.length) await db.query(`UPDATE users SET ${fields.join(',')} WHERE id=?`, [...vals, u.id]);
    const [out] = await db.query('SELECT id,name,email,phone,role,status,photo FROM users WHERE id=?', [u.id]);
    res.json({ message: 'Profil berhasil diperbarui', user: out[0] });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

module.exports = router;
