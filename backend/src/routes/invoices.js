/**
 * API Transaksi Tagihan Sewa (Kepala & Rincian):
 * Mencakup Fitur 34, 35, 36, 37, 38, 39, 40, 41, dan 42.
 */
const router = require('express').Router();
const multer = require('multer');
const path = require('path');
const db = require('../config/db');
const { auth } = require('../middleware/auth');
const { logActivity } = require('../utils/notify');

router.use(auth);

const ALLOWED_TRANSITIONS = {
  draft: ['submitted', 'cancelled'],
  submitted: ['approved', 'cancelled'],
  approved: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

const MAX_ATTACH_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const attachUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_ATTACH_BYTES + 1024 * 1024 } });

async function nextInvoiceNumber(client) {
  const year = new Date().getFullYear();
  const prefix = `INV-${year}`;
  const res = await client.query(
    `INSERT INTO doc_sequences (prefix, last_number)
     VALUES ($1, 1)
     ON CONFLICT (prefix) DO UPDATE SET last_number = doc_sequences.last_number + 1
     RETURNING last_number`,
    [prefix]
  );
  const seq = String(res.rows[0].last_number).padStart(5, '0');
  return `${prefix}-${seq}`;
}

async function resolveRequiredApprovals(client, totalAmount) {
  const res = await client.query(
    `SELECT required_levels FROM approval_rules
     WHERE doc_type = 'rental_invoice'
       AND min_amount <= $1
       AND (max_amount IS NULL OR max_amount >= $1)
     ORDER BY min_amount DESC LIMIT 1`,
    [totalAmount]
  );
  return Number(res.rows[0]?.required_levels || 1);
}

// Ringkasan saldo & daftar mutasi (Fitur 36)
router.get('/balance', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const accountKey = String(req.query.account_key || `org:${orgId}`).trim();
  const [sumRows] = await db.query(
    'SELECT COALESCE(SUM(delta), 0)::numeric AS balance, COUNT(*)::int AS total_mutations FROM balance_mutations WHERE org_id=? AND account_key=?',
    [orgId, accountKey]
  );
  const [mutations] = await db.query(
    `SELECT m.*, u.name AS actor_name, inv.invoice_number
     FROM balance_mutations m
     LEFT JOIN users u ON u.id = m.actor_id
     LEFT JOIN rental_invoices inv ON inv.id = m.invoice_id
     WHERE m.org_id=? AND m.account_key=?
     ORDER BY m.id DESC LIMIT 100`,
    [orgId, accountKey]
  );
  res.json({
    account_key: accountKey,
    balance: Number(sumRows[0]?.balance || 0),
    total_mutations: Number(sumRows[0]?.total_mutations || 0),
    mutations,
  });
});

router.get('/approval-rules', async (req, res) => {
  const [rows] = await db.query("SELECT * FROM approval_rules WHERE doc_type='rental_invoice' ORDER BY min_amount ASC");
  res.json(rows);
});

// Daftar dokumen transaksi (kepala)
router.get('/', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [rows] = await db.query(
    `SELECT inv.*, u.name AS creator_name, p.name AS property_name,
            (SELECT COUNT(*)::int FROM rental_invoice_items it WHERE it.invoice_id = inv.id) AS item_count,
            (SELECT COUNT(*)::int FROM invoice_attachments att WHERE att.invoice_id = inv.id) AS attachment_count
     FROM rental_invoices inv
     JOIN users u ON u.id = inv.created_by
     LEFT JOIN properties p ON p.id = inv.property_id
     WHERE inv.org_id = ?
     ORDER BY inv.id DESC LIMIT 100`,
    [orgId]
  );
  res.json(rows);
});

