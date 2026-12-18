/**
 * API Logika di Dalam Basis Data:
 * Mencakup Fitur 63, 64, 65, 66, 67, 68, 69, 70, 71, 111, dan 112.
 */
const router = require('express').Router();
const db = require('../config/db');
const { auth, role } = require('../middleware/auth');
const queryCache = require('../utils/queryCache');

// Peta kode kesalahan terstruktur dari stored procedure -> status HTTP & pesan ramah (Fitur 65)
const SP_ERROR_MAP = {
  ERR_PROPERTY_NOT_FOUND: {
    status: 404,
    message: 'Properti yang dipilih tidak ditemukan atau sudah dinonaktifkan.',
  },
  ERR_INVALID_AMOUNT: {
    status: 400,
    message: 'Periksa kembali rincian tagihan: nama wajib diisi, jumlah minimal 1, dan harga tidak boleh minus.',
  },
  ERR_PERIOD_CLOSED: {
    status: 423,
    message: 'Periode pembukuan bulan tersebut sudah ditutup sehingga tidak bisa menambah tagihan baru.',
  },
};

const ERRCODE_MAP = {
  P0404: SP_ERROR_MAP.ERR_PROPERTY_NOT_FOUND,
  P0400: SP_ERROR_MAP.ERR_INVALID_AMOUNT,
  P0423: SP_ERROR_MAP.ERR_PERIOD_CLOSED,
  P0422: { status: 422, message: 'Perubahan ditolak karena stok atau nilai tidak boleh negatif.' },
};

// Fitur 111: Endpoint publik membaca view berlapis memakai peran basis data berhak minimum (simkos_public_role)
router.get('/public-directory', async (req, res) => {
  const [rows] = await db.queryAsRole('public', 'SELECT * FROM v_public_owner_directory ORDER BY owner_id ASC LIMIT 50');
  res.json(rows);
});

router.use(auth);
router.use(role('super_admin', 'tenant'));

// Fitur 64 & 65: Pembuatan tagihan lewat 1 panggilan Stored Procedure (OUT params + SIGNAL/RAISE terstruktur)
router.post('/invoices/sp-create', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const propertyId = Number(req.body.property_id || 0);
  const customerId = req.body.customer_id ? Number(req.body.customer_id) : null;
  const itemName = String(req.body.item_name || '').trim();
  const qty = Number(req.body.qty);
  const unitPrice = Number(req.body.unit_price);
  const docDate = req.body.doc_date || new Date().toISOString().slice(0, 10);
  const raiseOnError = Boolean(req.body.raise_on_error);

  try {
    const spRes = await db.rawQuery(
      'CALL sp_create_rental_invoice_checked($1, $2, $3, $4, $5, $6, $7, $8::date, $9, NULL, NULL, NULL, NULL)',
      [orgId, propertyId, customerId, req.user.id, itemName, qty, unitPrice, docDate, raiseOnError]
    );
    const out = spRes.rows[0] || {};
    if (out.o_code !== 'OK') {
      const mapped = SP_ERROR_MAP[out.o_code] || { status: 400, message: out.o_message || 'Proses gagal' };
      return res.status(mapped.status).json({
        code: out.o_code,
        message: mapped.message,
      });
    }
    return res.status(201).json({
      code: out.o_code,
      message: out.o_message,
      invoice_id: out.o_invoice_id,
      invoice_number: out.o_invoice_number,
    });
  } catch (e) {
    const mapped = ERRCODE_MAP[e.code];
    if (mapped) {
      const codePrefix = String(e.message || '').split(':')[0];
      return res.status(mapped.status).json({
        code: SP_ERROR_MAP[codePrefix] ? codePrefix : e.code,
        message: mapped.message,
      });
    }
    throw e;
  }
});

