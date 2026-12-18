const app = require('./app');
const db = require('./config/db');
const { startDbEventScheduler } = require('./utils/dbScheduler');

const port = process.env.PORT || 5000;
app.listen(port, '0.0.0.0', async () => {
  console.log(`SIMKOS API berjalan di http://localhost:${port}`);
  try {
    await db.rawQuery('SELECT 1');
    console.log('Database PostgreSQL (Neon) terhubung.');
    startDbEventScheduler();
  } catch (e) {
    console.error(`[PERINGATAN] Gagal terhubung ke PostgreSQL: ${e.message}`);
  }
});
