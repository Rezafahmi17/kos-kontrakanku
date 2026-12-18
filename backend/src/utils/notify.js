const db = require('../config/db');
const nodemailer = require('nodemailer');

async function notify(userId, title, body = null, link = null) {
  try {
    await db.query('INSERT INTO notifications (user_id,title,body,link) VALUES (?,?,?,?)', [userId, title, body, link]);
  } catch (e) {
    console.error('notify error', e.message);
  }
}

async function logActivity(userId, action, targetTable = null, targetId = null) {
  try {
    await db.query(
      'INSERT INTO activity_logs (user_id,action,target_table,target_id) VALUES (?,?,?,?)',
      [userId || null, action, targetTable, targetId ? Number(targetId) : null]
    );
  } catch (e) {
    console.error('logActivity error', e.message);
  }
}

let transporter = null;
function getTransporter() {
  if (transporter || !process.env.SMTP_HOST) return transporter;
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return transporter;
}

async function sendMail({ to, subject, text }) {
  const t = getTransporter();
  if (!t) {
    console.log(`\n[EMAIL (SMTP belum diatur, hanya dicetak)]\nKe: ${to}\nSubjek: ${subject}\n${text}\n`);
    return false;
  }
  try {
    await t.sendMail({ from: process.env.SMTP_FROM, to, subject, text });
    return true;
  } catch (e) {
    console.error('Gagal kirim email:', e.message);
    return false;
  }
}

module.exports = { notify, logActivity, sendMail };
