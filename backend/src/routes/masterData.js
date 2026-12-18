/**
 * API Data Induk SIMKOS:
 * - Fitur 30: Daftar, cari, tambah, ubah, hapus dengan paginasi
 * - Fitur 31: Hapus lembut (deleted_at) & pulihkan data
 * - Fitur 32: Riwayat versi data induk & pulihkan versi lama
 * - Fitur 33: Impor massal CSV/JSON dengan validasi per baris & idempoten
 * - Fitur 93: Konversi mata uang & satuan memakai tabel kurs berlaku per tanggal
 * - Fitur 94: Data wilayah bertingkat memakai kueri rekursif (CTE) & tolak siklus
 * - Fitur 95: Deteksi & penggabungan data ganda dengan pemindahan FK + arsip
 */
const router = require('express').Router();
const db = require('../config/db');
const { auth, requirePermission } = require('../middleware/auth');
const { logActivity } = require('../utils/notify');

router.use(auth);

const canManageMaster = requirePermission('tenants.manage', 'properties.manage');

function parseCsvText(csvText) {
  const lines = String(csvText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  return lines.slice(1).map((line) => {
    const cols = line.split(',').map((c) => c.trim());
    const obj = {};
    headers.forEach((h, i) => { obj[h] = cols[i] ?? ''; });
    return obj;
  });
}

async function savePropertyVersion(client, propRow, actorId, note) {
  const maxRes = await client.query(
    'SELECT COALESCE(MAX(version_no), 0)::int AS max_v FROM property_versions WHERE property_id=$1',
    [propRow.id]
  );
  const nextVer = Number(maxRes.rows[0].max_v) + 1;
  const snapshot = {
    name: propRow.name,
    type: propRow.type,
    address: propRow.address,
    city: propRow.city,
    description: propRow.description,
    whatsapp: propRow.whatsapp,
    rules: propRow.rules,
  };
  await client.query(
    `INSERT INTO property_versions (property_id, version_no, snapshot_json, changed_by, change_note)
     VALUES ($1, $2, $3::jsonb, $4, $5)`,
    [propRow.id, nextVer, JSON.stringify(snapshot), actorId, note || 'Perubahan data properti']
  );
  return nextVer;
}

// ---------- FITUR 30 & 31: Daftar + Cari + Paginasi + Hapus Lembut / Pulihkan ----------
router.get('/properties', canManageMaster, async (req, res) => {
  const q = String(req.query.q || '').trim();
  const includeDeleted = req.query.include_deleted === '1';
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 10)));
  const offset = (page - 1) * limit;

  const where = ['p.org_id = ?'];
  const params = [Number(req.user.org_id || 1)];
  if (!includeDeleted) where.push('p.deleted_at IS NULL');
  if (req.user.role === 'tenant') {
    where.push('p.tenant_id = ?');
    params.push(req.user.id);
  }
  if (q) {
    where.push('(p.name ILIKE ? OR p.address ILIKE ? OR COALESCE(p.city, \'\') ILIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  const whereSql = where.join(' AND ');
  const [cntRows] = await db.query(`SELECT COUNT(*)::int AS total FROM properties p WHERE ${whereSql}`, params);
  const total = Number(cntRows[0]?.total || 0);

  const [items] = await db.query(
    `SELECT p.*, u.name AS tenant_name,
            (SELECT COUNT(*)::int FROM rooms r WHERE r.property_id = p.id) AS total_rooms,
            (SELECT COUNT(*)::int FROM property_versions pv WHERE pv.property_id = p.id) AS version_count
     FROM properties p
     JOIN users u ON u.id = p.tenant_id
     WHERE ${whereSql}
     ORDER BY p.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  res.json({
    items,
    total,
    page,
    limit,
    total_pages: Math.max(1, Math.ceil(total / limit)),
  });
});

router.get('/ref-types', async (req, res) => {
  const [rows] = await db.query('SELECT code, name, description FROM ref_property_types ORDER BY code ASC');
  res.json(rows);
});

router.post('/properties', canManageMaster, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const type = String(req.body.type || '').trim();
    const address = String(req.body.address || '').trim();
    const city = req.body.city ? String(req.body.city).trim() : null;
    const description = req.body.description ? String(req.body.description).trim() : null;
    const whatsapp = req.body.whatsapp ? String(req.body.whatsapp).trim() : null;
    const rules = req.body.rules ? String(req.body.rules).trim() : null;
    const tenantId = req.user.role === 'tenant' ? req.user.id : Number(req.body.tenant_id || req.user.id);

    if (!name || !type || !address) {
      return res.status(400).json({ message: 'Nama properti, kategori (type), dan alamat wajib diisi' });
    }
    const [refOk] = await db.query('SELECT code FROM ref_property_types WHERE code=?', [type]);
    if (!refOk.length) {
      return res.status(400).json({ message: `Kategori properti "${type}" tidak tersedia di tabel acuan` });
    }

    const [ins] = await db.query(
      'INSERT INTO properties (org_id, tenant_id, name, type, address, city, description, whatsapp, rules) VALUES (?,?,?,?,?,?,?,?,?)',
      [Number(req.user.org_id || 1), tenantId, name, type, address, city, description, whatsapp, rules]
    );
    await logActivity(req.user.id, 'master_create_property', 'properties', ins.insertId);
    res.status(201).json({ id: ins.insertId, name, type, address, city, message: 'Data properti berhasil ditambahkan' });
  } catch (e) {
    res.status(e.code === '23503' ? 400 : 500).json({ message: e.message });
  }
});

// Fitur 30 & 32: Ubah data induk sambil menyimpan versi lama di property_versions
router.put('/properties/:id', canManageMaster, async (req, res) => {
  const propId = Number(req.params.id);
  const name = String(req.body.name || '').trim();
  const type = String(req.body.type || '').trim();
  const address = String(req.body.address || '').trim();
  const city = req.body.city !== undefined ? (String(req.body.city || '').trim() || null) : undefined;
  const description = req.body.description !== undefined ? (String(req.body.description || '').trim() || null) : undefined;
  const whatsapp = req.body.whatsapp !== undefined ? (String(req.body.whatsapp || '').trim() || null) : undefined;
  const rules = req.body.rules !== undefined ? (String(req.body.rules || '').trim() || null) : undefined;
  const changeNote = String(req.body.change_note || 'Pembaruan data properti').trim().slice(0, 255);

  if (!name || !type || !address) {
    return res.status(400).json({ message: 'Nama properti, kategori, dan alamat wajib diisi' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const curRes = await client.query(
      'SELECT * FROM properties WHERE id=$1 AND org_id=$2 AND deleted_at IS NULL FOR UPDATE',
      [propId, Number(req.user.org_id || 1)]
    );
    const cur = curRes.rows[0];
    if (!cur) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Data properti tidak ditemukan' });
    }
    if (req.user.role === 'tenant' && cur.tenant_id !== req.user.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'Anda tidak memiliki akses mengubah properti ini' });
    }

    const versionNo = await savePropertyVersion(client, cur, req.user.id, changeNote);

    await client.query(
      `UPDATE properties
       SET name=$1, type=$2, address=$3, city=$4, description=$5, whatsapp=$6, rules=$7
       WHERE id=$8`,
      [
        name,
        type,
        address,
        city !== undefined ? city : cur.city,
        description !== undefined ? description : cur.description,
        whatsapp !== undefined ? whatsapp : cur.whatsapp,
        rules !== undefined ? rules : cur.rules,
        propId,
      ]
    );
    await client.query('COMMIT');
    await logActivity(req.user.id, 'master_update_property', 'properties', propId);
    res.json({ message: `Data properti diperbarui (versi lama #${versionNo} tersimpan)`, saved_version: versionNo });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(e.code === '23503' ? 400 : 500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// Fitur 31: Hapus lembut (menandai deleted_at, tidak membuang baris dari database)
router.delete('/properties/:id', canManageMaster, async (req, res) => {
  const propId = Number(req.params.id);
  const [rows] = await db.query(
    'SELECT id, tenant_id FROM properties WHERE id=? AND org_id=? AND deleted_at IS NULL LIMIT 1',
    [propId, Number(req.user.org_id || 1)]
  );
  if (!rows.length) return res.status(404).json({ message: 'Data properti tidak ditemukan' });
  if (req.user.role === 'tenant' && rows[0].tenant_id !== req.user.id) {
    return res.status(403).json({ message: 'Anda tidak memiliki akses menghapus properti ini' });
  }
  await db.query('UPDATE properties SET deleted_at=NOW(), deleted_by=? WHERE id=?', [req.user.id, propId]);
  await logActivity(req.user.id, 'soft_delete_property', 'properties', propId);
  res.json({ message: 'Data properti ditandai terhapus (dapat dipulihkan kapan saja)' });
});

// Fitur 31: Pulihkan data yang terhapus lembut
router.post('/properties/:id/restore', canManageMaster, async (req, res) => {
  const propId = Number(req.params.id);
  const [rows] = await db.query(
    'SELECT id, tenant_id FROM properties WHERE id=? AND org_id=? AND deleted_at IS NOT NULL LIMIT 1',
    [propId, Number(req.user.org_id || 1)]
  );
  if (!rows.length) return res.status(404).json({ message: 'Data terhapus tidak ditemukan' });
  if (req.user.role === 'tenant' && rows[0].tenant_id !== req.user.id) {
    return res.status(403).json({ message: 'Anda tidak memiliki akses memulihkan properti ini' });
  }
  await db.query('UPDATE properties SET deleted_at=NULL, deleted_by=NULL WHERE id=?', [propId]);
  await logActivity(req.user.id, 'restore_property', 'properties', propId);
  res.json({ message: 'Data properti berhasil dipulihkan' });
});

// ---------- FITUR 32: Riwayat versi & pulihkan versi lama ----------
router.get('/properties/:id/versions', canManageMaster, async (req, res) => {
  const [rows] = await db.query(
    `SELECT pv.*, u.name AS changed_by_name
     FROM property_versions pv
     LEFT JOIN users u ON u.id = pv.changed_by
     WHERE pv.property_id = ?
     ORDER BY pv.version_no DESC`,
    [req.params.id]
  );
  res.json(rows);
});

router.post('/properties/:id/versions/:versionNo/restore', canManageMaster, async (req, res) => {
  const propId = Number(req.params.id);
  const versionNo = Number(req.params.versionNo);
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const curRes = await client.query('SELECT * FROM properties WHERE id=$1 AND org_id=$2 FOR UPDATE', [
      propId,
      Number(req.user.org_id || 1),
    ]);
    const cur = curRes.rows[0];
    if (!cur) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Properti tidak ditemukan' });
    }
    const verRes = await client.query(
      'SELECT * FROM property_versions WHERE property_id=$1 AND version_no=$2 LIMIT 1',
      [propId, versionNo]
    );
    const ver = verRes.rows[0];
    if (!ver) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: `Versi #${versionNo} tidak ditemukan` });
    }

    await savePropertyVersion(client, cur, req.user.id, `Backup sebelum pulihkan ke versi #${versionNo}`);
    const snap = ver.snapshot_json || {};
    await client.query(
      `UPDATE properties
       SET name=$1, type=$2, address=$3, city=$4, description=$5, whatsapp=$6, rules=$7, deleted_at=NULL
       WHERE id=$8`,
      [snap.name, snap.type, snap.address, snap.city || null, snap.description || null, snap.whatsapp || null, snap.rules || null, propId]
    );
    await client.query('COMMIT');
    await logActivity(req.user.id, `restore_property_v${versionNo}`, 'properties', propId);
    res.json({ message: `Data properti berhasil dikembalikan ke versi #${versionNo}`, restored_snapshot: snap });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// ---------- FITUR 33: Impor massal CSV/JSON dengan validasi per baris & idempoten ----------
router.post('/properties/import', canManageMaster, async (req, res) => {
  const rawRows = Array.isArray(req.body.rows) ? req.body.rows : parseCsvText(req.body.csv);
  if (!rawRows.length) {
    return res.status(400).json({ message: 'Data impor kosong. Gunakan format CSV dengan header: import_code,name,type,address,city' });
  }

  const [refTypes] = await db.query('SELECT code FROM ref_property_types');
  const validTypes = new Set(refTypes.map((r) => r.code));
  const orgId = Number(req.user.org_id || 1);
  const tenantId = req.user.id;

  let inserted = 0;
  let skippedDuplicates = 0;
  const errors = [];
  const createdIds = [];

  for (let i = 0; i < rawRows.length; i += 1) {
    const rowNo = i + 2; // baris 1 adalah header
    const row = rawRows[i] || {};
    const importCode = String(row.import_code || '').trim() || null;
    const name = String(row.name || '').trim();
    const type = String(row.type || '').trim().toLowerCase();
    const address = String(row.address || '').trim();
    const city = String(row.city || '').trim() || null;

    if (!name) {
      errors.push({ row: rowNo, reason: 'Kolom name wajib diisi', data: row });
      continue;
    }
    if (!validTypes.has(type)) {
      errors.push({ row: rowNo, reason: `Kategori type "${type || '(kosong)'}" tidak valid`, data: row });
      continue;
    }
    if (!address) {
      errors.push({ row: rowNo, reason: 'Kolom address wajib diisi', data: row });
      continue;
    }

    // Cek duplikat idempoten: berdasarkan import_code atau (org_id, LOWER(name), LOWER(address))
    const [dup] = importCode
      ? await db.query('SELECT id FROM properties WHERE import_code=? LIMIT 1', [importCode])
      : await db.query(
          'SELECT id FROM properties WHERE org_id=? AND LOWER(name)=LOWER(?) AND LOWER(address)=LOWER(?) AND deleted_at IS NULL LIMIT 1',
          [orgId, name, address]
        );
    if (dup.length) {
      skippedDuplicates += 1;
      continue;
    }

    const [ins] = await db.query(
      'INSERT INTO properties (org_id, tenant_id, import_code, name, type, address, city) VALUES (?,?,?,?,?,?,?)',
      [orgId, tenantId, importCode, name, type, address, city]
    );
    inserted += 1;
    createdIds.push(ins.insertId);
  }

  await logActivity(req.user.id, 'import_properties', 'properties', null);
  res.json({
    total_rows: rawRows.length,
    inserted,
    skipped_duplicates: skippedDuplicates,
    failed: errors.length,
    errors,
    created_ids: createdIds,
  });
});

// ---------- FITUR 93: Konversi mata uang & satuan memakai tabel kurs berlaku per tanggal ----------
router.get('/rates', async (req, res) => {
  const [rows] = await db.query('SELECT * FROM exchange_rates ORDER BY from_code, to_code, valid_from DESC');
  res.json(rows);
});

router.post('/rates', canManageMaster, async (req, res) => {
  try {
    const fromCode = String(req.body.from_code || '').trim().toUpperCase();
    const toCode = String(req.body.to_code || '').trim().toUpperCase();
    const rate = Number(req.body.rate);
    const validFrom = String(req.body.valid_from || '').trim();
    const validTo = req.body.valid_to ? String(req.body.valid_to).trim() : null;

    if (!fromCode || !toCode || !(rate > 0) || !validFrom) {
      return res.status(400).json({ message: 'Kode asal, kode tujuan, nilai kurs (> 0), dan tanggal mulai wajib diisi' });
    }
    const [ins] = await db.query(
      'INSERT INTO exchange_rates (from_code, to_code, rate, valid_from, valid_to) VALUES (?,?,?,?,?)',
      [fromCode, toCode, rate, validFrom, validTo]
    );
    res.status(201).json({ id: ins.insertId, from_code: fromCode, to_code: toCode, rate, valid_from: validFrom, valid_to: validTo });
  } catch (e) {
    if (e.code === '23P01') {
      return res.status(409).json({ message: 'Periode kurs tumpang tindih dengan kurs lain yang sudah berlaku pada pasangan yang sama' });
    }
    res.status(e.code === '23514' ? 400 : 500).json({ message: e.message });
  }
});

router.get('/rates/convert', async (req, res) => {
  const amount = Number(req.query.amount);
  const fromCode = String(req.query.from || '').trim().toUpperCase();
  const toCode = String(req.query.to || '').trim().toUpperCase();
  const txDate = String(req.query.date || new Date().toISOString().slice(0, 10)).trim();

  if (Number.isNaN(amount) || !fromCode || !toCode) {
    return res.status(400).json({ message: 'Parameter amount, from, dan to wajib diisi' });
  }
  if (fromCode === toCode) {
    return res.json({ amount, from: fromCode, to: toCode, date: txDate, rate: 1, converted: amount });
  }

  const [rows] = await db.query(
    `SELECT * FROM exchange_rates
     WHERE UPPER(from_code)=? AND UPPER(to_code)=?
       AND valid_from <= ?::date
       AND (valid_to IS NULL OR valid_to >= ?::date)
     ORDER BY valid_from DESC LIMIT 1`,
    [fromCode, toCode, txDate, txDate]
  );
  if (!rows.length) {
    return res.status(404).json({ message: `Kurs ${fromCode} -> ${toCode} pada tanggal ${txDate} tidak ditemukan` });
  }
  const rate = Number(rows[0].rate);
  res.json({
    amount,
    from: fromCode,
    to: toCode,
    date: txDate,
    rate,
    valid_from: rows[0].valid_from,
    valid_to: rows[0].valid_to,
    converted: Number((amount * rate).toFixed(2)),
  });
});

// ---------- FITUR 94: Data wilayah bertingkat dengan kueri rekursif (CTE) ----------
router.get('/locations/tree', async (req, res) => {
  const rootId = req.query.root_id ? Number(req.query.root_id) : null;
  const sql = rootId
    ? `WITH RECURSIVE tree AS (
         SELECT id, code, name, level_type, parent_id, 0 AS depth, name::text AS full_path
         FROM locations
         WHERE id = $1
         UNION ALL
         SELECT c.id, c.code, c.name, c.level_type, c.parent_id, t.depth + 1, (t.full_path || ' / ' || c.name)
         FROM locations c
         JOIN tree t ON c.parent_id = t.id
         WHERE t.depth < 20
       )
       SELECT * FROM tree ORDER BY depth ASC, id ASC`
    : `WITH RECURSIVE tree AS (
         SELECT id, code, name, level_type, parent_id, 0 AS depth, name::text AS full_path
         FROM locations
         WHERE parent_id IS NULL
         UNION ALL
         SELECT c.id, c.code, c.name, c.level_type, c.parent_id, t.depth + 1, (t.full_path || ' / ' || c.name)
         FROM locations c
         JOIN tree t ON c.parent_id = t.id
         WHERE t.depth < 20
       )
       SELECT * FROM tree ORDER BY full_path ASC`;
  const result = await db.rawQuery(sql, rootId ? [rootId] : []);
  res.json(result.rows);
});

router.post('/locations', canManageMaster, async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const name = String(req.body.name || '').trim();
    const levelType = String(req.body.level_type || 'kota').trim().toLowerCase();
    const parentId = req.body.parent_id ? Number(req.body.parent_id) : null;
    if (!code || !name) return res.status(400).json({ message: 'Kode dan nama wilayah wajib diisi' });
    const [ins] = await db.query(
      'INSERT INTO locations (code, name, level_type, parent_id) VALUES (?,?,?,?)',
      [code, name, levelType, parentId]
    );
    res.status(201).json({ id: ins.insertId, code, name, level_type: levelType, parent_id: parentId });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ message: 'Kode wilayah sudah ada' });
    res.status(e.code === '23514' ? 400 : 500).json({ message: e.message });
  }
});

