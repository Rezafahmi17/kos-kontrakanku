const router = require('express').Router();
const db = require('../config/db');
const { auth, role } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { notify, logActivity, sendMail } = require('../utils/notify');

router.use(auth);

const BOOKING_SQL = `SELECT b.*, r.name room_name, p.name property_name, p.type property_type, p.tenant_id, p.whatsapp,
  c.name customer_name, c.email customer_email, c.phone customer_phone,
  (SELECT COALESCE(SUM(amount),0) FROM payments WHERE booking_id=b.id AND status='paid') paid_total,
  (SELECT COUNT(*) FROM payments WHERE booking_id=b.id AND status='pending') pending_payments
  FROM bookings b JOIN rooms r ON r.id=b.room_id JOIN properties p ON p.id=b.property_id JOIN users c ON c.id=b.customer_id`;

// Customer memesan kamar / kontrakan
router.post('/bookings', role('customer'), async (req, res) => {
  const { room_id, start_date, duration_months, note } = req.body;
  const months = Number(duration_months || 1);
  if (!room_id || !start_date || !(months >= 1)) return res.status(400).json({ message: 'Kamar, tanggal mulai, dan durasi wajib diisi' });
  const [rooms] = await db.query('SELECT r.*, p.tenant_id, p.name pname FROM rooms r JOIN properties p ON p.id=r.property_id WHERE r.id=?', [room_id]);
  const room = rooms[0];
  if (!room) return res.status(404).json({ message: 'Kamar tidak ditemukan' });
  if (room.status !== 'available') return res.status(409).json({ message: 'Kamar sudah disewa' });
  const [dup] = await db.query("SELECT id FROM bookings WHERE room_id=? AND customer_id=? AND status='pending'", [room_id, req.user.id]);
  if (dup.length) return res.status(409).json({ message: 'Anda sudah memiliki pemesanan menunggu konfirmasi untuk kamar ini' });
  const code = 'BK' + Date.now().toString(36).toUpperCase();
  const total = Number(room.price) * months;
  const [ins] = await db.query(
    'INSERT INTO bookings (code,room_id,property_id,customer_id,start_date,end_date,duration_months,total,note) VALUES (?,?,?,?,?,?,?,?,?)',
    [code, room_id, room.property_id, req.user.id, start_date, new Date(new Date(start_date).setMonth(new Date(start_date).getMonth() + months)).toISOString().slice(0, 10), months, total, note || null]);
  await notify(room.tenant_id, 'Pemesanan baru', `${req.user.name} memesan ${room.name} - ${room.pname}`, '/pesanan');
  res.status(201).json({ message: 'Pemesanan terkirim, menunggu konfirmasi admin', id: ins.insertId, code });
});

router.get('/bookings', async (req, res) => {
  if (req.user.role === 'customer') {
    const [rows] = await db.queryAsRole(
      'customer',
      'SELECT * FROM v_owned_bookings WHERE owner_customer_id=? ORDER BY id DESC',
      [req.user.id]
    );
    return res.json(rows);
  }
  if (req.user.role === 'tenant') {
    const [rows] = await db.queryAsRole(
      'tenant',
      'SELECT * FROM v_owned_bookings WHERE owner_tenant_id=? OR tenant_manager_id=? ORDER BY id DESC',
      [req.user.id, req.user.id]
    );
    return res.json(rows);
  }
  const [rows] = await db.queryAsRole('super_admin', 'SELECT * FROM v_owned_bookings ORDER BY id DESC');
  res.json(rows);
});

// Fitur 18: Daftar properti terbatas menurut kepemilikan (tenan sendiri) atau tim bawahan (atasan/manager_id)
router.get('/team/properties', async (req, res) => {
  if (req.user.role === 'super_admin') {
    const [rows] = await db.queryAsRole('super_admin', 'SELECT * FROM v_team_properties ORDER BY id DESC');
    return res.json(rows);
  }
  if (req.user.role === 'tenant') {
    const [rows] = await db.queryAsRole(
      'tenant',
      'SELECT * FROM v_team_properties WHERE tenant_id=? OR manager_id=? ORDER BY id DESC',
      [req.user.id, req.user.id]
    );
    return res.json(rows);
  }
  return res.status(403).json({ message: 'Hanya pengelola atau atasan unit yang dapat melihat properti tim' });
});

