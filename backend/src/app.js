require('dotenv').config();
require('express-async-errors');
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const db = require('./config/db');
const { localDir } = require('./middleware/upload');

const app = express();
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
app.use('/api', require('./routes/properties'));
app.use('/api', require('./routes/bookings'));
app.use('/api', require('./routes/misc'));

app.use((req, res) => res.status(404).json({ message: 'Endpoint tidak ditemukan' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.code === 'ECONNREFUSED') {
    console.error(`[DB ERROR] Tidak dapat terhubung ke PostgreSQL (${err.address}:${err.port}). Periksa DATABASE_URL.`);
    return res.status(503).json({
      message: 'Database PostgreSQL tidak dapat dihubungi. Periksa konfigurasi DATABASE_URL (Neon).',
    });
  }
  console.error(err);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Ukuran file maksimal 4 MB' : err.message || 'Terjadi kesalahan server';
  const isPgError = typeof err.code === 'string' && /^[0-9A-Z]{5}$/.test(err.code);
  const statusCode = err.status || (isPgError ? 500 : 400);
  res.status(statusCode).json({ message: msg });
});

module.exports = app;
