const router = require('express').Router();
const db = require('../config/db');
const { auth, role } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { notify, sendMail } = require('../utils/notify');

// ---------- CHAT customer <-> admin tenan (per properti) ----------
router.get('/chat/conversations', auth, async (req, res) => {
  const u = req.user;
  if (u.role === 'customer') {
    const [rows] = await db.query(
      `SELECT p.id property_id, p.name property_name, t.name other_name, t.photo other_photo, CAST(? AS INTEGER) AS customer_id,
        (SELECT body FROM messages WHERE property_id=p.id AND customer_id=? ORDER BY id DESC LIMIT 1) last_message,
        (SELECT created_at FROM messages WHERE property_id=p.id AND customer_id=? ORDER BY id DESC LIMIT 1) last_at,
        (SELECT COUNT(*) FROM messages WHERE property_id=p.id AND customer_id=? AND sender_id<>? AND is_read=0) unread
       FROM properties p JOIN users t ON t.id=p.tenant_id
       WHERE EXISTS (SELECT 1 FROM messages m WHERE m.property_id=p.id AND m.customer_id=?)
       ORDER BY last_at DESC NULLS LAST`, [u.id, u.id, u.id, u.id, u.id, u.id]);
    return res.json(rows);
  }
  if (u.role === 'tenant') {
    const [rows] = await db.query(
      `SELECT p.id property_id, p.name property_name, c.id customer_id, c.name other_name, c.photo other_photo,
        (SELECT body FROM messages WHERE property_id=p.id AND customer_id=c.id ORDER BY id DESC LIMIT 1) last_message,
        (SELECT created_at FROM messages WHERE property_id=p.id AND customer_id=c.id ORDER BY id DESC LIMIT 1) last_at,
        (SELECT COUNT(*) FROM messages WHERE property_id=p.id AND customer_id=c.id AND sender_id=c.id AND is_read=0) unread
       FROM properties p JOIN users c ON c.id IN (SELECT DISTINCT customer_id FROM messages WHERE property_id=p.id)
       WHERE p.tenant_id=? ORDER BY last_at DESC NULLS LAST`, [u.id]);
    return res.json(rows);
  }
  res.json([]);
});

async function threadAccess(req, res) {
  const { propertyId, customerId } = req.params;
  const [rows] = await db.query('SELECT p.*, t.name tenant_name FROM properties p JOIN users t ON t.id=p.tenant_id WHERE p.id=?', [propertyId]);
  const p = rows[0];
  if (!p) { res.status(404).json({ message: 'Properti tidak ditemukan' }); return null; }
  const ok = (req.user.role === 'customer' && req.user.id === Number(customerId)) || (req.user.role === 'tenant' && p.tenant_id === req.user.id);
  if (!ok) { res.status(403).json({ message: 'Tidak punya akses' }); return null; }
  return p;
}

router.get('/chat/:propertyId/:customerId', auth, async (req, res) => {
  const p = await threadAccess(req, res);
  if (!p) return;
  const { propertyId, customerId } = req.params;
  await db.query('UPDATE messages SET is_read=1 WHERE property_id=? AND customer_id=? AND sender_id<>?', [propertyId, customerId, req.user.id]);
  const [msgs] = await db.query('SELECT * FROM messages WHERE property_id=? AND customer_id=? ORDER BY id', [propertyId, customerId]);
  const [cust] = await db.query('SELECT name FROM users WHERE id=?', [customerId]);
  res.json({ property: { id: p.id, name: p.name, whatsapp: p.whatsapp, tenant_name: p.tenant_name }, customer_name: cust[0]?.name, messages: msgs });
});

router.post('/chat/:propertyId/:customerId', auth, async (req, res) => {
  const p = await threadAccess(req, res);
  if (!p) return;
  const body = (req.body.body || '').trim();
  if (!body) return res.status(400).json({ message: 'Pesan kosong' });
  const { propertyId, customerId } = req.params;
  await db.query('INSERT INTO messages (property_id,customer_id,sender_id,body) VALUES (?,?,?,?)', [propertyId, customerId, req.user.id, body]);
  const to = req.user.role === 'customer' ? p.tenant_id : Number(customerId);
  await notify(to, `Pesan baru dari ${req.user.name}`, body.slice(0, 80), `/chat?property=${propertyId}&customer=${customerId}`);
  res.status(201).json({ message: 'Terkirim' });
});

// ---------- PENGADUAN FASILITAS (khusus penyewa aktif / tenan) ----------

router.get('/customer/active-rentals', auth, role('customer'), async (req, res) => {
  const [rows] = await db.query(
    `SELECT b.id booking_id, b.property_id, b.room_id, p.name property_name, p.address property_address,
      r.name room_name, r.price, b.start_date, b.end_date, p.whatsapp
     FROM bookings b
     JOIN properties p ON p.id=b.property_id
     JOIN rooms r ON r.id=b.room_id
     WHERE b.customer_id=? AND b.status='approved'
     ORDER BY b.id DESC`, [req.user.id]
  );
  res.json(rows);
});