// Konfirmasi (tenan) atau pembatalan (customer)
router.put('/bookings/:id/status', async (req, res) => {
  const { status } = req.body;
  const [rows] = await db.query(`${BOOKING_SQL} WHERE b.id=?`, [req.params.id]);
  const b = rows[0];
  if (!b) return res.status(404).json({ message: 'Pemesanan tidak ditemukan' });
  const isTenant = req.user.role === 'tenant' && b.tenant_id === req.user.id;
  const isCustomer = req.user.role === 'customer' && b.customer_id === req.user.id;
  if (!isTenant && !isCustomer) return res.status(403).json({ message: 'Tidak punya akses' });

  if (isCustomer) {
    if (status !== 'cancelled' || b.status !== 'pending') return res.status(400).json({ message: 'Hanya pemesanan menunggu yang dapat dibatalkan' });
  } else {
    const allowed = { pending: ['approved', 'rejected'], approved: ['completed', 'cancelled'] }[b.status] || [];
    if (!allowed.includes(status)) return res.status(400).json({ message: 'Perubahan status tidak valid' });
    if (status === 'approved') {
      const [r] = await db.query('SELECT status FROM rooms WHERE id=?', [b.room_id]);
      if (r[0].status !== 'available') return res.status(409).json({ message: 'Kamar sudah terisi pemesanan lain' });
    }
  }
  await db.query('UPDATE bookings SET status=? WHERE id=?', [status, b.id]);
  await logActivity(req.user.id, `booking_${status}`, 'bookings', b.id);
  if (status === 'approved') {
    await db.query("UPDATE rooms SET status='occupied' WHERE id=?", [b.room_id]);
    // tolak otomatis pemesanan pending lain untuk kamar yang sama
    const [others] = await db.query("SELECT id,customer_id FROM bookings WHERE room_id=? AND status='pending' AND id<>?", [b.room_id, b.id]);
    for (const o of others) {
      await db.query("UPDATE bookings SET status='rejected' WHERE id=?", [o.id]);
      await notify(o.customer_id, 'Pemesanan ditolak', 'Kamar sudah disewa oleh penyewa lain', '/pesanan');
    }
  }
  if (['completed', 'cancelled', 'rejected'].includes(status) && b.status === 'approved') {
    await db.query("UPDATE rooms SET status='available' WHERE id=?", [b.room_id]);
  }
  const label = { approved: 'dikonfirmasi', rejected: 'ditolak', cancelled: 'dibatalkan', completed: 'diselesaikan' }[status];
  if (isTenant) {
    await notify(b.customer_id, `Pemesanan ${label}`, `${b.room_name} - ${b.property_name} (${b.code})`, '/pesanan');
    sendMail({ to: b.customer_email, subject: `Pemesanan ${b.code} ${label}`, text: `Halo ${b.customer_name},\n\nPemesanan ${b.room_name} di ${b.property_name} telah ${label}.\n\nSIMKOS` });
  } else {
    await notify(b.tenant_id, 'Pemesanan dibatalkan', `${b.customer_name} membatalkan ${b.code}`, '/pesanan');
  }
  res.json({ message: `Pemesanan ${label}` });
});

// ---------- Transaksi / pembayaran ----------
const PAY_SQL = `SELECT pay.*, b.code, b.total booking_total, b.customer_id, r.name room_name, p.name property_name, p.tenant_id, c.name customer_name
  FROM payments pay JOIN bookings b ON b.id=pay.booking_id JOIN rooms r ON r.id=b.room_id
  JOIN properties p ON p.id=b.property_id JOIN users c ON c.id=b.customer_id`;

router.post('/bookings/:id/payments', role('customer'), upload.single('proof'), async (req, res) => {
  const [rows] = await db.query(`${BOOKING_SQL} WHERE b.id=? AND b.customer_id=?`, [req.params.id, req.user.id]);
  const b = rows[0];
  if (!b) return res.status(404).json({ message: 'Pemesanan tidak ditemukan' });
  if (b.status !== 'approved') return res.status(400).json({ message: 'Pembayaran hanya untuk pemesanan yang sudah dikonfirmasi' });
  const amount = Number(req.body.amount || b.total - b.paid_total);
  if (!(amount > 0)) return res.status(400).json({ message: 'Nominal tidak valid' });
  if (!req.file) return res.status(400).json({ message: 'Bukti pembayaran wajib diunggah' });
  await db.query('INSERT INTO payments (booking_id,amount,method,proof) VALUES (?,?,?,?)', [b.id, amount, req.body.method || 'Transfer Bank', req.file.filename]);
  await notify(b.tenant_id, 'Pembayaran baru', `${b.customer_name} mengirim bukti bayar ${b.code}`, '/transaksi');
  res.status(201).json({ message: 'Bukti pembayaran terkirim, menunggu verifikasi' });
});

router.get('/payments', async (req, res) => {
  if (req.user.role === 'customer') {
    const [rows] = await db.queryAsRole(
      'customer',
      'SELECT * FROM v_owned_payments WHERE owner_customer_id=? ORDER BY id DESC',
      [req.user.id]
    );
    return res.json(rows);
  }
  if (req.user.role === 'tenant') {
    const [rows] = await db.queryAsRole(
      'tenant',
      'SELECT * FROM v_owned_payments WHERE owner_tenant_id=? OR tenant_manager_id=? ORDER BY id DESC',
      [req.user.id, req.user.id]
    );
    return res.json(rows);
  }
  const [rows] = await db.queryAsRole('super_admin', 'SELECT * FROM v_owned_payments ORDER BY id DESC');
  res.json(rows);
});

router.put('/payments/:id/status', role('tenant'), async (req, res) => {
  const { status } = req.body;
  if (!['paid', 'rejected'].includes(status)) return res.status(400).json({ message: 'Status tidak valid' });
  const [rows] = await db.query(`${PAY_SQL} WHERE pay.id=? AND p.tenant_id=?`, [req.params.id, req.user.id]);
  if (!rows.length) return res.status(404).json({ message: 'Transaksi tidak ditemukan' });
  await db.query('UPDATE payments SET status=? WHERE id=?', [status, req.params.id]);
  await logActivity(req.user.id, `payment_${status}`, 'payments', req.params.id);
  await notify(rows[0].customer_id, status === 'paid' ? 'Pembayaran diterima' : 'Pembayaran ditolak', `${rows[0].code} - ${rows[0].room_name}`, '/transaksi');
  res.json({ message: status === 'paid' ? 'Pembayaran dikonfirmasi' : 'Pembayaran ditolak' });
});

module.exports = router;
