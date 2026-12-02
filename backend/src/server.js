require('dotenv').config();
require('express-async-errors');
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api', require('./routes/properties'));
app.use('/api', require('./routes/bookings'));
app.use('/api', require('./routes/misc'));

const db = require('./config/db');

app.use((req, res) => res.status(404).json({ message: 'Endpoint tidak ditemukan' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.code === 'ECONNREFUSED') {
    console.error(`[DB ERROR] Tidak dapat terhubung ke MySQL (${err.address}:${err.port}). Pastikan MySQL di XAMPP sudah dijalankan (Start).`);
    return res.status(503).json({
      message: `Database MySQL belum aktif di port ${err.port}. Buka XAMPP Control Panel lalu klik Start pada MySQL.`,
    });
  }
  console.error(err);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Ukuran file maksimal 5 MB' : err.message || 'Terjadi kesalahan server';
  const statusCode = err.status || (err.code && err.code.startsWith('ER_') ? 500 : 400);
  res.status(statusCode).json({ message: msg });
});

const port = process.env.PORT || 5000;
app.listen(port, '0.0.0.0', async () => {
  console.log(`SIMKOS API berjalan di http://localhost:${port}`);
  try {
    await db.query('SELECT 1');
    console.log(`Database MySQL terhubung (${process.env.DB_HOST || '127.0.0.1'}:${process.env.DB_PORT || 3306}/${process.env.DB_NAME || 'simkos'})`);
  } catch (e) {
    console.error(`[PERINGATAN] Gagal terhubung ke MySQL (${process.env.DB_HOST || '127.0.0.1'}:${process.env.DB_PORT || 3306}). Pastikan MySQL di XAMPP sudah klik Start.`);
  }
});