router.post('/complaints', auth, upload.single('photo'), async (req, res) => {
  const { property_id, room_id, facility, description } = req.body;
  if (!property_id || !facility || !description) {
    return res.status(400).json({ message: 'Properti, fasilitas, dan deskripsi wajib diisi' });
  }

  // Verifikasi apakah customer memiliki sewa aktif di properti ini
  if (req.user.role === 'customer') {
    const [bookings] = await db.query(
      "SELECT id, room_id FROM bookings WHERE property_id=? AND customer_id=? AND status='approved'",
      [property_id, req.user.id]
    );
    if (!bookings.length) {
      return res.status(403).json({
        message: 'Hanya penyewa yang telah disetujui / aktif tinggal di properti ini yang dapat mengajukan laporan kerusakan.'
      });
    }
  }

  const [rows] = await db.query('SELECT p.*, u.email tenant_email, u.name tenant_name FROM properties p JOIN users u ON u.id=p.tenant_id WHERE p.id=?', [property_id]);
  const p = rows[0];
  if (!p) return res.status(404).json({ message: 'Properti tidak ditemukan' });

  const reporter_name = req.user.name;
  const reporter_email = req.user.email;
  const customer_id = req.user.id;
  const final_room_id = room_id ? Number(room_id) : null;

  await db.query(
    'INSERT INTO complaints (property_id,customer_id,room_id,reporter_name,reporter_email,facility,description,photo) VALUES (?,?,?,?,?,?,?,?)',
    [property_id, customer_id, final_room_id, reporter_name, reporter_email, facility, description, req.file ? req.file.filename : null]
  );

  await notify(p.tenant_id, 'Pengaduan fasilitas rusak', `${facility} - ${p.name} (oleh ${reporter_name})`, '/pengaduan');
  sendMail({
    to: p.tenant_email,
    subject: `[Pengaduan] ${facility} rusak di ${p.name}`,
    text: `Halo ${p.tenant_name},\n\nAda pengaduan fasilitas rusak di ${p.name}.\n\nPelapor : ${reporter_name} (${reporter_email})\nFasilitas: ${facility}\nKeterangan: ${description}\n\nKelola pengaduan di dashboard SIMKOS.`,
  });
  res.status(201).json({ message: 'Pengaduan berhasil dikirim. Pengelola properti telah dinotifikasi.' });
});

router.get('/complaints', auth, async (req, res) => {
  if (req.user.role === 'tenant') {
    const [rows] = await db.query(
      `SELECT c.*, p.name property_name, r.name room_name
       FROM complaints c
       JOIN properties p ON p.id=c.property_id
       LEFT JOIN rooms r ON r.id=c.room_id
       WHERE p.tenant_id=?
       ORDER BY c.id DESC`, [req.user.id]);
    return res.json(rows);
  }
  if (req.user.role === 'customer') {
    const [rows] = await db.query(
      `SELECT c.*, p.name property_name, r.name room_name
       FROM complaints c
       JOIN properties p ON p.id=c.property_id
       LEFT JOIN rooms r ON r.id=c.room_id
       WHERE c.customer_id=? OR c.reporter_email=?
       ORDER BY c.id DESC`, [req.user.id, req.user.email]);
    return res.json(rows);
  }
  res.json([]);
});

router.put('/complaints/:id/status', auth, role('tenant'), async (req, res) => {
  const { status } = req.body;
  if (!['open', 'in_progress', 'resolved'].includes(status)) return res.status(400).json({ message: 'Status tidak valid' });
  const [complaints] = await db.query('SELECT c.*, p.name property_name FROM complaints c JOIN properties p ON p.id=c.property_id WHERE c.id=? AND p.tenant_id=?', [req.params.id, req.user.id]);
  if (!complaints.length) return res.status(404).json({ message: 'Pengaduan tidak ditemukan' });
  const c = complaints[0];
  await db.query('UPDATE complaints SET status=? WHERE id=?', [status, req.params.id]);
  if (c.customer_id) {
    const statusLabel = { open: 'Laporan Baru', in_progress: 'Sedang Ditangani', resolved: 'Selesai Diperbaiki' }[status];
    await notify(c.customer_id, 'Status Pengaduan Diperbarui', `Laporan ${c.facility} di ${c.property_name} kini: ${statusLabel}`, '/pengaduan');
  }
  res.json({ message: 'Status pengaduan diperbarui' });
});

// ---------- NOTIFIKASI ----------
router.get('/notifications', auth, async (req, res) => {
  const [rows] = await db.query('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50', [req.user.id]);
  const [c] = await db.query('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', [req.user.id]);
  const [m] = await db.query(
    `SELECT COUNT(*) c FROM messages m JOIN properties p ON p.id=m.property_id
     WHERE m.is_read=0 AND m.sender_id<>? AND (m.customer_id=? OR p.tenant_id=?)`, [req.user.id, req.user.id, req.user.id]);
  res.json({ items: rows, unread: c[0].c, unread_chat: m[0].c });
});

router.put('/notifications/read', auth, async (req, res) => {
  await db.query('UPDATE notifications SET is_read=1 WHERE user_id=?', [req.user.id]);
  res.json({ message: 'ok' });
});

module.exports = router;
