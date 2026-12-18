require('dotenv').config();
require('express-async-errors');
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const db = require('./config/db');
const { localDir } = require('./middleware/upload');
const { logStructuredError } = require('./utils/securityAudit');

const app = express();
app.disable('x-powered-by');

// Fitur 141 & 145: Header keamanan HTTP & Content-Security-Policy (CSP)
app.use((req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'"
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Sajikan file unggahan dari PostgreSQL (permanen di Vercel + Neon) dengan fallback disk lokal
app.get('/uploads/:filename', async (req, res) => {
  const filename = path.basename(req.params.filename || '');
  if (!filename) return res.status(404).end();
  try {
    const result = await db.rawQuery(
      'SELECT mime_type, data FROM uploaded_files WHERE filename = $1 LIMIT 1',
      [filename]
    );
    if (result.rows.length) {
      res.setHeader('Content-Type', result.rows[0].mime_type);
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.send(result.rows[0].data);
    }
  } catch (e) {
    console.error('Upload fetch error:', e.message);
  }
  const localPath = path.join(localDir, filename);
  if (fs.existsSync(localPath)) {
    return res.sendFile(localPath);
  }
  return res.status(404).json({ message: 'File tidak ditemukan' });
});

app.get('/api/health', async (req, res) => {
  try {
    await db.rawQuery('SELECT 1');
    res.json({ status: 'ok', database: 'postgresql' });
  } catch (e) {
    res.status(503).json({ status: 'error', message: 'Database belum terhubung: ' + e.message });
  }
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/master', require('./routes/masterData'));
app.use('/api/invoices', require('./routes/invoices'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/audit', require('./routes/audit'));
app.use('/api/db-logic', require('./routes/dbLogic'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/security', require('./routes/security'));
app.use('/api/ux', require('./routes/ux'));
app.use('/api', require('./routes/integrations'));
app.use('/api', require('./routes/properties'));
app.use('/api', require('./routes/bookings'));
app.use('/api', require('./routes/misc'));

app.use((req, res) => res.status(404).json({ message: 'Endpoint tidak ditemukan' }));

// eslint-disable-next-line no-unused-vars
app.use(async (err, req, res, next) => {
  const isPgError = typeof err.code === 'string' && /^[0-9A-Z]{5}$/.test(err.code);
  const statusCode = err.code === 'ECONNREFUSED' ? 503 : err.status || (isPgError ? 500 : 400);
  const location = err.location || `${req.method} ${req.originalUrl || req.path}`;
  const errorId = await logStructuredError({
    severity: err.severity || (statusCode >= 500 ? 'error' : 'warning'),
    message: err.message || 'Terjadi kesalahan server',
    location,
    routePath: req.originalUrl || req.path,
    httpMethod: req.method,
    userId: req.user?.id || null,
    errorCode: err.code || String(statusCode),
    stackTrace: err.stack || null,
  });

  if (err.code === 'ECONNREFUSED') {
    console.error(`[DB ERROR] Tidak dapat terhubung ke PostgreSQL (${err.address}:${err.port}). Periksa DATABASE_URL.`);
    return res.status(503).json({
      message: 'Layanan basis data sedang mengalami gangguan sementara. Silakan coba lagi beberapa saat.',
      error_id: errorId,
    });
  }
  console.error(err);
  if (statusCode >= 500 || isPgError || err.isSimulatedTechnicalError) {
    return res.status(statusCode).json({
      message: 'Terjadi kendala pada sistem. Kejadian ini telah dicatat otomatis agar segera ditangani.',
      error_id: errorId,
    });
  }
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Ukuran file maksimal 4 MB' : err.message || 'Permintaan tidak dapat diproses';
  res.status(statusCode).json({ message: msg, error_id: errorId });
});

module.exports = app;