// Detail dokumen lengkap (kepala + rincian + riwayat status + persetujuan + lampiran + mutasi)
router.get('/:id', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [rows] = await db.query(
    `SELECT inv.*, u.name AS creator_name, p.name AS property_name
     FROM rental_invoices inv
     JOIN users u ON u.id = inv.created_by
     LEFT JOIN properties p ON p.id = inv.property_id
     WHERE inv.id=? AND inv.org_id=? LIMIT 1`,
    [req.params.id, orgId]
  );
  if (!rows.length) return res.status(404).json({ message: 'Dokumen tagihan tidak ditemukan' });
  const inv = rows[0];
  const [items] = await db.query('SELECT * FROM rental_invoice_items WHERE invoice_id=? ORDER BY id ASC', [inv.id]);
  const [statusLogs] = await db.query(
    `SELECT l.*, u.name AS actor_name FROM invoice_status_logs l LEFT JOIN users u ON u.id=l.actor_id WHERE l.invoice_id=? ORDER BY l.id ASC`,
    [inv.id]
  );
  const [approvals] = await db.query(
    `SELECT a.*, u.name AS approver_name FROM invoice_approvals a JOIN users u ON u.id=a.approver_id WHERE a.invoice_id=? ORDER BY a.level_no ASC`,
    [inv.id]
  );
  const [attachments] = await db.query('SELECT * FROM invoice_attachments WHERE invoice_id=? ORDER BY id DESC', [inv.id]);
  const [mutations] = await db.query('SELECT * FROM balance_mutations WHERE invoice_id=? ORDER BY id ASC', [inv.id]);
  res.json({ ...inv, items, status_logs: statusLogs, approvals, attachments, mutations });
});