// Fitur 112: Transaksi bersarang dengan SAVEPOINT (rollback parsial per rincian)
router.post('/invoices/batch-savepoint', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const propertyId = Number(req.body.property_id || 0);
  const customerId = req.body.customer_id ? Number(req.body.customer_id) : null;
  const docDate = req.body.doc_date || new Date().toISOString().slice(0, 10);
  const allowPartial = req.body.allow_partial !== false;
  const items = Array.isArray(req.body.items) ? req.body.items : [];

  if (!propertyId || !items.length) {
    return res.status(400).json({ message: 'property_id dan daftar items wajib diisi' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const headRes = await client.query(
      `INSERT INTO rental_invoices
         (org_id, invoice_number, property_id, customer_id, created_by, status, subtotal_amount, discount_amount, total_amount, doc_date, due_date)
       VALUES ($1, '', $2, $3, $4, 'draft', 0, 0, 0, $5::date, ($5::date + INTERVAL '7 days')::date)
       RETURNING id, invoice_number`,
      [orgId, propertyId, customerId, req.user.id, docDate]
    );
    const inv = headRes.rows[0];

    const committedItems = [];
    const rolledBackItems = [];

    for (let i = 0; i < items.length; i++) {
      const spName = `sp_item_${i}`;
      const it = items[i] || {};
      await client.query(`SAVEPOINT ${spName}`);
      try {
        const ins = await client.query(
          `INSERT INTO rental_invoice_items (invoice_id, item_name, qty, unit_price, subtotal)
           VALUES ($1, $2, $3, $4, 0)
           RETURNING id, item_name, qty, unit_price, subtotal`,
          [inv.id, String(it.item_name || `Item ${i + 1}`), Number(it.qty), Number(it.unit_price)]
        );
        await client.query(`RELEASE SAVEPOINT ${spName}`);
        committedItems.push(ins.rows[0]);
      } catch (itemErr) {
        await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
        await client.query(`RELEASE SAVEPOINT ${spName}`);
        rolledBackItems.push({
          index: i,
          item_name: it.item_name || `Item ${i + 1}`,
          reason: ERRCODE_MAP[itemErr.code]?.message || 'Rincian tidak memenuhi aturan validasi',
        });
        if (!allowPartial) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            rolled_back_all: true,
            message: 'Transaksi dibatalkan sepenuhnya karena ada rincian yang gagal',
            rolled_back_items: rolledBackItems,
          });
        }
      }
    }

    const finalInvRes = await client.query(
      'SELECT id, invoice_number, subtotal_amount, total_amount FROM rental_invoices WHERE id=$1',
      [inv.id]
    );
    await client.query('COMMIT');

    res.status(201).json({
      invoice: finalInvRes.rows[0],
      committed_count: committedItems.length,
      rolled_back_count: rolledBackItems.length,
      committed_items: committedItems,
      rolled_back_items: rolledBackItems,
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
});

// Fitur 68: Rekap harian terjadwal idempoten
router.post('/events/run-daily-recap', async (req, res) => {
  const targetDate = req.body.recap_date || new Date().toISOString().slice(0, 10);
  await db.rawQuery('CALL sp_run_daily_recap($1::date)', [targetDate]);
  const [rows] = await db.query(
    'SELECT * FROM daily_recap_snapshots WHERE org_id = ? AND recap_date = ?::date',
    [Number(req.user.org_id || 1), targetDate]
  );
  res.json({ recap_date: targetDate, snapshot: rows[0] || null });
});

router.get('/events/daily-recaps', async (req, res) => {
  const [rows] = await db.query(
    'SELECT * FROM daily_recap_snapshots WHERE org_id = ? ORDER BY recap_date DESC LIMIT 30',
    [Number(req.user.org_id || 1)]
  );
  const [events] = await db.query('SELECT * FROM db_scheduled_events ORDER BY event_name ASC');
  res.json({ events, snapshots: rows });
});

// Fitur 69: Prosedur batch perhitungan denda terlambat menggunakan CURSOR
router.post('/batch/assess-late-fees', async (req, res) => {
  const asOfDate = req.body.as_of_date || new Date().toISOString().slice(0, 10);
  const spRes = await db.rawQuery('CALL sp_batch_assess_late_fees($1::date, NULL, NULL)', [asOfDate]);
  const out = spRes.rows[0] || {};
  res.json({
    as_of_date: asOfDate,
    processed_count: Number(out.o_processed || 0),
    total_fee_assessed: Number(out.o_total_fee || 0),
  });
});

// Fitur 77: Pengujian konkurensi dua sesi serentak dengan penguncian baris (SELECT ... FOR UPDATE)
router.post('/stocks/:id/claim', async (req, res) => {
  const stockId = Number(req.params.id);
  const qty = Math.max(Number(req.body.qty || 1), 1);
  const holdMs = Math.min(Math.max(Number(req.body.hold_ms || 0), 0), 500);

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const rowRes = await client.query(
      'SELECT id, item_name, stock_qty FROM facility_stocks WHERE id = $1 FOR UPDATE',
      [stockId]
    );
    if (!rowRes.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Data stok tidak ditemukan' });
    }
    const item = rowRes.rows[0];
    if (holdMs > 0) {
      await new Promise((r) => setTimeout(r, holdMs));
    }
    if (Number(item.stock_qty) < qty) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        claimed: false,
        remaining_stock: Number(item.stock_qty),
        message: `Stok "${item.item_name}" tidak mencukupi (tersisa ${item.stock_qty})`,
      });
    }
    const upd = await client.query(
      'UPDATE facility_stocks SET stock_qty = stock_qty - $1 WHERE id = $2 RETURNING id, item_name, stock_qty',
      [qty, stockId]
    );
    await client.query('COMMIT');
    res.json({
      claimed: true,
      claimed_qty: qty,
      remaining_stock: Number(upd.rows[0].stock_qty),
      item: upd.rows[0],
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
});

