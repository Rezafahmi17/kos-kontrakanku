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

const hashToken = (token) => crypto.createHash('sha256').update(String(token || '')).digest('hex');

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  const raw = (Array.isArray(fwd) ? fwd[0] : String(fwd || '').split(',')[0]).trim() || req.ip || req.socket?.remoteAddress || '-';
  return raw.replace(/^::ffff:/, '').slice(0, 64);
}

function getClientDevice(req) {
  const ua = String(req.headers['user-agent'] || '');
  if (!ua) return 'Perangkat tidak dikenal';
  let os = 'Lainnya';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iOS/i.test(ua)) os = 'iOS';
  else if (/Mac OS/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  else if (/node|fetch/i.test(ua)) browser = 'API Client';

  return `${browser} · ${os}`.slice(0, 255);
}

async function recordLogin(req, userId, email, result, reason) {
  try {
    await db.query(
      'INSERT INTO login_history (user_id,email,ip_address,device,result,reason) VALUES (?,?,?,?,?,?)',
      [userId || null, email || '-', getClientIp(req), getClientDevice(req), result, reason || null]
    );
  } catch (e) {
    console.error('recordLogin error', e.message);
  }
}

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
      await recordLogin(req, null, email, 'failed', 'Email tidak terdaftar');
      return res.status(401).json({ message: 'Email atau sandi salah' });
    }

    // Cek apakah akun masih dikunci sementara
    if (u.locked_until) {
      const unlockTime = new Date(u.locked_until).getTime();
      const now = Date.now();
      if (unlockTime > now) {
        const sisaDetik = Math.max(1, Math.ceil((unlockTime - now) / 1000));
        const teksWaktu = sisaDetik >= 60 ? `${Math.ceil(sisaDetik / 60)} menit` : `${sisaDetik} detik`;
        await recordLogin(req, u.id, u.email, 'failed', 'Akun terkunci sementara');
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
        await recordLogin(req, u.id, u.email, 'failed', 'Dikunci 5 kali gagal masuk');
        return res.status(423).json({
          message: `Akun dikunci sementara selama ${LOCK_MINUTES} menit karena ${MAX_FAILED_ATTEMPTS} kali percobaan masuk gagal.`,
        });
      }
      await db.query('UPDATE users SET failed_attempts=? WHERE id=?', [attempts, u.id]);
      await recordLogin(req, u.id, u.email, 'failed', `Kata sandi salah (ke-${attempts})`);
      return res.status(401).json({ message: 'Email atau sandi salah' });
    }

    if (Number(u.failed_attempts || 0) > 0 || u.locked_until) {
      await db.query('UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=?', [u.id]);
    }

    if (u.status === 'pending') {
      await recordLogin(req, u.id, u.email, 'failed', 'Menunggu konfirmasi Super Admin');
      return res.status(403).json({ message: 'Akun tenan Anda masih menunggu konfirmasi Super Admin' });
    }
    if (u.status === 'rejected') {
      await recordLogin(req, u.id, u.email, 'failed', 'Pendaftaran akun ditolak');
      return res.status(403).json({ message: 'Pendaftaran akun Anda ditolak' });
    }
    if (u.status === 'suspended') {
      await recordLogin(req, u.id, u.email, 'failed', 'Akun dinonaktifkan');
      return res.status(403).json({ message: 'Akun Anda dinonaktifkan' });
    }

    if (Number(u.two_factor_enabled ?? 1) === 1) {
      const otp = String(crypto.randomInt(100000, 1000000));
      const challengeId = crypto.randomUUID();
      await db.query('UPDATE login_otps SET used=1 WHERE user_id=? AND used=0', [u.id]);
      await db.query(
        "INSERT INTO login_otps (challenge_id, user_id, code_hash, expires_at) VALUES (?, ?, ?, NOW() + INTERVAL '5 minutes')",
        [challengeId, u.id, hashToken(otp)]
      );
      const mailed = await sendMail({
        to: u.email,
        subject: 'Kode Verifikasi Masuk (2FA) SIMKOS',
        text: `Halo ${u.name},\n\nGunakan kode sekali pakai berikut untuk menyelesaikan proses masuk:\n\n${otp}\n\nKode berlaku 5 menit dan hanya dapat dipakai satu kali.`,
      });
      return res.json({
        requires_2fa: true,
        challenge_id: challengeId,
        role: u.role,
        message: mailed
          ? `Kode verifikasi 2 langkah dikirim ke ${u.email} (berlaku 5 menit).`
          : 'Masukkan kode verifikasi 6 digit berikut untuk melanjutkan (berlaku 5 menit):',
        dev_otp: mailed ? undefined : otp,
      });
    }

    delete u.password;
    delete u.failed_attempts;
    delete u.locked_until;
    const jti = crypto.randomUUID();
    await db.query(
      "INSERT INTO user_sessions (jti,user_id,ip_address,device,expires_at) VALUES (?,?,?,?,NOW() + INTERVAL '7 days')",
      [jti, u.id, getClientIp(req), getClientDevice(req)]
    );
    await logActivity(u.id, 'login', 'users', u.id);
    await recordLogin(req, u.id, u.email, 'success', 'Berhasil masuk');
    res.json({ token: sign(u, jti), user: u });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// Verifikasi dua langkah (2FA) dengan kode OTP sekali pakai berbatas waktu
