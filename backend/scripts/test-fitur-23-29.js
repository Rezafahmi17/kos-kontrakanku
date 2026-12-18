/**
 * Uji penerimaan Fitur 23 (PK setiap tabel), Fitur 24 (generate Kamus Data lengkap dari Neon),
 * Fitur 25 (uji skrip migrasi bernomor 001..004 dari skema kosong), Fitur 26 (FK + ON DELETE/ON UPDATE),
 * Fitur 27 (constraint lanjutan CHECK/UNIQUE/DEFAULT), dan Fitur 29 (tabel acuan menggantikan teks bebas).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const db = require('../src/config/db');
const { runMigrations } = require('./migrate');

const COL_DESC = {
  id: ['Kunci utama unik baris data', '1'],
  org_id: ['Kunci asing merujuk ke organisasi (multi-organisasi)', '1'],
  code: ['Kode unik entitas/acuan', 'kos / BK2026A'],
  name: ['Nama lengkap entitas', 'Kos Melati Indah'],
  email: ['Alamat email unik pengguna', 'budi@example.com'],
  password: ['Hash bcrypt satu arah kata sandi (dengan salt)', '$2a$10$...'],
  phone: ['Nomor telepon atau WhatsApp', '081234567890'],
  role: ['Peran dasar pengguna (super_admin, tenant, customer)', 'customer'],
  status: ['Status aktif entitas (terjaga CHECK/FK acuan)', 'active / pending'],
  photo: ['Nama berkas foto yang tersimpan di uploaded_files', '1735001-foto.jpg'],
  identity_doc: ['Berkas kartu identitas (KTP/SIM) pendaftar tenan', 'ktp-123.jpg'],
  agreement_pdf: ['Berkas surat perjanjian PDF pendaftar tenan', 'perjanjian-123.pdf'],
  two_factor_enabled: ['Penanda aktif tidaknya verifikasi dua langkah (1/0)', '1'],
  has_password: ['Penanda apakah akun sudah mengatur kata sandi lokal (1/0)', '1'],
  manager_id: ['Kunci asing merujuk ke atasan/koordinator unit kerja', '2'],
  unit_name: ['Nama unit kerja atau wilayah pengelolaan', 'Unit Utara'],
  failed_attempts: ['Jumlah percobaan masuk gagal berturut-turut', '0'],
  locked_until: ['Batas waktu penguncian akun sementara', '2026-12-18T10:30:00Z'],
  created_at: ['Waktu pencatatan baris data dibuat', '2026-12-18T09:00:00Z'],
  applied_at: ['Waktu versi migrasi SQL diterapkan', '2026-12-18T09:00:00Z'],
  version: ['Nama berkas versi migrasi SQL', '001_initial_core_schema.sql'],
  user_id: ['Kunci asing merujuk ke pengguna (users.id)', '3'],
  target_user_id: ['Kunci asing merujuk ke pengguna yang menjadi objek aksi', '4'],
  actor_id: ['Kunci asing merujuk ke pelaku aksi (admin/pengguna)', '1'],
  requester_id: ['Kunci asing pengaju perubahan hak sensitif', '1'],
  approver_id: ['Kunci asing penyetuju (wajib berbeda dari pengaju)', '2'],
  reviewer_id: ['Kunci asing peninjau hak akses berkala', '1'],
  tenant_id: ['Kunci asing pemilik/pengelola properti (users.id)', '2'],
  customer_id: ['Kunci asing penyewa (users.id)', '3'],
  sender_id: ['Kunci asing pengirim pesan chat (users.id)', '3'],
  created_by: ['Kunci asing pembuat dokumen penting (users.id)', '1'],
  approved_by: ['Kunci asing penyetuju (wajib berbeda dari pembuat)', '2'],
  property_id: ['Kunci asing merujuk ke properti (properties.id)', '1'],
  room_id: ['Kunci asing merujuk ke kamar (rooms.id)', '5'],
  booking_id: ['Kunci asing merujuk ke pemesanan (bookings.id)', '10'],
  role_id: ['Kunci asing merujuk ke peran (roles.id)', '2'],
  parent_role_id: ['Kunci asing peran induk untuk pewarisan hak (CTE rekursif)', '1'],
  permission_id: ['Kunci asing merujuk ke izin (permissions.id)', '4'],
  revoked_role_id: ['Kunci asing peran yang dicabut saat tinjauan berkala', '2'],
  type: ['Kategori properti merujuk ke ref_property_types.code', 'kos'],
  price: ['Harga sewa kamar per bulan (CHECK >= 0)', '1500000.00'],
  total: ['Total biaya sewa tersimpan saat transaksi (CHECK >= 0)', '4500000.00'],
  amount: ['Nominal pembayaran atau nilai dokumen', '1500000.00'],
  duration_months: ['Durasi sewa dalam bulan (CHECK >= 1)', '3'],
  start_date: ['Tanggal mulai menempati kamar', '2026-01-01'],
  end_date: ['Tanggal selesai masa sewa (CHECK >= start_date)', '2026-04-01'],
  method: ['Metode pembayaran merujuk ke ref_payment_methods.code', 'Transfer Bank'],
  proof: ['Nama berkas bukti transfer pembayaran', 'bukti-101.jpg'],
  rating: ['Nilai ulasan penyewa rentang 1 sampai 5', '5'],
  comment: ['Komentar ulasan penyewa', 'Bersih dan nyaman'],
  token: ['Hash SHA-256 token reset kata sandi sekali pakai', '9f86d08188...'],
  token_hash: ['Hash SHA-256 token masuk tanpa sandi sekali pakai', 'a665a45920...'],
  code_hash: ['Hash SHA-256 kode OTP 6 digit verifikasi 2 langkah', '5e884898da...'],
  merge_token_hash: ['Hash SHA-256 token konfirmasi penggabungan akun sosial', 'e3b0c44298...'],
  challenge_id: ['ID unik sesi tantangan 2FA', '550e8400-e29b-...'],
  jti: ['ID unik token sesi JWT (tersimpan di user_sessions)', 'c9bf9e57-1685-...'],
  expires_at: ['Waktu kedaluwarsa token, sesi, atau hak sementara', '2026-12-25T09:00:00Z'],
  used: ['Penanda sekali pakai (0=belum, 1=sudah dipakai)', '0'],
  revoked: ['Penanda sesi dicabut (0=aktif, 1=dicabut)', '0'],
  ip_address: ['Alamat IP perangkat saat masuk', '103.10.20.30'],
  device: ['Ringkasan browser dan sistem operasi perangkat', 'Chrome · Windows'],
  result: ['Hasil percobaan masuk (success atau failed)', 'success'],
  reason: ['Alasan penolakan, perubahan status, atau pengajuan', 'Pelanggaran aturan'],
  old_status: ['Status akun sebelum diubah', 'active'],
  new_status: ['Status akun setelah diubah', 'suspended'],
  provider: ['Nama penyedia OAuth sosial (google, facebook, x)', 'google'],
  provider_user_id: ['ID unik pengguna di penyedia OAuth eksternal', 'g-9f12ab34...'],
  provider_email: ['Alamat email dari penyedia OAuth eksternal', 'budi@gmail.com'],
  state: ['Token anti-CSRF OAuth berbatas waktu', '9b1deb4d-3b7d-...'],
  role_hint: ['Petunjuk peran saat memulai alur OAuth', 'customer'],
  profile_json: ['Cuplikan profil sementara selama pertukaran kode OAuth', '{"email":"..."}'],
  action: ['Kode aktivitas audit atau aksi hak akses', 'login / grant / revoke'],
  target_table: ['Nama tabel sasaran aktivitas audit', 'bookings'],
  target_id: ['ID baris sasaran aktivitas audit', '12'],
  description: ['Penjelasan rinci entitas atau keluhan', 'AC kamar tidak dingin'],
  address: ['Alamat lengkap properti', 'Jl. Sukabirus No. 12'],
  city: ['Kota lokasi properti', 'Bandung'],
  latitude: ['Koordinat lintang peta properti', '-6.9733165'],
  longitude: ['Koordinat bujur peta properti', '107.6303477'],
  whatsapp: ['Nomor WhatsApp pengelola properti', '6281234567890'],
  rules: ['Peraturan penghuni kos/kontrakan', 'Dilarang merokok di dalam kamar'],
  path: ['Nama berkas foto properti', 'kamar-1.jpg'],
  size: ['Ukuran dimensi kamar', '3x4 m'],
  note: ['Catatan tambahan transaksi atau keputusan', 'Disetujui pemeriksa'],
  body: ['Isi pesan chat atau notifikasi', 'Apakah kamar masih kosong?'],
  is_read: ['Status sudah dibaca (0=belum, 1=sudah)', '0'],
  reporter_name: ['Snapshot nama pelapor pengaduan', 'Budi Santoso'],
  reporter_email: ['Snapshot email pelapor pengaduan', 'budi@example.com'],
  facility: ['Nama fasilitas yang dilaporkan rusak', 'AC Kamar'],
  title: ['Judul notifikasi atau dokumen penting', 'Kontrak Sewa Kamar A1'],
  link: ['Tautan tujuan notifikasi di aplikasi', '/pesanan'],
  filename: ['Nama berkas unik sebagai kunci utama uploaded_files', '1735001-doc.pdf'],
  mime_type: ['Tipe MIME berkas unggahan', 'application/pdf'],
  data: ['Isi biner berkas tersimpan di PostgreSQL (BYTEA)', '<binary bytes>'],
  assigned_at: ['Waktu peran ditetapkan kepada pengguna', '2026-12-18T09:00:00Z'],
  change_type: ['Jenis perubahan hak (grant atau revoke)', 'grant'],
  decision: ['Keputusan tinjauan berkala (keep atau revoke)', 'keep'],
  decision_note: ['Catatan keputusan persetujuan', 'Terverifikasi'],
  decided_at: ['Waktu keputusan persetujuan ditetapkan', '2026-12-18T10:00:00Z'],
  doc_number: ['Nomor unik dokumen penting', 'DOC-M4K8P1'],
  doc_type: ['Jenis dokumen penting', 'kontrak_sewa'],
};

async function generateDataDictionary() {
  const tablesRes = await db.rawQuery(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name ASC
  `);
  const colsRes = await db.rawQuery(`
    SELECT table_name, column_name, data_type, character_maximum_length, numeric_precision, numeric_scale, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
    ORDER BY table_name ASC, ordinal_position ASC
  `);
  const pkRes = await db.rawQuery(`
    SELECT tc.table_name, kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
    WHERE tc.table_schema = 'public' AND tc.constraint_type = 'PRIMARY KEY'
  `);

  const pkByTable = {};
  for (const r of pkRes.rows) {
    if (!pkByTable[r.table_name]) pkByTable[r.table_name] = new Set();
    pkByTable[r.table_name].add(r.column_name);
  }
  const colsByTable = {};
  for (const c of colsRes.rows) {
    if (!colsByTable[c.table_name]) colsByTable[c.table_name] = [];
    colsByTable[c.table_name].push(c);
  }

  let md = `# Kamus Data Lengkap SIMKOS (PostgreSQL / Neon)\n\n`;
  md += `Total tabel basis data: **${tablesRes.rows.length} tabel** (dihasilkan langsung dari \`information_schema\` PostgreSQL Neon).\n\n`;

  for (const t of tablesRes.rows) {
    const tName = t.table_name;
    const cols = colsByTable[tName] || [];
    const pks = pkByTable[tName] || new Set();
    md += `## Tabel \`${tName}\`\n\n`;
    md += `| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |\n`;
    md += `|---|---|---|---|---|---|\n`;
    for (const c of cols) {
      let dtype = c.data_type.toUpperCase();
      if (c.character_maximum_length) dtype = `VARCHAR(${c.character_maximum_length})`;
      else if (c.data_type === 'numeric' && c.numeric_precision) dtype = `NUMERIC(${c.numeric_precision},${c.numeric_scale || 0})`;
      else if (c.data_type === 'timestamp with time zone') dtype = 'TIMESTAMPTZ';
      const nullable = c.is_nullable === 'YES' ? 'NULL' : 'NOT NULL';
      const defVal = c.column_default ? `\`${String(c.column_default).replace(/\|/g, '\\|')}\`` : '-';
      const [desc, ex] = COL_DESC[c.column_name] || [`Kolom ${c.column_name} pada tabel ${tName}`, '-'];
      const pkBadge = pks.has(c.column_name) ? ' (PK)' : '';
      md += `| \`${c.column_name}\`${pkBadge} | ${dtype} | ${nullable} | ${defVal} | ${desc} | ${ex} |\n`;
    }
    md += `\n`;
  }

  fs.writeFileSync(path.join(__dirname, '../../docs/DATA_DICTIONARY.md'), md, 'utf8');
  return { tableCount: tablesRes.rows.length, columnCount: colsRes.rows.length };
}

async function main() {
  // 1. Terapkan migrasi bernomor 001..004 pada schema public di Neon + perbarui GRANT peran DB
  const mig = await runMigrations();
  const rolesSql = fs.readFileSync(path.join(__dirname, '../sql/db-roles-least-privilege.sql'), 'utf8');
  await db.rawQuery(rolesSql);
  console.log(`MIGRASI PUBLIC OK: ${mig.totalFiles} berkas (${mig.allFiles.join(', ')})`);

  // 2. FITUR 23: Pastikan SETIAP base table di public memiliki PRIMARY KEY
  const missingPk = await db.rawQuery(`
    SELECT t.table_name
    FROM information_schema.tables t
    WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints tc
        WHERE tc.table_schema = 'public' AND tc.table_name = t.table_name AND tc.constraint_type = 'PRIMARY KEY'
      )
  `);
  assert.strictEqual(missingPk.rows.length, 0, `Tabel tanpa PK: ${JSON.stringify(missingPk.rows)}`);
  const allTables = await db.rawQuery("SELECT COUNT(*)::int AS c FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
  console.log(`FITUR 23 PASSED: seluruh ${allTables.rows[0].c} tabel memiliki PRIMARY KEY.`);

  // 3. FITUR 25: Uji menjalankan 001..004 berurutan pada skema kosong dari nol!
  const emptySchema = `test_empty_mig_${Date.now()}`;
  const client = await db.pool.connect();
  try {
    await client.query(`CREATE SCHEMA ${emptySchema}`);
    await client.query(`SET search_path TO ${emptySchema}`);
    const emptyMig = await runMigrations(client);
    assert.strictEqual(emptyMig.newlyApplied.length, emptyMig.totalFiles, 'Semua berkas migrasi harus dijalankan pada skema kosong');
    const createdTbls = await client.query(
      "SELECT COUNT(*)::int AS c FROM information_schema.tables WHERE table_schema=$1 AND table_type='BASE TABLE'",
      [emptySchema]
    );
    const createdViews = await client.query(
      "SELECT COUNT(*)::int AS c FROM information_schema.views WHERE table_schema=$1",
      [emptySchema]
    );
    assert.ok(createdTbls.rows[0].c >= 28, `Skema kosong harus membentuk >= 28 tabel, dapat ${createdTbls.rows[0].c}`);
    assert.strictEqual(createdViews.rows[0].c, 3, 'Skema kosong harus membentuk 3 view');
    console.log(`FITUR 25 PASSED: migrasi berurutan (${emptyMig.newlyApplied.join(' -> ')}) pada skema kosong membentuk ${createdTbls.rows[0].c} tabel & ${createdViews.rows[0].c} view.`);
  } finally {
    await client.query('SET search_path TO public').catch(() => {});
    await client.query(`DROP SCHEMA IF EXISTS ${emptySchema} CASCADE`).catch(() => {});
    client.release();
  }

  // 4. FITUR 26, 27, 29: Uji langsung di PostgreSQL Neon (FK, ON DELETE RESTRICT, CHECK, UNIQUE, DEFAULT, Tabel Acuan)
  const ts = Date.now();
  const [adminRow] = await db.query("SELECT id FROM users ORDER BY id ASC LIMIT 1");
  const ownerId = adminRow[0].id;
  let propId = null;
  let roomId = null;
  let bookingId = null;
  const customTypeCode = `apt_${String(ts).slice(-6)}`;

  try {
    // 26a. Data anak tanpa induk ditolak oleh DB (23503)
    let orphanBlocked = false;
    try {
      await db.rawQuery("INSERT INTO rooms (property_id, name, price) VALUES (-999999, 'Kamar Hantu', 500000)");
    } catch (e) {
      if (e.code === '23503') orphanBlocked = true;
    }
    assert.strictEqual(orphanBlocked, true, 'Data anak tanpa induk harus ditolak 23503');

    // 29a. Kategori bebas ('villa_liar') ditolak oleh FK tabel acuan ref_property_types (23503)
    let freeTextBlocked = false;
    try {
      await db.rawQuery(
        "INSERT INTO properties (tenant_id, name, type, address) VALUES ($1, 'Properti Liar', 'villa_liar', 'Jl. X')",
        [ownerId]
      );
    } catch (e) {
      if (e.code === '23503') freeTextBlocked = true;
    }
    assert.strictEqual(freeTextBlocked, true, 'Nilai kategori bebas di luar tabel acuan harus ditolak 23503');

    // 29b. Tambah 1 baris di ref_property_types -> langsung bisa dipakai tanpa ubah skema/kode
    await db.rawQuery("INSERT INTO ref_property_types (code, name, description) VALUES ($1, 'Apartemen', 'Unit apartemen')", [customTypeCode]);
    const [insProp] = await db.query(
      "INSERT INTO properties (tenant_id, name, type, address) VALUES (?, ?, ?, 'Jl. Acuan 1')",
      [ownerId, `Properti Uji ${ts}`, customTypeCode]
    );
    propId = insProp.insertId;

    // 26b. ON DELETE RESTRICT pada ref_property_types menolak hapus acuan yang sedang dipakai (23001 / 23503)
    let restrictCode = null;
    try {
      await db.rawQuery('DELETE FROM ref_property_types WHERE code = $1', [customTypeCode]);
    } catch (e) {
      if (['23001', '23503'].includes(e.code)) restrictCode = e.code;
    }
    assert.ok(restrictCode, 'Hapus baris acuan yang masih dipakai harus ditolak ON DELETE RESTRICT (23001/23503)');

    // 27a. CHECK harga kamar negatif ditolak (23514), harga valid + DEFAULT status diterima
    let negPriceBlocked = false;
    try {
      await db.rawQuery("INSERT INTO rooms (property_id, name, price) VALUES ($1, 'Kamar Negatif', -1000)", [propId]);
    } catch (e) {
      if (e.code === '23514') negPriceBlocked = true;
    }
    assert.strictEqual(negPriceBlocked, true, 'Harga kamar negatif harus ditolak CHECK (23514)');

    const [insRoom] = await db.query("INSERT INTO rooms (property_id, name, price) VALUES (?, 'Kamar Valid', 950000)", [propId]);
    roomId = insRoom.insertId;
    const [chkRoom] = await db.query('SELECT status FROM rooms WHERE id=?', [roomId]);
    assert.strictEqual(chkRoom[0].status, 'available', 'Nilai bawaan (DEFAULT) rooms.status harus available');

    // 27b. CHECK end_date < start_date ditolak (23514)
    let badDateBlocked = false;
    try {
      await db.rawQuery(
        "INSERT INTO bookings (code, room_id, property_id, customer_id, start_date, end_date, duration_months, total) VALUES ($1,$2,$3,$4,'2026-05-10','2026-05-01',1,950000)",
        [`BKBAD${ts}`, roomId, propId, ownerId]
      );
    } catch (e) {
      if (e.code === '23514') badDateBlocked = true;
    }
    assert.strictEqual(badDateBlocked, true, 'end_date < start_date harus ditolak CHECK (23514)');

    // 27c. UNIQUE kode booking duplikat ditolak (23505)
    const [insBk] = await db.query(
      "INSERT INTO bookings (code, room_id, property_id, customer_id, start_date, end_date, duration_months, total) VALUES (?,?,?,?,'2026-05-01','2026-06-01',1,950000)",
      [`BKOK${ts}`, roomId, propId, ownerId]
    );
    bookingId = insBk.insertId;
    let dupCodeBlocked = false;
    try {
      await db.rawQuery(
        "INSERT INTO bookings (code, room_id, property_id, customer_id, start_date, end_date, duration_months, total) VALUES ($1,$2,$3,$4,'2026-06-01','2026-07-01',1,950000)",
        [`BKOK${ts}`, roomId, propId, ownerId]
      );
    } catch (e) {
      if (e.code === '23505') dupCodeBlocked = true;
    }
    assert.strictEqual(dupCodeBlocked, true, 'Kode booking duplikat harus ditolak UNIQUE (23505)');

    // 27d. CHECK nominal pembayaran <= 0 ditolak (23514)
    let zeroPayBlocked = false;
    try {
      await db.rawQuery("INSERT INTO payments (booking_id, amount, method) VALUES ($1, 0, 'Transfer Bank')", [bookingId]);
    } catch (e) {
      if (e.code === '23514') zeroPayBlocked = true;
    }
    assert.strictEqual(zeroPayBlocked, true, 'Nominal pembayaran <= 0 harus ditolak CHECK (23514)');

    console.log('FITUR 26 PASSED: data anak tanpa induk (23503) & hapus acuan terpakai (ON DELETE RESTRICT) ditolak DB.');
    console.log('FITUR 27 PASSED: CHECK harga negatif (23514), CHECK tanggal (23514), CHECK bayar<=0 (23514), UNIQUE kode (23505), DEFAULT status teruji.');
    console.log('FITUR 29 PASSED: kategori teks bebas ditolak (23503); tambah 1 baris tabel acuan langsung diterima.');
  } finally {
    if (bookingId) await db.query('DELETE FROM bookings WHERE id=?', [bookingId]).catch(() => {});
    if (roomId) await db.query('DELETE FROM rooms WHERE id=?', [roomId]).catch(() => {});
    if (propId) await db.query('DELETE FROM properties WHERE id=?', [propId]).catch(() => {});
    await db.query('DELETE FROM ref_property_types WHERE code=?', [customTypeCode]).catch(() => {});
  }

  // 5. FITUR 24: Hasilkan Kamus Data Lengkap langsung dari information_schema Neon
  const dd = await generateDataDictionary();
  console.log(`FITUR 24 PASSED: docs/DATA_DICTIONARY.md dibuat (${dd.tableCount} tabel, ${dd.columnCount} kolom).`);
}

main()
  .then(() => db.pool.end())
  .catch((err) => {
    console.error('TEST FAILED:', err);
    db.pool.end().finally(() => process.exit(1));
  });