// Fitur 115: Kueri berat dengan cache sementara (TTL) dan invalidasi otomatis saat data berubah
router.get('/heavy-summary', async (req, res) => {
  const city = String(req.query.city || '').trim();
  const cacheKey = `ledger:heavy-summary:${city || 'ALL'}`;
  const t0 = process.hrtime.bigint();

  const cachedVal = queryCache.get(cacheKey);
  if (cachedVal) {
    const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
    return res.json({
      cached: true,
      elapsed_ms: Number(elapsedMs.toFixed(3)),
      cache_stats: queryCache.getStats(),
      data: cachedVal,
    });
  }

  const [rows] = city
    ? await db.readQuery(
        `SELECT category, status, COUNT(*)::int AS row_count, COALESCE(SUM(amount), 0)::numeric(16,2) AS total_amount
         FROM rental_ledger_entries
         WHERE city = ?
         GROUP BY category, status
         ORDER BY total_amount DESC`,
        [city]
      )
    : await db.readQuery(
        `SELECT category, status, COUNT(*)::int AS row_count, COALESCE(SUM(amount), 0)::numeric(16,2) AS total_amount
         FROM rental_ledger_entries
         GROUP BY category, status
         ORDER BY total_amount DESC`
      );

  const totalRows = rows.reduce((s, r) => s + Number(r.row_count || 0), 0);
  const grandTotal = Number(rows.reduce((s, r) => s + Number(r.total_amount || 0), 0).toFixed(2));
  const payload = { city: city || 'ALL', total_rows: totalRows, grand_total: grandTotal, breakdown: rows };
  queryCache.set(cacheKey, payload, 60000);

  const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
  res.json({
    cached: false,
    elapsed_ms: Number(elapsedMs.toFixed(3)),
    cache_stats: queryCache.getStats(),
    data: payload,
  });
});

// Menulis data baru ke buku besar -> otomatis membuang (invalidate) cache lama (Fitur 115)
router.post('/ledger-entry', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const propertyCode = String(req.body.property_code || 'KOS-0001').trim();
  const city = String(req.body.city || 'Bandar Lampung').trim();
  const category = req.body.category === 'kontrakan' ? 'kontrakan' : 'kos';
  const status = ['paid', 'pending', 'overdue', 'cancelled'].includes(req.body.status) ? req.body.status : 'paid';
  const amount = Number(req.body.amount || 0);
  const entryDate = req.body.entry_date || '2026-05-15';

  const [ins] = await db.query(
    `INSERT INTO rental_ledger_entries (org_id, property_code, city, category, status, amount, entry_date)
     VALUES (?, ?, ?, ?, ?, ?, ?::date) RETURNING id, entry_date, amount`,
    [orgId, propertyCode, city, category, status, amount, entryDate]
  );
  const invalidated = queryCache.invalidatePrefix('ledger:');
  res.status(201).json({
    entry: ins.rows[0],
    cache_invalidated: invalidated,
  });
});

// Fitur 74: Daftar query lambat & rencana tindak lanjut berprioritas
router.get('/slow-queries', async (req, res) => {
  const [rows] = await db.query('SELECT * FROM slow_query_logs ORDER BY id DESC LIMIT 50');
  res.json(rows);
});

// Fitur 116: Pemeriksaan replikasi tulis (primary) -> baca (replica) & pengukuran jeda replikasi
router.post('/replication-check', async (req, res) => {
  const marker = `rep-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const t0 = process.hrtime.bigint();
  const [ins] = await db.query(
    `INSERT INTO replication_lag_logs (marker_code, primary_written_at, replica_mode)
     VALUES (?, NOW(), ?) RETURNING id, marker_code, primary_written_at`,
    [marker, db.replicaInfo().mode]
  );
  const logId = ins.rows[0].id;

  // Baca kembali dari pool read replica hingga muncul (maks 20 percobaan)
  let found = null;
  for (let i = 0; i < 20; i++) {
    const [r] = await db.readQuery('SELECT id, marker_code, primary_written_at FROM replication_lag_logs WHERE id = ?', [logId]);
    if (r.length) {
      found = r[0];
      break;
    }
    await new Promise((ok) => setTimeout(ok, 25));
  }
  const lagMs = Number((Number(process.hrtime.bigint() - t0) / 1e6).toFixed(2));
  const [[pgRec]] = await db.readQuery(
    'SELECT pg_is_in_recovery() AS in_recovery, pg_last_xact_replay_timestamp() AS last_replay_ts'
  );

  await db.query(
    'UPDATE replication_lag_logs SET replica_read_at = NOW(), lag_ms = ? WHERE id = ?',
    [lagMs, logId]
  );

  res.json({
    marker_code: marker,
    visible_on_replica: Boolean(found),
    lag_ms: lagMs,
    replica_info: db.replicaInfo(),
    pg_in_recovery: pgRec.in_recovery,
    pg_last_replay_ts: pgRec.last_replay_ts,
  });
});

module.exports = router;