router.post('/verify-2fa', async (req, res) => {
  try {
    const challengeId = String(req.body.challenge_id || '').trim();
    const otp = String(req.body.otp || '').trim();
    if (!challengeId || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ message: 'Kode verifikasi harus 6 digit angka' });
    }

    const [otpRows] = await db.query(
      'SELECT * FROM login_otps WHERE challenge_id=? AND code_hash=? AND used=0 AND expires_at > NOW() LIMIT 1',
      [challengeId, hashToken(otp)]
    );
    if (!otpRows.length) {
      const [ch] = await db.query('SELECT user_id FROM login_otps WHERE challenge_id=? LIMIT 1', [challengeId]);
      if (ch[0]) {
        const [uErr] = await db.query('SELECT email FROM users WHERE id=?', [ch[0].user_id]);
        await recordLogin(req, ch[0].user_id, uErr[0]?.email || '-', 'failed', 'Kode 2FA salah atau kedaluwarsa');
      }
      return res.status(401).json({ message: 'Kode verifikasi salah, sudah dipakai, atau kedaluwarsa' });
    }

    const row = otpRows[0];
    await db.query('UPDATE login_otps SET used=1 WHERE id=?', [row.id]);

    const [uRows] = await db.query('SELECT * FROM users WHERE id=? LIMIT 1', [row.user_id]);
    const u = uRows[0];
    if (!u) return res.status(404).json({ message: 'Akun tidak ditemukan' });
    if (u.status !== 'active') return res.status(403).json({ message: 'Akun tidak aktif' });

    delete u.password;
    delete u.failed_attempts;
    delete u.locked_until;
    const jti = crypto.randomUUID();
    await db.query(
      "INSERT INTO user_sessions (jti,user_id,ip_address,device,expires_at) VALUES (?,?,?,?,NOW() + INTERVAL '7 days')",
      [jti, u.id, getClientIp(req), getClientDevice(req)]
    );
    await logActivity(u.id, 'login_2fa', 'users', u.id);
    await recordLogin(req, u.id, u.email, 'success', 'Berhasil masuk (2FA)');
    res.json({ token: sign(u, jti), user: u });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// OAuth Google — tahap 1: mulai otorisasi dengan state CSRF berbatas waktu
router.get('/oauth/google/start', async (req, res) => {
  try {
    const state = crypto.randomUUID();
    const roleHint = req.query.role === 'tenant' ? 'tenant' : 'customer';
    await db.query(
      "INSERT INTO oauth_states (state, provider, role_hint, expires_at) VALUES (?, 'google', ?, NOW() + INTERVAL '10 minutes')",
      [state, roleHint]
    );

    const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
    if (clientId && clientSecret) {
      const fallbackRedirect = `${String(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '')}/login?oauth=google`;
      const redirectUri = String(req.query.redirect_uri || fallbackRedirect).trim();
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        prompt: 'select_account',
      });
      return res.json({
        mode: 'google',
        state,
        authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      });
    }

    return res.json({
      mode: 'oauth_sim',
      state,
      authUrl: `/oauth/google?state=${encodeURIComponent(state)}`,
    });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// OAuth Google (mode alur persetujuan lokal) — tahap 2: terbitkan kode otorisasi sekali pakai
router.post('/oauth/google/authorize', async (req, res) => {
  try {
    const state = String(req.body.state || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const name = String(req.body.name || '').trim();

    if (!state) return res.status(400).json({ message: 'Parameter state OAuth tidak valid' });
    if (!emailRe.test(email)) return res.status(400).json({ message: 'Alamat email Google tidak valid' });

    const cleanName = (name || email.split('@')[0]).slice(0, 100);
    const [rows] = await db.query(
      "SELECT id FROM oauth_states WHERE state=? AND provider='google' AND used=0 AND code IS NULL AND expires_at > NOW() LIMIT 1",
      [state]
    );
    if (!rows.length) {
      return res.status(400).json({ message: 'Sesi otorisasi Google tidak valid atau sudah kedaluwarsa' });
    }

    const code = crypto.randomUUID();
    const providerUserId = `g-${crypto.createHash('sha256').update(email).digest('hex').slice(0, 24)}`;
    const profileJson = JSON.stringify({ provider_user_id: providerUserId, email, name: cleanName });

    await db.query('UPDATE oauth_states SET code=?, profile_json=? WHERE id=?', [code, profileJson, rows[0].id]);
    res.json({ code, state });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// OAuth Google — tahap 3: tukar kode otorisasi, cocokkan/buat user + external_identities
router.post('/oauth/google/callback', async (req, res) => {
  const code = String(req.body.code || '').trim();
  const state = String(req.body.state || '').trim();
  const oauthError = String(req.body.error || '').trim();
  const redirectUri = String(req.body.redirect_uri || '').trim();

  if (oauthError) {
    if (state) {
      await db.query('UPDATE oauth_states SET used=1 WHERE state=? AND used=0', [state]).catch(() => {});
    }
    const msg =
      oauthError === 'access_denied'
        ? 'Login dengan Google dibatalkan oleh pengguna. Tidak ada akun yang dibuat.'
        : `Login dengan Google gagal (${oauthError.slice(0, 40)}). Tidak ada akun yang dibuat.`;
    await recordLogin(req, null, '-', 'failed', `Google OAuth: ${oauthError.slice(0, 80)}`);
    return res.status(400).json({ message: msg });
  }

  if (!code || !state) {
    return res.status(400).json({ message: 'Kode atau state OAuth Google tidak lengkap' });
  }

  let profile = null;
  let stateRow = null;
  try {
    const [stRows] = await db.query(
      "SELECT * FROM oauth_states WHERE state=? AND provider='google' AND used=0 AND expires_at > NOW() LIMIT 1",
      [state]
    );
    stateRow = stRows[0];
    if (!stateRow) {
      return res.status(400).json({ message: 'Sesi OAuth Google tidak valid, sudah dipakai, atau kedaluwarsa' });
    }

    if (stateRow.profile_json) {
      if (stateRow.code !== code) {
        return res.status(400).json({ message: 'Kode otorisasi Google tidak cocok' });
      }
      profile = JSON.parse(stateRow.profile_json);
    } else if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: process.env.GOOGLE_CLIENT_ID,
          client_secret: process.env.GOOGLE_CLIENT_SECRET,
          redirect_uri:
            redirectUri ||
            `${String(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '')}/login?oauth=google`,
          grant_type: 'authorization_code',
        }),
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.access_token) {
        return res.status(400).json({ message: 'Gagal menukar token otorisasi Google. Silakan coba lagi.' });
      }
      const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const gUser = await userRes.json().catch(() => ({}));
      if (!userRes.ok || !gUser.sub || !gUser.email) {
        return res.status(400).json({ message: 'Gagal membaca profil akun Google Anda.' });
      }
      profile = {
        provider_user_id: String(gUser.sub),
        email: String(gUser.email).trim().toLowerCase(),
        name: String(gUser.name || gUser.email.split('@')[0]).trim().slice(0, 100),
      };
    } else {
      return res.status(400).json({ message: 'Konfigurasi Google OAuth tidak lengkap' });
    }
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const usedRes = await client.query('UPDATE oauth_states SET used=1 WHERE id=$1 AND used=0', [stateRow.id]);
    if (usedRes.rowCount !== 1) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Kode otorisasi Google sudah digunakan sebelumnya' });
    }

    const extRes = await client.query(
      `SELECT u.* FROM external_identities ei
       JOIN users u ON u.id = ei.user_id
       WHERE ei.provider = 'google' AND ei.provider_user_id = $1
       LIMIT 1`,
      [profile.provider_user_id]
    );

    let u = extRes.rows[0] || null;
    let isNewUser = false;

    if (!u) {
      const byEmail = await client.query('SELECT * FROM users WHERE LOWER(email)=$1 LIMIT 1', [profile.email]);
      if (byEmail.rows[0]) {
        u = byEmail.rows[0];
      } else {
        const randomHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
        const insUser = await client.query(
          `INSERT INTO users (name, email, password, role, status, two_factor_enabled)
           VALUES ($1, $2, $3, 'customer', 'active', 0)
           RETURNING *`,
          [profile.name, profile.email, randomHash]
        );
        u = insUser.rows[0];
        isNewUser = true;
      }

      if (u.status !== 'active') {
        await client.query('COMMIT');
        await recordLogin(req, u.id, u.email, 'failed', `Akun berstatus ${u.status} (Google OAuth)`);
        return res.status(403).json({ message: 'Akun ini sedang tidak aktif atau menunggu verifikasi admin' });
      }

      await client.query(
        `INSERT INTO external_identities (user_id, provider, provider_user_id, provider_email)
         VALUES ($1, 'google', $2, $3)`,
        [u.id, profile.provider_user_id, profile.email]
      );
    } else if (u.status !== 'active') {
      await client.query('COMMIT');
      await recordLogin(req, u.id, u.email, 'failed', `Akun berstatus ${u.status} (Google OAuth)`);
      return res.status(403).json({ message: 'Akun ini sedang tidak aktif atau menunggu verifikasi admin' });
    }

    const jti = crypto.randomUUID();
    await client.query(
      "INSERT INTO user_sessions (jti,user_id,ip_address,device,expires_at) VALUES ($1,$2,$3,$4,NOW() + INTERVAL '7 days')",
      [jti, u.id, getClientIp(req), getClientDevice(req)]
    );

    await client.query('COMMIT');

    delete u.password;
    delete u.failed_attempts;
    delete u.locked_until;

    if (isNewUser) {
      await notify(u.id, 'Selamat datang di SIMKOS', 'Akun Google Anda berhasil ditautkan dan siap digunakan', '/');
    }
    await logActivity(u.id, 'login_google', 'users', u.id);
    await recordLogin(req, u.id, u.email, 'success', isNewUser ? 'Daftar & masuk via Google' : 'Masuk via Google');
    res.json({ token: sign(u, jti), user: u, is_new_user: isNewUser, provider: 'google' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') {
      return res.status(409).json({ message: 'Identitas Google ini sudah tertaut ke akun lain' });
    }
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// Daftar & tautkan identitas eksternal (Google, Facebook, X) milik pengguna aktif
router.get('/external-identities', auth, async (req, res) => {
  const [rows] = await db.query(
    'SELECT id, provider, provider_user_id, provider_email, created_at FROM external_identities WHERE user_id=? ORDER BY id ASC',
    [req.user.id]
  );
  res.json(rows);
});

router.post('/external-identities/link', auth, async (req, res) => {
  try {
    const provider = String(req.body.provider || '').trim().toLowerCase();
    const providerUserId = String(req.body.provider_user_id || '').trim();
    const providerEmail = req.body.provider_email ? String(req.body.provider_email).trim().toLowerCase() : null;

    if (!['google', 'facebook', 'x'].includes(provider)) {
      return res.status(400).json({ message: 'Penyedia harus salah satu dari google, facebook, atau x' });
    }
    if (!providerUserId) {
      return res.status(400).json({ message: 'ID pengguna di penyedia eksternal wajib diisi' });
    }

    const [ins] = await db.query(
      'INSERT INTO external_identities (user_id, provider, provider_user_id, provider_email) VALUES (?, ?, ?, ?)',
      [req.user.id, provider, providerUserId, providerEmail]
    );
    await logActivity(req.user.id, `link_${provider}`, 'external_identities', ins.insertId);
    res.status(201).json({
      id: ins.insertId,
      provider,
      provider_user_id: providerUserId,
      provider_email: providerEmail,
      message: `Akun ${provider.toUpperCase()} berhasil ditautkan`,
    });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({
        message: 'Identitas eksternal ini sudah terhubung ke akun lain atau penyedia tersebut sudah ditautkan',
      });
    }
    res.status(500).json({ message: e.message });
  }
});

router.delete('/external-identities/:id', auth, async (req, res) => {
  await db.query('DELETE FROM external_identities WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  res.json({ message: 'Tautan akun eksternal dilepaskan' });
});

// Lupa sandi — tahap 1: minta kode OTP ke email
router.post('/forgot-password', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!emailRe.test(email)) return res.status(400).json({ message: 'Format email tidak valid' });
  const [rows] = await db.query('SELECT id, name, email FROM users WHERE LOWER(email)=?', [email]);
  const u = rows[0];
  if (!u) return res.status(404).json({ message: 'Alamat email tidak terdaftar di sistem' });

  const otp = String(crypto.randomInt(100000, 1000000));
  const tokenHash = hashToken(otp);
  await db.query('DELETE FROM password_resets WHERE email=?', [u.email]);
  await db.query(
    "INSERT INTO password_resets (email, token, expires_at) VALUES (?, ?, NOW() + INTERVAL '15 minutes')",
    [u.email, tokenHash]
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

  const tokenHash = hashToken(otp);
  const [resets] = await db.query(
    'SELECT * FROM password_resets WHERE LOWER(email)=? AND token=? AND used=0 AND expires_at > NOW() ORDER BY id DESC LIMIT 1',
    [email, tokenHash]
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

router.post('/logout', auth, async (req, res) => {
  await db.query('UPDATE user_sessions SET revoked=1 WHERE jti=? AND user_id=?', [req.sessionJti, req.user.id]);
  res.json({ message: 'Berhasil keluar' });
});

router.post('/logout-all', auth, async (req, res) => {
  await db.query('UPDATE user_sessions SET revoked=1 WHERE user_id=? AND revoked=0', [req.user.id]);
  await logActivity(req.user.id, 'logout_all', 'user_sessions', req.user.id);
  res.json({ message: 'Semua sesi di semua perangkat telah diakhiri' });
});

router.get('/sessions', auth, async (req, res) => {
  const [rows] = await db.query(
    'SELECT id,ip_address,device,expires_at,created_at,(jti=?) AS is_current FROM user_sessions WHERE user_id=? AND revoked=0 AND expires_at > NOW() ORDER BY id DESC',
    [req.sessionJti, req.user.id]
  );
  res.json(rows);
});

// Riwayat masuk: pengguna melihat akun sendiri, Super Admin bisa melihat semua pengguna
router.get('/login-history', auth, async (req, res) => {
  if (req.query.all === '1' && req.user.role === 'super_admin') {
    const [rows] = await db.query(
      `SELECT lh.*, u.name user_name, u.role user_role
       FROM login_history lh LEFT JOIN users u ON u.id=lh.user_id
       ORDER BY lh.id DESC LIMIT 100`
    );
    return res.json(rows);
  }
  const [rows] = await db.query(
    `SELECT * FROM login_history
     WHERE user_id=? OR LOWER(email)=LOWER(?)
     ORDER BY id DESC LIMIT 50`,
    [req.user.id, req.user.email]
  );
  res.json(rows);
});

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
    if (req.body.two_factor_enabled !== undefined) {
      fields.push('two_factor_enabled=?');
      vals.push(String(req.body.two_factor_enabled) === '1' || req.body.two_factor_enabled === true ? 1 : 0);
    }
    if (req.file) { fields.push('photo=?'); vals.push(req.file.filename); removeFile(u.photo); }
    if (fields.length) await db.query(`UPDATE users SET ${fields.join(',')} WHERE id=?`, [...vals, u.id]);
    const [out] = await db.query('SELECT id,name,email,phone,role,status,photo,two_factor_enabled FROM users WHERE id=?', [u.id]);
    res.json({ message: 'Profil berhasil diperbarui', user: out[0] });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

module.exports = router;
