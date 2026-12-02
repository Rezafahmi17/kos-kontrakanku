// Membuat database + tabel, super admin, dan data demo.
// Jalankan: npm run db:setup
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true,
  });
  const dbName = process.env.DB_NAME || 'simkos';
  let sql = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8').replace(/simkos/g, dbName);
  await conn.query(sql);
  await conn.query(`USE \`${dbName}\``);
  console.log('Tabel siap.');

  const hash = (p) => bcrypt.hashSync(p, 10);
  const [adm] = await conn.query("SELECT id FROM users WHERE role='super_admin' LIMIT 1");
  if (!adm.length) {
    await conn.query("INSERT INTO users (name,email,password,role,status) VALUES (?,?,?, 'super_admin','active')", [
      process.env.SUPERADMIN_NAME || 'Super Admin', process.env.SUPERADMIN_EMAIL || 'admin@simkos.com', hash(process.env.SUPERADMIN_PASSWORD || 'admin123')]);
    console.log('Super Admin dibuat:', process.env.SUPERADMIN_EMAIL || 'admin@simkos.com');
  }

  const [exist] = await conn.query('SELECT COUNT(*) c FROM properties');
  if (!exist[0].c && !process.argv.includes('--no-demo')) {
    const [t] = await conn.query("INSERT INTO users (name,email,password,phone,role,status) VALUES ('Bu Sari (Tenan Demo)','tenan@simkos.com',?,'081234567890','tenant','active')", [hash('tenan123')]);
    await conn.query("INSERT INTO users (name,email,password,phone,role,status) VALUES ('Budi Customer','customer@simkos.com',?,'081298765432','customer','active')", [hash('customer123')]);
    await conn.query("INSERT INTO users (name,email,password,phone,role,status) VALUES ('Tenan Baru (Menunggu)','tenanbaru@simkos.com',?,'081311112222','tenant','pending')", [hash('tenan123')]);
    const tid = t.insertId;
    const [p1] = await conn.query(
      "INSERT INTO properties (tenant_id,name,type,description,address,city,latitude,longitude,whatsapp,rules) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [tid, 'Kos Melati Putri', 'kos', 'Kos nyaman dan bersih dekat kampus, lingkungan aman 24 jam.', 'Jl. Melati No. 12, Sukun', 'Malang', -7.9797, 112.6304, '6281234567890', 'Khusus putri. Tamu dilarang menginap. Jam malam 22.00.']);
    const [p2] = await conn.query(
      "INSERT INTO properties (tenant_id,name,type,description,address,city,latitude,longitude,whatsapp,rules) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [tid, 'Kontrakan Griya Asri', 'kontrakan', 'Rumah kontrakan 2 kamar tidur, cocok untuk keluarga kecil.', 'Jl. Raya Asri Blok C No. 5', 'Malang', -7.9666, 112.6326, '6281234567890', 'Maksimal 5 penghuni. Dilarang membuka usaha berisik.']);
    for (const f of ['WiFi', 'AC', 'Kamar Mandi Dalam', 'Kasur & Lemari', 'Parkir Motor', 'Dapur Bersama']) await conn.query('INSERT INTO property_facilities (property_id,name) VALUES (?,?)', [p1.insertId, f]);
    for (const f of ['2 Kamar Tidur', 'Carport Mobil', 'Dapur', 'Air PDAM', 'Listrik 2200W']) await conn.query('INSERT INTO property_facilities (property_id,name) VALUES (?,?)', [p2.insertId, f]);
    for (const [n, pr, s] of [['Kamar A1', 1200000, '3x4 m'], ['Kamar A2', 1200000, '3x4 m'], ['Kamar B1', 1500000, '4x4 m']])
      await conn.query('INSERT INTO rooms (property_id,name,price,size) VALUES (?,?,?,?)', [p1.insertId, n, pr, s]);
    await conn.query('INSERT INTO rooms (property_id,name,price,size) VALUES (?,?,?,?)', [p2.insertId, 'Unit Rumah 1', 2500000, '6x9 m']);
    console.log('Data demo dibuat (tenan@simkos.com / tenan123, customer@simkos.com / customer123).');
  }
  await conn.end();
  console.log('Selesai.');
})().catch((e) => {
  console.error('Gagal setup database:', e.message);
  process.exit(1);
});
