const router = require('express').Router();
const db = require('../config/db');
const { auth, role } = require('../middleware/auth');
const { upload, removeFile } = require('../middleware/upload');
const { notify } = require('../utils/notify');

const SUMMARY_SQL = `SELECT p.*, u.name tenant_name,
  COALESCE(NULLIF(p.whatsapp, ''), u.phone) whatsapp,
  (SELECT path FROM property_photos WHERE property_id=p.id ORDER BY id LIMIT 1) cover,
  (SELECT MIN(price) FROM rooms WHERE property_id=p.id) min_price,
  (SELECT COUNT(*) FROM rooms WHERE property_id=p.id) total_rooms,
  (SELECT COUNT(*) FROM rooms WHERE property_id=p.id AND status='available') available_rooms,
  (SELECT ROUND(AVG(rating)::numeric, 1) FROM reviews WHERE property_id=p.id) rating,
  (SELECT COUNT(*) FROM reviews WHERE property_id=p.id) review_count
  FROM properties p JOIN users u ON u.id=p.tenant_id`;

async function detail(id) {
  const [rows] = await db.query(`${SUMMARY_SQL} WHERE p.id=? AND p.deleted_at IS NULL`, [id]);
  if (!rows.length) return null;
  const p = rows[0];
  [p.photos] = await db.query('SELECT id,path FROM property_photos WHERE property_id=? ORDER BY id', [id]);
  [p.facilities] = await db.query('SELECT id,name FROM property_facilities WHERE property_id=? ORDER BY id', [id]);
  [p.rooms] = await db.query(
    `SELECT r.*, (SELECT b.end_date FROM bookings b WHERE b.room_id=r.id AND b.status='approved' ORDER BY b.id DESC LIMIT 1) occupied_until
     FROM rooms r WHERE r.property_id=? ORDER BY r.name`, [id]);
  [p.reviews] = await db.query(
    `SELECT rv.id,rv.rating,rv.comment,rv.created_at,u.name,u.photo FROM reviews rv JOIN users u ON u.id=rv.customer_id
     WHERE rv.property_id=? ORDER BY rv.id DESC`, [id]);
  return p;
}

const parseFacilities = (s) =>
  [...new Set(String(s || '').split(/[\n,]/).map((x) => x.trim()).filter(Boolean))];

async function setFacilities(pid, raw) {
  await db.query('DELETE FROM property_facilities WHERE property_id=?', [pid]);
  for (const f of parseFacilities(raw)) await db.query('INSERT INTO property_facilities (property_id,name) VALUES (?,?)', [pid, f]);
}

const num = (v) => (v === '' || v === undefined || v === null || isNaN(Number(v)) ? null : Number(v));