router.put('/locations/:id/parent', canManageMaster, async (req, res) => {
  try {
    const locId = Number(req.params.id);
    const parentId = req.body.parent_id ? Number(req.body.parent_id) : null;
    await db.query('UPDATE locations SET parent_id=? WHERE id=?', [parentId, locId]);
    res.json({ message: 'Induk wilayah berhasil diperbarui' });
  } catch (e) {
    if (e.code === '23514') {
      return res.status(400).json({ message: 'Siklus hierarki wilayah ditolak (simpul tidak boleh menjadi induk dari leluhurnya)' });
    }
    res.status(500).json({ message: e.message });
  }
});

// ---------- FITUR 95: Deteksi & penggabungan data ganda dengan pemindahan FK + arsip ----------
router.get('/properties/duplicates', canManageMaster, async (req, res) => {
  const [rows] = await db.query(
    `SELECT p1.id AS id_a, p1.name AS name_a, p1.address AS address_a,
            p2.id AS id_b, p2.name AS name_b, p2.address AS address_b
     FROM properties p1
     JOIN properties p2
       ON p1.id < p2.id
      AND p1.org_id = p2.org_id
      AND p1.deleted_at IS NULL AND p2.deleted_at IS NULL
      AND (LOWER(TRIM(p1.name)) = LOWER(TRIM(p2.name)) OR LOWER(TRIM(p1.address)) = LOWER(TRIM(p2.address)))
     WHERE p1.org_id = ?
     ORDER BY p1.id DESC LIMIT 50`,
    [Number(req.user.org_id || 1)]
  );
  res.json(rows);
});