// Fitur 34, 35, 36, 37, 38, 40, 41: Buat dokumen kepala + rincian dalam 1 transaksi atomik & idempoten
router.post('/', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
  if (!rawItems.length) {
    return res.status(400).json({ message: 'Dokumen transaksi wajib memiliki minimal satu baris rincian' });
  }

  const normalizedItems = [];
  let totalAmount = 0;
  for (let i = 0; i < rawItems.length; i += 1) {
    const it = rawItems[i] || {};
    const itemName = String(it.item_name || '').trim();
    const qty = Number(it.qty);
    const unitPrice = Number(it.unit_price);
    if (!itemName || !(qty >= 1) || Number.isNaN(unitPrice) || unitPrice < 0) {
      return res.status(400).json({ message: `Baris rincian ke-${i + 1} tidak valid (nama wajib, qty >= 1, harga >= 0)` });
    }
    const subtotal = Number((qty * unitPrice).toFixed(2));
    totalAmount = Number((totalAmount + subtotal).toFixed(2));
    normalizedItems.push({ item_name: itemName, qty, unit_price: unitPrice, subtotal });
  }

  const idemKey = String(req.headers['idempotency-key'] || req.body.idempotency_key || '').trim().slice(0, 120) || null;
  const propertyId = req.body.property_id ? Number(req.body.property_id) : null;
  const customerId = req.body.customer_id ? Number(req.body.customer_id) : null;
  const note = req.body.note ? String(req.body.note).trim().slice(0, 255) : null;
  const accountKey = String(req.body.account_key || `org:${orgId}`).trim().slice(0, 80);
  const simulateFailure = req.body.simulate_final_step_error === true || req.headers['x-simulate-tx-failure'] === '1';

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // Fitur 41: Cek kunci idempotensi sebelum membuat dokumen baru
    if (idemKey) {
      const existing = await client.query(
        'SELECT response_status, response_body FROM idempotency_keys WHERE key_value=$1 AND user_id=$2 LIMIT 1',
        [idemKey, req.user.id]
      );
      if (existing.rows.length) {
        await client.query('COMMIT');
        return res.status(existing.rows[0].response_status).json({
          ...existing.rows[0].response_body,
          idempotent_replay: true,
        });
      }
    }

    // Fitur 35: Nomor dokumen otomatis dari sequence tanpa bentrok (mengabaikan input user)
    const invoiceNumber = await nextInvoiceNumber(client);
    const requiredApprovals = await resolveRequiredApprovals(client, totalAmount);

    const headRes = await client.query(
      `INSERT INTO rental_invoices
         (org_id, invoice_number, property_id, customer_id, created_by, status, total_amount, required_approvals, current_approvals, note)
       VALUES ($1,$2,$3,$4,$5,'draft',$6,$7,0,$8)
       RETURNING *`,
      [orgId, invoiceNumber, propertyId, customerId, req.user.id, totalAmount, requiredApprovals, note]
    );
    const inv = headRes.rows[0];

    const savedItems = [];
    for (const it of normalizedItems) {
      const itRes = await client.query(
        `INSERT INTO rental_invoice_items (invoice_id, item_name, qty, unit_price, subtotal)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [inv.id, it.item_name, it.qty, it.unit_price, it.subtotal]
      );
      savedItems.push(itRes.rows[0]);
    }

    // Fitur 37: Catat status awal 'draft'
    await client.query(
      `INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor_id, note)
       VALUES ($1, NULL, 'draft', $2, 'Dokumen dibuat')`,
      [inv.id, req.user.id]
    );

    // Fitur 36: Catat mutasi saldo tagihan
    if (totalAmount > 0) {
      await client.query(
        `INSERT INTO balance_mutations (org_id, account_key, invoice_id, mutation_type, delta, note, actor_id)
         VALUES ($1,$2,$3,'credit',$4,$5,$6)`,
        [orgId, accountKey, inv.id, totalAmount, `Tagihan baru ${invoiceNumber}`, req.user.id]
      );
    }

    // Fitur 40: Simulasi kegagalan pada langkah terakhir untuk membuktikan ROLLBACK penuh
    if (simulateFailure) {
      throw new Error('Simulasi kegagalan di langkah akhir transaksi atomik');
    }

    const payload = {
      ...inv,
      items: savedItems,
      account_key: accountKey,
      message: `Dokumen ${invoiceNumber} berhasil dibuat`,
    };

    if (idemKey) {
      await client.query(
        `INSERT INTO idempotency_keys (key_value, user_id, endpoint, response_status, response_body)
         VALUES ($1, $2, 'POST /api/invoices', 201, $3::jsonb)`,
        [idemKey, req.user.id, JSON.stringify(payload)]
      );
    }

    await client.query('COMMIT');
    await logActivity(req.user.id, 'create_invoice', 'rental_invoices', inv.id);
    res.status(201).json(payload);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505' && idemKey) {
      const replay = await db.rawQuery(
        'SELECT response_status, response_body FROM idempotency_keys WHERE key_value=$1 AND user_id=$2 LIMIT 1',
        [idemKey, req.user.id]
      );
      if (replay.rows.length) {
        return res.status(replay.rows[0].response_status).json({
          ...replay.rows[0].response_body,
          idempotent_replay: true,
        });
      }
    }
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// Fitur 37: Perpindahan status teratur (draft -> submitted, approved -> completed)
router.put('/:id/status', async (req, res) => {
  const nextStatus = String(req.body.status || '').trim();
  const note = String(req.body.note || '').trim().slice(0, 255) || null;
  if (!['submitted', 'completed'].includes(nextStatus)) {
    return res.status(400).json({ message: 'Gunakan status submitted/completed (atau endpoint /approve dan /cancel)' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const curRes = await client.query('SELECT * FROM rental_invoices WHERE id=$1 AND org_id=$2 FOR UPDATE', [
      req.params.id,
      Number(req.user.org_id || 1),
    ]);
    const inv = curRes.rows[0];
    if (!inv) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Dokumen tidak ditemukan' });
    }
    const allowed = ALLOWED_TRANSITIONS[inv.status] || [];
    if (!allowed.includes(nextStatus)) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        message: `Perpindahan status tidak sah dari "${inv.status}" ke "${nextStatus}"`,
      });
    }

    await client.query('UPDATE rental_invoices SET status=$1, updated_at=NOW() WHERE id=$2', [nextStatus, inv.id]);
    await client.query(
      'INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor_id, note) VALUES ($1,$2,$3,$4,$5)',
      [inv.id, inv.status, nextStatus, req.user.id, note || `Status diubah ke ${nextStatus}`]
    );
    await client.query('COMMIT');
    res.json({ id: inv.id, from_status: inv.status, status: nextStatus, message: `Status berubah ke ${nextStatus}` });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// Fitur 38: Persetujuan bertingkat berdasarkan nilai transaksi (dan pembuat tidak boleh menyetujui)
router.post('/:id/approve', async (req, res) => {
  const decision = req.body.decision === 'rejected' ? 'rejected' : 'approved';
  const note = String(req.body.note || '').trim().slice(0, 255) || null;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const curRes = await client.query('SELECT * FROM rental_invoices WHERE id=$1 AND org_id=$2 FOR UPDATE', [
      req.params.id,
      Number(req.user.org_id || 1),
    ]);
    const inv = curRes.rows[0];
    if (!inv) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Dokumen tidak ditemukan' });
    }
    if (inv.status !== 'submitted') {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: `Dokumen berstatus "${inv.status}" tidak dapat disetujui (harus "submitted")` });
    }
    if (Number(inv.created_by) === Number(req.user.id)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ message: 'Pembuat dokumen tidak boleh menyetujui dokumennya sendiri' });
    }

    const nextLevel = Number(inv.current_approvals || 0) + 1;
    await client.query(
      'INSERT INTO invoice_approvals (invoice_id, level_no, approver_id, decision, note) VALUES ($1,$2,$3,$4,$5)',
      [inv.id, nextLevel, req.user.id, decision, note]
    );

    let finalStatus = inv.status;
    let newCurrent = Number(inv.current_approvals || 0);
    if (decision === 'rejected') {
      finalStatus = 'draft';
      await client.query('UPDATE rental_invoices SET status=$1, current_approvals=0, updated_at=NOW() WHERE id=$2', [finalStatus, inv.id]);
      await client.query(
        'INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor_id, note) VALUES ($1,$2,$3,$4,$5)',
        [inv.id, inv.status, finalStatus, req.user.id, note || `Ditolak pada tingkat ${nextLevel}`]
      );
    } else {
      newCurrent = nextLevel;
      if (newCurrent >= Number(inv.required_approvals)) {
        finalStatus = 'approved';
        await client.query('UPDATE rental_invoices SET status=$1, current_approvals=$2, updated_at=NOW() WHERE id=$3', [
          finalStatus,
          newCurrent,
          inv.id,
        ]);
        await client.query(
          'INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor_id, note) VALUES ($1,$2,$3,$4,$5)',
          [inv.id, inv.status, finalStatus, req.user.id, note || `Disetujui lengkap (${newCurrent}/${inv.required_approvals})`]
        );
      } else {
        await client.query('UPDATE rental_invoices SET current_approvals=$1, updated_at=NOW() WHERE id=$2', [newCurrent, inv.id]);
      }
    }

    await client.query('COMMIT');
    res.json({
      id: inv.id,
      status: finalStatus,
      current_approvals: newCurrent,
      required_approvals: Number(inv.required_approvals),
      message:
        finalStatus === 'approved'
          ? 'Dokumen disetujui penuh'
          : decision === 'rejected'
          ? 'Dokumen ditolak dan dikembalikan ke draf'
          : `Persetujuan tingkat ${newCurrent} dari ${inv.required_approvals} tercatat`,
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') {
      return res.status(409).json({ message: 'Anda sudah memberikan persetujuan pada dokumen ini; tingkat berikutnya harus orang berbeda' });
    }
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// Fitur 39: Pembatalan dokumen yang membalik mutasi saldo/stok & menolak pembatalan kedua
router.post('/:id/cancel', async (req, res) => {
  const note = String(req.body.note || 'Pembatalan dokumen').trim().slice(0, 255);
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const curRes = await client.query('SELECT * FROM rental_invoices WHERE id=$1 AND org_id=$2 FOR UPDATE', [
      req.params.id,
      Number(req.user.org_id || 1),
    ]);
    const inv = curRes.rows[0];
    if (!inv) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Dokumen tidak ditemukan' });
    }
    if (inv.status === 'cancelled') {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Dokumen sudah dibatalkan sebelumnya dan tidak dapat dibatalkan dua kali' });
    }
    if (inv.status === 'completed') {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Dokumen yang sudah selesai tidak dapat dibatalkan' });
    }

    // Hitung total mutasi bersih per account_key lalu catat mutasi pembalik
    const mutRes = await client.query(
      `SELECT account_key, COALESCE(SUM(delta), 0)::numeric AS net_delta
       FROM balance_mutations
       WHERE invoice_id = $1
       GROUP BY account_key`,
      [inv.id]
    );
    const reversals = [];
    for (const row of mutRes.rows) {
      const net = Number(row.net_delta);
      if (net !== 0) {
        const rev = await client.query(
          `INSERT INTO balance_mutations (org_id, account_key, invoice_id, mutation_type, delta, note, actor_id)
           VALUES ($1,$2,$3,'reversal',$4,$5,$6) RETURNING *`,
          [inv.org_id, row.account_key, inv.id, -net, `Pembalikan pembatalan ${inv.invoice_number}: ${note}`, req.user.id]
        );
        reversals.push(rev.rows[0]);
      }
    }

    await client.query("UPDATE rental_invoices SET status='cancelled', cancelled_at=NOW(), updated_at=NOW() WHERE id=$1", [inv.id]);
    await client.query(
      "INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor_id, note) VALUES ($1,$2,'cancelled',$3,$4)",
      [inv.id, inv.status, req.user.id, note]
    );
    await client.query('COMMIT');
    res.json({
      id: inv.id,
      status: 'cancelled',
      reversals,
      message: `Dokumen ${inv.invoice_number} dibatalkan dan saldo dikembalikan`,
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// Fitur 42: Lampiran dokumen pada transaksi (validasi tipe & ukuran <= 2 MB, terhubung FK CASCADE)
router.post('/:id/attachments', attachUpload.single('file'), async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [rows] = await db.query('SELECT id FROM rental_invoices WHERE id=? AND org_id=? LIMIT 1', [req.params.id, orgId]);
  if (!rows.length) return res.status(404).json({ message: 'Dokumen tagihan tidak ditemukan' });

  const f = req.file;
  if (!f) return res.status(400).json({ message: 'File lampiran wajib diunggah' });
  if (!ALLOWED_MIME.has(f.mimetype)) {
    return res.status(400).json({ message: `Jenis berkas "${f.mimetype}" ditolak. Hanya PDF, JPG, PNG, atau WEBP yang diizinkan.` });
  }
  if (f.size > MAX_ATTACH_BYTES) {
    return res.status(400).json({ message: 'Ukuran berkas melebihi batas maksimal 2 MB' });
  }

  const ext = path.extname(f.originalname || '').toLowerCase() || (f.mimetype === 'application/pdf' ? '.pdf' : '.jpg');
  const filename = `inv-${rows[0].id}-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO uploaded_files (filename, mime_type, data) VALUES ($1,$2,$3)', [filename, f.mimetype, f.buffer]);
    const ins = await client.query(
      `INSERT INTO invoice_attachments (invoice_id, filename, original_name, mime_type, size_bytes, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [rows[0].id, filename, String(f.originalname || filename).slice(0, 200), f.mimetype, f.size, req.user.id]
    );
    await client.query('COMMIT');
    res.status(201).json(ins.rows[0]);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// Hapus dokumen draf beserta lampirannya (membuktikan lampiran ikut terhapus bersama dokumen)
router.delete('/:id', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query('SELECT id, status FROM rental_invoices WHERE id=$1 AND org_id=$2 FOR UPDATE', [req.params.id, orgId]);
    if (!cur.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Dokumen tidak ditemukan' });
    }
    const atts = await client.query('SELECT filename FROM invoice_attachments WHERE invoice_id=$1', [cur.rows[0].id]);
    await client.query('DELETE FROM rental_invoices WHERE id=$1', [cur.rows[0].id]);
    for (const a of atts.rows) {
      await client.query('DELETE FROM uploaded_files WHERE filename=$1', [a.filename]);
    }
    await client.query('COMMIT');
    res.json({ message: 'Dokumen dan seluruh lampirannya berhasil dihapus' });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

module.exports = router;