// ---------- PUBLIK (dashboard umum) ----------
router.get('/properties', async (req, res) => {
  const { q, type, city, min, max, available } = req.query;
  const where = ["u.status='active'", 'p.deleted_at IS NULL'], params = [];
  if (type === 'kos' || type === 'kontrakan') { where.push('p.type=?'); params.push(type); }
  if (city) { where.push('p.city ILIKE ?'); params.push(`%${city}%`); }
  if (q) { where.push('(p.name ILIKE ? OR p.address ILIKE ? OR p.city ILIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  let [rows] = await db.query(`${SUMMARY_SQL} WHERE ${where.join(' AND ')} ORDER BY p.created_at DESC`, params);
  if (min) rows = rows.filter((r) => r.min_price !== null && Number(r.min_price) >= Number(min));
  if (max) rows = rows.filter((r) => r.min_price !== null && Number(r.min_price) <= Number(max));
  if (available === '1') rows = rows.filter((r) => Number(r.available_rooms) > 0);
  res.json(rows);
});

router.get('/properties/:id', async (req, res) => {
  const p = await detail(req.params.id);
  if (!p) return res.status(404).json({ message: 'Properti tidak ditemukan' });
  res.json(p);
});

router.get('/cities', async (req, res) => {
  const [rows] = await db.query("SELECT DISTINCT city FROM properties WHERE city IS NOT NULL AND city<>'' ORDER BY city");
  res.json(rows.map((r) => r.city));
});

// Ulasan oleh customer yang pernah memesan
router.post('/properties/:id/reviews', auth, role('customer'), async (req, res) => {
  const { rating, comment } = req.body;
  const r = Number(rating);
  if (!(r >= 1 && r <= 5)) return res.status(400).json({ message: 'Rating harus 1-5' });
  const [b] = await db.query("SELECT id FROM bookings WHERE property_id=? AND customer_id=? AND status IN ('approved','completed') LIMIT 1", [req.params.id, req.user.id]);
  if (!b.length) return res.status(403).json({ message: 'Hanya penyewa yang dapat memberi ulasan' });
  await db.query(
    'INSERT INTO reviews (property_id,customer_id,rating,comment) VALUES (?,?,?,?) ON CONFLICT (property_id, customer_id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment',
    [req.params.id, req.user.id, r, comment || null]);
  res.json({ message: 'Terima kasih atas ulasan Anda' });
});

// ---------- TENAN ----------
const tenant = [auth, role('tenant')];

async function owned(req, res) {
  const [rows] = await db.query('SELECT * FROM properties WHERE id=? AND tenant_id=?', [req.params.id, req.user.id]);
  if (!rows.length) { res.status(404).json({ message: 'Properti tidak ditemukan' }); return null; }
  return rows[0];
}

router.get('/tenant/properties', ...tenant, async (req, res) => {
  const [rows] = await db.query(`${SUMMARY_SQL} WHERE p.tenant_id=? ORDER BY p.created_at DESC`, [req.user.id]);
  res.json(rows);
});

router.get('/tenant/properties/:id', ...tenant, async (req, res) => {
  if (!(await owned(req, res))) return;
  res.json(await detail(req.params.id));
});

router.post('/tenant/properties', ...tenant, upload.array('photos', 10), async (req, res) => {
  const b = req.body;
  if (!b.name || !b.type || !b.address) return res.status(400).json({ message: 'Nama, jenis, dan alamat wajib diisi' });
  const [ins] = await db.query(
    'INSERT INTO properties (tenant_id,name,type,description,address,city,latitude,longitude,whatsapp,rules) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [req.user.id, b.name, b.type, b.description || null, b.address, b.city || null, num(b.latitude), num(b.longitude), b.whatsapp || null, b.rules || null]);
  for (const f of req.files || []) await db.query('INSERT INTO property_photos (property_id,path) VALUES (?,?)', [ins.insertId, f.filename]);
  await setFacilities(ins.insertId, b.facilities);
  res.status(201).json({ message: 'Properti berhasil ditambahkan', id: ins.insertId });
});

router.put('/tenant/properties/:id', ...tenant, upload.array('photos', 10), async (req, res) => {
  if (!(await owned(req, res))) return;
  const b = req.body;
  await db.query(
    'UPDATE properties SET name=?,type=?,description=?,address=?,city=?,latitude=?,longitude=?,whatsapp=?,rules=? WHERE id=?',
    [b.name, b.type, b.description || null, b.address, b.city || null, num(b.latitude), num(b.longitude), b.whatsapp || null, b.rules || null, req.params.id]);
  for (const f of req.files || []) await db.query('INSERT INTO property_photos (property_id,path) VALUES (?,?)', [req.params.id, f.filename]);
  if (b.facilities !== undefined) await setFacilities(req.params.id, b.facilities);
  res.json({ message: 'Properti berhasil diperbarui' });
});

router.delete('/tenant/properties/:id', ...tenant, async (req, res) => {
  if (!(await owned(req, res))) return;
  const [ph] = await db.query('SELECT path FROM property_photos WHERE property_id=?', [req.params.id]);
  await db.query('DELETE FROM properties WHERE id=?', [req.params.id]);
  ph.forEach((x) => removeFile(x.path));
  res.json({ message: 'Properti dihapus' });
});

router.delete('/tenant/photos/:id', ...tenant, async (req, res) => {
  const [rows] = await db.query(
    'SELECT ph.* FROM property_photos ph JOIN properties p ON p.id=ph.property_id WHERE ph.id=? AND p.tenant_id=?', [req.params.id, req.user.id]);
  if (!rows.length) return res.status(404).json({ message: 'Foto tidak ditemukan' });
  await db.query('DELETE FROM property_photos WHERE id=?', [req.params.id]);
  removeFile(rows[0].path);
  res.json({ message: 'Foto dihapus' });
});

// Kamar / unit
router.post('/tenant/properties/:id/rooms', ...tenant, async (req, res) => {
  if (!(await owned(req, res))) return;
  const { name, price, size, description } = req.body;
  if (!name || num(price) === null) return res.status(400).json({ message: 'Nama dan harga wajib diisi' });
  await db.query('INSERT INTO rooms (property_id,name,price,size,description) VALUES (?,?,?,?,?)', [req.params.id, name, price, size || null, description || null]);
  res.status(201).json({ message: 'Kamar/unit ditambahkan' });
});

async function ownedRoom(req, res) {
  const [rows] = await db.query('SELECT r.* FROM rooms r JOIN properties p ON p.id=r.property_id WHERE r.id=? AND p.tenant_id=?', [req.params.id, req.user.id]);
  if (!rows.length) { res.status(404).json({ message: 'Kamar tidak ditemukan' }); return null; }
  return rows[0];
}

router.put('/tenant/rooms/:id', ...tenant, async (req, res) => {
  const r = await ownedRoom(req, res);
  if (!r) return;
  const b = req.body;
  await db.query('UPDATE rooms SET name=?,price=?,size=?,description=?,status=? WHERE id=?', [
    b.name ?? r.name, b.price ?? r.price, b.size ?? r.size, b.description ?? r.description,
    ['available', 'occupied'].includes(b.status) ? b.status : r.status, r.id]);
  res.json({ message: 'Kamar diperbarui' });
});

router.delete('/tenant/rooms/:id', ...tenant, async (req, res) => {
  if (!(await ownedRoom(req, res))) return;
  await db.query('DELETE FROM rooms WHERE id=?', [req.params.id]);
  res.json({ message: 'Kamar dihapus' });
});

// Pantau kamar/rumah yang sudah disewa dan yang masih kosong
router.get('/tenant/monitoring', ...tenant, async (req, res) => {
  const [rows] = await db.query(
    `SELECT r.id,r.name,r.price,r.status,p.id property_id,p.name property_name,p.type,
      (SELECT u.name FROM bookings b JOIN users u ON u.id=b.customer_id WHERE b.room_id=r.id AND b.status='approved' ORDER BY b.id DESC LIMIT 1) occupant,
      (SELECT b.end_date FROM bookings b WHERE b.room_id=r.id AND b.status='approved' ORDER BY b.id DESC LIMIT 1) occupied_until
     FROM rooms r JOIN properties p ON p.id=r.property_id WHERE p.tenant_id=? ORDER BY p.name,r.name`, [req.user.id]);
  res.json(rows);
});

router.get('/tenant/stats', ...tenant, async (req, res) => {
  const id = req.user.id;
  const one = async (sql) => (await db.query(sql, [id]))[0][0].c;
  const [monthly] = await db.query(
    `SELECT TO_CHAR(pay.created_at, 'YYYY-MM') AS bulan, SUM(pay.amount) AS total FROM payments pay
     JOIN bookings b ON b.id=pay.booking_id JOIN properties p ON p.id=b.property_id
     WHERE p.tenant_id=? AND pay.status='paid' GROUP BY bulan ORDER BY bulan DESC LIMIT 6`, [id]);
  res.json({
    properties: await one('SELECT COUNT(*) c FROM properties WHERE tenant_id=?'),
    rooms: await one('SELECT COUNT(*) c FROM rooms r JOIN properties p ON p.id=r.property_id WHERE p.tenant_id=?'),
    occupied: await one("SELECT COUNT(*) c FROM rooms r JOIN properties p ON p.id=r.property_id WHERE p.tenant_id=? AND r.status='occupied'"),
    available: await one("SELECT COUNT(*) c FROM rooms r JOIN properties p ON p.id=r.property_id WHERE p.tenant_id=? AND r.status='available'"),
    pending_bookings: await one("SELECT COUNT(*) c FROM bookings b JOIN properties p ON p.id=b.property_id WHERE p.tenant_id=? AND b.status='pending'"),
    open_complaints: await one("SELECT COUNT(*) c FROM complaints c JOIN properties p ON p.id=c.property_id WHERE p.tenant_id=? AND c.status<>'resolved'"),
    revenue: await one("SELECT COALESCE(SUM(pay.amount),0) c FROM payments pay JOIN bookings b ON b.id=pay.booking_id JOIN properties p ON p.id=b.property_id WHERE p.tenant_id=? AND pay.status='paid'"),
    monthly: monthly.reverse(),
  });
});

module.exports = router;
