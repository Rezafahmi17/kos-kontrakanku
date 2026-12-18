const router = require('express').Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { auth, sign } = require('../middleware/auth');
const { upload, uploadDocs, removeFile } = require('../middleware/upload');
const { notify, logActivity, sendMail } = require('../utils/notify');

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
      const { name, email, password, phone, role } = req.body;
      if (!name || !email || !password) {
        cleanup();
        return res.status(400).json({ message: 'Nama, email, dan sandi wajib diisi' });
      }
      if (!emailRe.test(email)) {
        cleanup();
        return res.status(400).json({ message: 'Format email tidak valid' });
      }
      if (password.length < 6) {
        cleanup();
        return res.status(400).json({ message: 'Sandi minimal 6 karakter' });
      }
      const r = role === 'tenant' ? 'tenant' : 'customer';
      if (r === 'tenant' && (!idFile || !pdfFile)) {
        cleanup();
        return res.status(400).json({
          message: 'Identitas diri dan surat perjanjian PDF wajib diunggah untuk pendaftaran Admin Tenan',
        });
      }
      const [dup] = await db.query('SELECT id FROM users WHERE email=?', [email]);
      if (dup.length) {
        cleanup();
        return res.status(409).json({ message: 'Email sudah terdaftar' });
      }
      const hash = await bcrypt.hash(password, 10);
      const status = r === 'tenant' ? 'pending' : 'active';
      const [ins] = await db.query(
        'INSERT INTO users (name,email,password,phone,role,status,identity_doc,agreement_pdf) VALUES (?,?,?,?,?,?,?,?)',
        [name, email, hash, phone || null, r, status, idFile, pdfFile]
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
    const { email, password } = req.body;
    const [rows] = await db.query('SELECT * FROM users WHERE email=?', [email || '']);
    const u = rows[0];
    if (!u || !(await bcrypt.compare(password || '', u.password))) return res.status(401).json({ message: 'Email atau sandi salah' });
    if (u.status === 'pending') return res.status(403).json({ message: 'Akun tenan Anda masih menunggu konfirmasi Super Admin' });
    if (u.status === 'rejected') return res.status(403).json({ message: 'Pendaftaran akun Anda ditolak' });
    if (u.status === 'suspended') return res.status(403).json({ message: 'Akun Anda dinonaktifkan' });
    delete u.password;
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
  const [rows] = await db.query('SELECT id, name, email FROM users WHERE email=?', [email]);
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
  if (new_password.length < 6) return res.status(400).json({ message: 'Kata sandi baru minimal 6 karakter' });

  const [resets] = await db.query(
    'SELECT * FROM password_resets WHERE email=? AND token=? AND used=0 AND expires_at > NOW() ORDER BY id DESC LIMIT 1',
    [email, otp]
  );
  if (!resets.length) {
    return res.status(400).json({ message: 'Kode verifikasi salah atau sudah kedaluwarsa' });
  }

  const hash = await bcrypt.hash(new_password, 10);
  await db.query('UPDATE users SET password=? WHERE email=?', [hash, email]);
  await db.query('UPDATE password_resets SET used=1 WHERE email=?', [email]);

  const [users] = await db.query('SELECT id, name FROM users WHERE email=?', [email]);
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
    if (email && email !== u.email) {
      if (!emailRe.test(email)) return res.status(400).json({ message: 'Format email tidak valid' });
      const [dup] = await db.query('SELECT id FROM users WHERE email=? AND id<>?', [email, u.id]);
      if (dup.length) return res.status(409).json({ message: 'Email sudah dipakai akun lain' });
      fields.push('email=?'); vals.push(email);
    }
    if (new_password) {
      if (new_password.length < 6) return res.status(400).json({ message: 'Sandi baru minimal 6 karakter' });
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
