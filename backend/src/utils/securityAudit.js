const crypto = require('crypto');
const db = require('../config/db');
const { notify, sendMail } = require('./notify');

// Fitur 56: Catat aktivitas pengguna lengkap dengan halaman, metode, IP, dan waktu
async function logActivityEvent({
  userId = null,
  action,
  targetTable = null,
  targetId = null,
  pagePath = null,
  httpMethod = null,
  ipAddress = null,
  meta = null,
}) {
  try {
    await db.query(
      `INSERT INTO activity_logs (user_id, action, target_table, target_id, page_path, http_method, ip_address, meta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb)`,
      [
        userId || null,
        String(action || 'unknown').slice(0, 255),
        targetTable || null,
        targetId ? Number(targetId) : null,
        pagePath ? String(pagePath).slice(0, 200) : null,
        httpMethod ? String(httpMethod).slice(0, 12) : null,
        ipAddress ? String(ipAddress).slice(0, 64) : null,
        meta ? JSON.stringify(meta) : null,
      ]
    );
  } catch (e) {
    console.error('logActivityEvent error:', e.message);
  }
}

// Fitur 57: Catat kesalahan terstruktur (tingkat keparahan, lokasi, pesan, waktu)
async function logStructuredError({
  severity = 'error',
  message,
  location = 'server',
  routePath = null,
  httpMethod = null,
  userId = null,
  errorCode = null,
  stackTrace = null,
}) {
  const safeSev = ['info', 'warning', 'error', 'critical'].includes(severity) ? severity : 'error';
  try {
    const [ins] = await db.query(
      `INSERT INTO error_logs (severity, message, location, route_path, http_method, user_id, error_code, stack_trace)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [
        safeSev,
        String(message || 'Unknown error').slice(0, 2000),
        String(location || 'server').slice(0, 255),
        routePath ? String(routePath).slice(0, 200) : null,
        httpMethod ? String(httpMethod).slice(0, 12) : null,
        userId || null,
        errorCode ? String(errorCode).slice(0, 60) : null,
        stackTrace ? String(stackTrace).slice(0, 4000) : null,
      ]
    );
    const errId = ins.insertId;

    // Fitur 167: Galat berat (error/critical) memicu pemberitahuan ke pengelola (super_admin) tanpa membocorkan rahasia
    if (safeSev === 'error' || safeSev === 'critical') {
      const safeLoc = sanitizeSecurityText(location || 'server').slice(0, 120);
      const safeSummary = sanitizeSecurityText(message || 'Terjadi galat sistem').slice(0, 220);
      const [admins] = await db.query("SELECT id, email, name FROM users WHERE role = 'super_admin' AND status = 'active' LIMIT 5");
      for (const adm of admins) {
        await notify(
          adm.id,
          `[Peringatan Galat #${errId}] ${safeSev.toUpperCase()} di ${safeLoc}`,
          `Ringkasan: ${safeSummary}. Buka /admin/audit untuk memeriksa rincian log #${errId}.`,
          '/admin/audit'
        );
      }
    }
    return errId;
  } catch (e) {
    console.error('logStructuredError fallback:', e.message);
    return null;
  }
}

// Fitur 62: Catat keputusan persetujuan/penolakan/pembatalan yang tidak bisa diubah
async function recordDecision({ orgId = 1, docType, docId, decision, actorId, reason }) {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    const err = new Error('Alasan keputusan wajib diisi');
    err.status = 400;
    throw err;
  }
  const [ins] = await db.query(
    `INSERT INTO decision_logs (org_id, doc_type, doc_id, decision, actor_id, reason)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
    [Number(orgId || 1), String(docType), String(docId), String(decision), Number(actorId), cleanReason]
  );
  return ins.rows[0];
}

// Fitur 108: Pemberitahuan keamanan (dijamin tidak memuat kata sandi atau token)
function sanitizeSecurityText(text) {
  return String(text || '')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, '[REDACTED]')
    .replace(/(password|sandi|token|jwt|secret)\s*[:=]\s*\S+/gi, '$1: [REDACTED]');
}

async function sendSecurityNotice({ userId, eventType, title, message, ipAddress = null, userAgent = null }) {
  const safeTitle = sanitizeSecurityText(title).slice(0, 180);
  const safeMsg = sanitizeSecurityText(message).slice(0, 1000);
  const [ins] = await db.query(
    `INSERT INTO security_notices (user_id, event_type, title, message, ip_address, user_agent)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
    [
      Number(userId),
      eventType,
      safeTitle,
      safeMsg,
      ipAddress ? String(ipAddress).slice(0, 64) : null,
      userAgent ? String(userAgent).slice(0, 255) : null,
    ]
  );

  await notify(userId, safeTitle, safeMsg, '/profil');

  const [uRows] = await db.query('SELECT email, name FROM users WHERE id = ? LIMIT 1', [userId]);
  if (uRows.length && uRows[0].email) {
    await sendMail({
      to: uRows[0].email,
      subject: `[Keamanan SIMKOS] ${safeTitle}`,
      text: `Halo ${uRows[0].name},\n\n${safeMsg}\n\nJika bukan Anda yang melakukan aktivitas ini, segera ubah kata sandi dan cabut sesi aktif di halaman Profil SIMKOS.`,
    });
  }
  return ins.rows[0];
}

