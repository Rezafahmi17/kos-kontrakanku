const db = require('../config/db');

let timerHandle = null;

/**
 * Fitur 68: Menjalankan event terjadwal rekap harian (sp_run_daily_recap) secara berkala.
 * Dapat dipanggil dengan interval singkat saat pengujian maupun interval harian di server.
 */
async function tickDailyRecapEvent(targetDate = null) {
  const [ev] = await db.query(
    "SELECT * FROM db_scheduled_events WHERE event_name = 'evt_daily_recap' AND is_active = TRUE LIMIT 1"
  );
  if (!ev.length) return { ran: false, reason: 'inactive' };
  const dateArg = targetDate || new Date().toISOString().slice(0, 10);
  await db.rawQuery('CALL sp_run_daily_recap($1::date)', [dateArg]);
  return { ran: true, recap_date: dateArg };
}

function startDbEventScheduler(intervalMs = 60 * 60 * 1000) {
  if (timerHandle) return timerHandle;
  timerHandle = setInterval(() => {
    tickDailyRecapEvent().catch((e) => console.error('dbScheduler error:', e.message));
  }, intervalMs);
  if (typeof timerHandle.unref === 'function') timerHandle.unref();
  return timerHandle;
}

function stopDbEventScheduler() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

module.exports = { tickDailyRecapEvent, startDbEventScheduler, stopDbEventScheduler };