router.post('/properties/merge', canManageMaster, async (req, res) => {
  const sourceId = Number(req.body.source_id);
  const targetId = Number(req.body.target_id);
  const note = String(req.body.note || 'Penggabungan data properti ganda').trim().slice(0, 255);

  if (!sourceId || !targetId || sourceId === targetId) {
    return res.status(400).json({ message: 'Pilih dua properti berbeda (sumber dan tujuan) untuk digabungkan' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const orgId = Number(req.user.org_id || 1);
    const srcRes = await client.query('SELECT * FROM properties WHERE id=$1 AND org_id=$2 FOR UPDATE', [sourceId, orgId]);
    const tgtRes = await client.query('SELECT * FROM properties WHERE id=$1 AND org_id=$2 FOR UPDATE', [targetId, orgId]);
    if (!srcRes.rows.length || !tgtRes.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Properti sumber atau tujuan tidak ditemukan' });
    }
    const src = srcRes.rows[0];

    // Pindahkan seluruh kunci asing anak ke target_id tanpa menyisakan rujukan ke source_id
    const mRooms = await client.query('UPDATE rooms SET property_id=$1 WHERE property_id=$2', [targetId, sourceId]);
    const mPhotos = await client.query('UPDATE property_photos SET property_id=$1 WHERE property_id=$2', [targetId, sourceId]);
    const mFac = await client.query('UPDATE property_facilities SET property_id=$1 WHERE property_id=$2', [targetId, sourceId]);
    const mBook = await client.query('UPDATE bookings SET property_id=$1 WHERE property_id=$2', [targetId, sourceId]);
    const mComp = await client.query('UPDATE complaints SET property_id=$1 WHERE property_id=$2', [targetId, sourceId]);
    const mMsg = await client.query('UPDATE messages SET property_id=$1 WHERE property_id=$2', [targetId, sourceId]);
    // Untuk reviews (UNIQUE property_id, customer_id): hapus duplikat customer yang sudah review target, lalu pindahkan sisanya
    await client.query(
      `DELETE FROM reviews WHERE property_id=$1 AND customer_id IN (SELECT customer_id FROM reviews WHERE property_id=$2)`,
      [sourceId, targetId]
    );
    const mRev = await client.query('UPDATE reviews SET property_id=$1 WHERE property_id=$2', [targetId, sourceId]);

    const movedCounts = {
      rooms: mRooms.rowCount,
      photos: mPhotos.rowCount,
      facilities: mFac.rowCount,
      bookings: mBook.rowCount,
      complaints: mComp.rowCount,
      messages: mMsg.rowCount,
      reviews: mRev.rowCount,
    };

    const arch = await client.query(
      `INSERT INTO merged_data_archives (entity_type, source_id, target_id, source_snapshot, moved_counts, merged_by, note)
       VALUES ('properties', $1, $2, $3::jsonb, $4::jsonb, $5, $6)
       RETURNING id`,
      [sourceId, targetId, JSON.stringify(src), JSON.stringify(movedCounts), req.user.id, note]
    );

    await client.query('DELETE FROM properties WHERE id=$1', [sourceId]);
    await client.query('COMMIT');
    await logActivity(req.user.id, 'merge_duplicate_properties', 'merged_data_archives', arch.rows[0].id);

    res.json({
      archive_id: arch.rows[0].id,
      source_id: sourceId,
      target_id: targetId,
      moved_counts: movedCounts,
      message: `Properti #${sourceId} berhasil digabung ke #${targetId} dan diarsipkan`,
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

router.get('/properties/merge-archives', canManageMaster, async (req, res) => {
  const [rows] = await db.query(
    `SELECT ma.*, u.name AS merged_by_name
     FROM merged_data_archives ma
     LEFT JOIN users u ON u.id = ma.merged_by
     ORDER BY ma.id DESC LIMIT 50`
  );
  res.json(rows);
});

module.exports = router;