// Fitur 60: Deteksi aktivitas mencurigakan (brute-force login & penghapusan massal)
async function detectSuspiciousActivities({ loginThreshold = 5, deleteThreshold = 5, windowMinutes = 15 } = {}) {
  const createdAlerts = [];

  // Aturan 1: Gagal login berulang dalam jendela waktu singkat
  const [bruteRows] = await db.query(
    `SELECT COALESCE(ip_address, 'unknown') AS ip_address,
            MAX(user_id) AS user_id,
            COUNT(*)::int AS fail_count
     FROM login_history
     WHERE result = 'failed'
       AND created_at >= NOW() - make_interval(mins => ?)
     GROUP BY COALESCE(ip_address, 'unknown')
     HAVING COUNT(*) >= ?`,
    [windowMinutes, loginThreshold]
  );

  for (const r of bruteRows) {
    const [exists] = await db.query(
      `SELECT id FROM security_alerts
       WHERE rule_code = 'BRUTE_FORCE_LOGIN'
         AND COALESCE(ip_address, 'unknown') = ?
         AND created_at >= NOW() - make_interval(mins => ?)
       LIMIT 1`,
      [r.ip_address, windowMinutes]
    );
    if (!exists.length) {
      const summary = `Terdeteksi ${r.fail_count} kali gagal login dari IP ${r.ip_address} dalam ${windowMinutes} menit`;
      const [ins] = await db.query(
        `INSERT INTO security_alerts (rule_code, severity, user_id, ip_address, summary, details_json)
         VALUES ('BRUTE_FORCE_LOGIN', 'high', ?, ?, ?, ?::jsonb) RETURNING *`,
        [r.user_id || null, r.ip_address, summary, JSON.stringify({ fail_count: r.fail_count, window_minutes: windowMinutes })]
      );
      createdAlerts.push(ins.rows[0]);
    }
  }

  // Aturan 2: Penghapusan massal oleh pengguna dalam jendela waktu singkat
  const [massDelRows] = await db.query(
    `SELECT actor_id, COUNT(*)::int AS del_count
     FROM audit_logs
     WHERE action = 'DELETE'
       AND actor_id IS NOT NULL
       AND created_at >= NOW() - make_interval(mins => ?)
     GROUP BY actor_id
     HAVING COUNT(*) >= ?`,
    [windowMinutes, deleteThreshold]
  );

  for (const r of massDelRows) {
    const [exists] = await db.query(
      `SELECT id FROM security_alerts
       WHERE rule_code = 'MASS_DELETE'
         AND user_id = ?
         AND created_at >= NOW() - make_interval(mins => ?)
       LIMIT 1`,
      [r.actor_id, windowMinutes]
    );
    if (!exists.length) {
      const summary = `Terdeteksi penghapusan massal (${r.del_count} kali DELETE) oleh pengguna #${r.actor_id} dalam ${windowMinutes} menit`;
      const [ins] = await db.query(
        `INSERT INTO security_alerts (rule_code, severity, user_id, ip_address, summary, details_json)
         VALUES ('MASS_DELETE', 'critical', ?, NULL, ?, ?::jsonb) RETURNING *`,
        [r.actor_id, summary, JSON.stringify({ delete_count: r.del_count, window_minutes: windowMinutes })]
      );
      createdAlerts.push(ins.rows[0]);
    }
  }

  return createdAlerts;
}

// Fitur 109: Verifikasi rantai hash SHA-256 pada tabel audit_logs
async function verifyAuditHashChain() {
  const [archTail] = await db.query('SELECT row_hash FROM audit_logs_archive ORDER BY id DESC LIMIT 1');
  const expectedGenesis = archTail.length ? archTail[0].row_hash : 'GENESIS';

  const [rows] = await db.query(
    `SELECT id, table_name, record_id, action,
            old_values::text AS old_text,
            new_values::text AS new_text,
            prev_hash, row_hash
     FROM audit_logs
     ORDER BY id ASC`
  );

  let expectedPrev = expectedGenesis;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.prev_hash !== expectedPrev) {
      return {
        valid: false,
        checked_count: i + 1,
        total_rows: rows.length,
        broken_id: r.id,
        broken_reason: `Rantai prev_hash putus pada baris #${r.id} (tercatat ${r.prev_hash.slice(0, 12)}..., seharusnya ${expectedPrev.slice(0, 12)}...)`,
      };
    }
    const rawStr = `${r.prev_hash}|${r.table_name}|${r.record_id ?? ''}|${r.action}|${r.old_text ?? ''}|${r.new_text ?? ''}`;
    const recomputed = crypto.createHash('sha256').update(rawStr, 'utf8').digest('hex');
    if (recomputed !== r.row_hash) {
      return {
        valid: false,
        checked_count: i + 1,
        total_rows: rows.length,
        broken_id: r.id,
        broken_reason: `Isi baris #${r.id} tidak cocok dengan hash SHA-256 tersimpan (terindikasi perubahan tidak sah)`,
      };
    }
    expectedPrev = r.row_hash;
  }

  return {
    valid: true,
    checked_count: rows.length,
    total_rows: rows.length,
    broken_id: null,
    broken_reason: null,
  };
}

module.exports = {
  logActivityEvent,
  logStructuredError,
  recordDecision,
  sendSecurityNotice,
  detectSuspiciousActivities,
  verifyAuditHashChain,
};
