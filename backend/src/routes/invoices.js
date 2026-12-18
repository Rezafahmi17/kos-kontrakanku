/**
 * API Transaksi Tagihan Sewa (Kepala & Rincian):
 * Mencakup Fitur 34, 35, 36, 37, 38, 39, 40, 41, dan 42.
 */
const router = require('express').Router();
const crypto = require('crypto');
const multer = require('multer');
const path = require('path');
const db = require('../config/db');
const { auth } = require('../middleware/auth');
const { logActivity } = require('../utils/notify');

const WEBHOOK_SECRET = () => process.env.PAYMENT_WEBHOOK_SECRET || 'simkos-webhook-secret-2026';

// Fitur 98: Webhook panggilan balik penyedia pembayaran (diverifikasi dengan tanda tangan HMAC-SHA256)
router.post('/webhook/payment', async (req, res) => {
  const sigHeader = String(req.headers['x-webhook-signature'] || '').trim();
  const payloadStr = JSON.stringify(req.body || {});
  const expectedSig = crypto.createHmac('sha256', WEBHOOK_SECRET()).update(payloadStr).digest('hex');

  const sigBuf = Buffer.from(sigHeader, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (!sigHeader || sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return res.status(401).json({ message: 'Tanda tangan webhook HMAC tidak valid' });
  }

  const eventId = String(req.body.event_id || '').trim();
  const intentCode = String(req.body.intent_code || '').trim();
  const eventType = String(req.body.status || req.body.event_type || '').trim().toLowerCase();
  if (!eventId || !intentCode || !['paid', 'failed', 'expired'].includes(eventType)) {
    return res.status(400).json({ message: 'Payload webhook tidak lengkap (event_id, intent_code, status)' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const dup = await client.query('SELECT event_id FROM webhook_events WHERE event_id=$1 LIMIT 1', [eventId]);
    if (dup.rows.length) {
      await client.query('COMMIT');
      return res.json({ received: true, duplicate: true, message: 'Event webhook sudah diproses sebelumnya' });
    }

    const piRes = await client.query('SELECT * FROM payment_intents WHERE intent_code=$1 FOR UPDATE', [intentCode]);
    const pi = piRes.rows[0];
    if (!pi) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Payment intent tidak ditemukan' });
    }

    await client.query(
      'INSERT INTO webhook_events (event_id, intent_code, event_type, payload_json) VALUES ($1,$2,$3,$4::jsonb)',
      [eventId, intentCode, eventType, payloadStr]
    );

    if (pi.status === 'paid') {
      await client.query('COMMIT');
      return res.json({ received: true, duplicate: true, status: 'paid', message: 'Pembayaran sudah tercatat lunas' });
    }

    await client.query(
      "UPDATE payment_intents SET status=$1::varchar, paid_at = CASE WHEN $1::varchar = 'paid' THEN NOW() ELSE paid_at END WHERE id=$2",
      [eventType, pi.id]
    );

    if (eventType === 'paid') {
      const invRes = await client.query('SELECT id, org_id, invoice_number, status FROM rental_invoices WHERE id=$1', [pi.invoice_id]);
      const inv = invRes.rows[0];
      if (inv) {
        await client.query(
          `INSERT INTO balance_mutations (org_id, account_key, invoice_id, mutation_type, delta, note)
           VALUES ($1, $2, $3, 'debit', $4, $5)`,
          [inv.org_id, `org:${inv.org_id}`, inv.id, -Number(pi.amount), `Pelunasan webhook ${intentCode}`]
        );
      }
    }

    await client.query('COMMIT');
    res.json({ received: true, duplicate: false, intent_code: intentCode, status: eventType });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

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

// Fitur 43: Daftar dokumen yang melewati tenggat (dihitung otomatis dari CURRENT_DATE - due_date)
router.get('/overdue', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [rows] = await db.query(
    `SELECT inv.*, u.name AS creator_name, (CURRENT_DATE - inv.due_date)::int AS days_overdue
     FROM rental_invoices inv
     JOIN users u ON u.id = inv.created_by
     WHERE inv.org_id = ?
       AND inv.status NOT IN ('completed', 'cancelled')
       AND inv.due_date IS NOT NULL
       AND inv.due_date < CURRENT_DATE
     ORDER BY days_overdue DESC, inv.id DESC`,
    [orgId]
  );
  res.json(rows);
});

// Fitur 44: Penutupan & pembukaan kembali periode lewat stored procedure
router.get('/periods', async (req, res) => {
  const [periods] = await db.query('SELECT * FROM accounting_periods ORDER BY period_ym DESC');
  const [logs] = await db.query(
    `SELECT l.*, u.name AS actor_name FROM period_logs l LEFT JOIN users u ON u.id=l.actor_id ORDER BY l.id DESC LIMIT 50`
  );
  res.json({ periods, logs });
});

router.post('/periods/close', async (req, res) => {
  const periodYm = String(req.body.period_ym || '').trim();
  const reason = String(req.body.reason || '').trim();
  if (!/^\d{4}-\d{2}$/.test(periodYm) || !reason) {
    return res.status(400).json({ message: 'Format periode (YYYY-MM) dan alasan penutupan wajib diisi' });
  }
  await db.rawQuery('CALL sp_close_period($1, $2, $3)', [periodYm, req.user.id, reason]);
  res.json({ period_ym: periodYm, status: 'closed', message: `Periode ${periodYm} berhasil ditutup dan dikunci` });
});

router.post('/periods/reopen', async (req, res) => {
  const periodYm = String(req.body.period_ym || '').trim();
  const reason = String(req.body.reason || '').trim();
  if (!/^\d{4}-\d{2}$/.test(periodYm) || !reason) {
    return res.status(400).json({ message: 'Format periode (YYYY-MM) dan alasan pembukaan kembali wajib diisi' });
  }
  await db.rawQuery('CALL sp_reopen_period($1, $2, $3)', [periodYm, req.user.id, reason]);
  res.json({ period_ym: periodYm, status: 'open', message: `Periode ${periodYm} dibuka kembali dengan alasan tercatat` });
});

// Fitur 100: Jadwal transaksi berulang & eksekusi berkala idempoten
router.get('/recurring', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [schedules] = await db.query('SELECT * FROM recurring_schedules WHERE org_id=? ORDER BY id DESC', [orgId]);
  const [runs] = await db.query(
    `SELECT rr.*, rs.title, inv.invoice_number
     FROM recurring_runs rr
     JOIN recurring_schedules rs ON rs.id = rr.schedule_id
     LEFT JOIN rental_invoices inv ON inv.id = rr.invoice_id
     WHERE rs.org_id=?
     ORDER BY rr.run_at DESC LIMIT 50`,
    [orgId]
  );
  res.json({ schedules, runs });
});

router.post('/recurring', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const title = String(req.body.title || '').trim();
  const itemName = String(req.body.item_name || title).trim();
  const unitPrice = Number(req.body.unit_price);
  if (!title || !(unitPrice >= 0)) {
    return res.status(400).json({ message: 'Judul jadwal dan harga satuan (>= 0) wajib diisi' });
  }
  const [ins] = await db.query(
    'INSERT INTO recurring_schedules (org_id, title, property_id, customer_id, created_by, item_name, unit_price) VALUES (?,?,?,?,?,?,?)',
    [orgId, title, req.body.property_id || null, req.body.customer_id || null, req.user.id, itemName, unitPrice]
  );
  res.status(201).json({ id: ins.insertId, title, item_name: itemName, unit_price: unitPrice });
});

router.post('/recurring/run', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const periodYm = String(req.body.period_ym || new Date().toISOString().slice(0, 7)).trim();
  if (!/^\d{4}-\d{2}$/.test(periodYm)) {
    return res.status(400).json({ message: 'Format periode harus YYYY-MM' });
  }
  const [schedules] = await db.query('SELECT * FROM recurring_schedules WHERE org_id=? AND active=1 ORDER BY id ASC', [orgId]);

  let created = 0;
  let skipped = 0;
  let failed = 0;
  const results = [];

  for (const sch of schedules) {
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const done = await client.query(
        "SELECT invoice_id, status FROM recurring_runs WHERE schedule_id=$1 AND period_ym=$2 LIMIT 1",
        [sch.id, periodYm]
      );
      if (done.rows.length && done.rows[0].status === 'success') {
        await client.query('COMMIT');
        skipped += 1;
        results.push({ schedule_id: sch.id, status: 'skipped', invoice_id: done.rows[0].invoice_id });
        continue;
      }

      if (sch.title.includes('[FORCE_FAIL]')) {
        throw new Error('Simulasi kegagalan pada satu jadwal berulang');
      }

      const invoiceNumber = await nextInvoiceNumber(client);
      const totalAmount = Number(sch.unit_price);
      const requiredApprovals = await resolveRequiredApprovals(client, totalAmount);
      const head = await client.query(
        `INSERT INTO rental_invoices
           (org_id, invoice_number, property_id, customer_id, created_by, status, subtotal_amount, total_amount, required_approvals, note, doc_date, due_date)
         VALUES ($1,$2,$3,$4,$5,'submitted',$6,$6,$7,$8,CURRENT_DATE, CURRENT_DATE + INTERVAL '7 days')
         RETURNING id, invoice_number`,
        [orgId, invoiceNumber, sch.property_id, sch.customer_id, sch.created_by, totalAmount, requiredApprovals, `Tagihan rutin ${periodYm}: ${sch.title}`]
      );
      const invId = head.rows[0].id;
      await client.query(
        'INSERT INTO rental_invoice_items (invoice_id, item_name, qty, unit_price, subtotal) VALUES ($1,$2,1,$3,$3)',
        [invId, sch.item_name, totalAmount]
      );
      await client.query(
        "INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor_id, note) VALUES ($1,NULL,'submitted',$2,$3)",
        [invId, req.user.id, `Dibuat otomatis oleh jadwal ${periodYm}`]
      );
      await client.query(
        `INSERT INTO recurring_runs (schedule_id, period_ym, invoice_id, status, error_message)
         VALUES ($1,$2,$3,'success',NULL)
         ON CONFLICT (schedule_id, period_ym) DO UPDATE SET invoice_id=EXCLUDED.invoice_id, status='success', error_message=NULL, run_at=NOW()`,
        [sch.id, periodYm, invId]
      );
      await client.query('COMMIT');
      created += 1;
      results.push({ schedule_id: sch.id, status: 'created', invoice_id: invId, invoice_number: invoiceNumber });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      await db.rawQuery(
        `INSERT INTO recurring_runs (schedule_id, period_ym, invoice_id, status, error_message)
         VALUES ($1,$2,NULL,'failed',$3)
         ON CONFLICT (schedule_id, period_ym) DO UPDATE SET status='failed', error_message=EXCLUDED.error_message, run_at=NOW()`,
        [sch.id, periodYm, String(e.message || 'Gagal').slice(0, 250)]
      ).catch(() => {});
      failed += 1;
      results.push({ schedule_id: sch.id, status: 'failed', error: e.message });
    } finally {
      client.release();
    }
  }

  res.json({ period_ym: periodYm, created, skipped, failed, results });
});

// Fitur 101: Penahanan stok kamar sementara dengan kedaluwarsa otomatis
router.get('/room-holds', async (req, res) => {
  await db.rawQuery("UPDATE room_holds SET status='expired' WHERE status='active' AND expires_at <= NOW()");
  const [rows] = await db.query(
    `SELECT h.*, r.name AS room_name, u.name AS holder_name
     FROM room_holds h
     JOIN rooms r ON r.id = h.room_id
     JOIN users u ON u.id = h.user_id
     ORDER BY h.id DESC LIMIT 50`
  );
  res.json(rows);
});

router.post('/room-holds', async (req, res) => {
  const roomId = Number(req.body.room_id);
  const minutes = Math.min(60, Math.max(1, Number(req.body.minutes || 15)));
  if (!roomId) return res.status(400).json({ message: 'room_id wajib diisi' });

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const rm = await client.query('SELECT id, status FROM rooms WHERE id=$1 FOR UPDATE', [roomId]);
    if (!rm.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Kamar tidak ditemukan' });
    }
    if (rm.rows[0].status !== 'available') {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Kamar sudah terisi' });
    }

    // Lepas otomatis penahanan yang sudah kedaluwarsa tanpa campur tangan manusia
    await client.query("UPDATE room_holds SET status='expired' WHERE room_id=$1 AND status='active' AND expires_at <= NOW()", [roomId]);

    const activeHold = await client.query(
      "SELECT id, user_id, expires_at FROM room_holds WHERE room_id=$1 AND status='active' LIMIT 1",
      [roomId]
    );
    if (activeHold.rows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        message: 'Kamar sedang ditahan sementara oleh pengguna lain hingga batas waktu berakhir',
        expires_at: activeHold.rows[0].expires_at,
      });
    }

    const ins = await client.query(
      `INSERT INTO room_holds (room_id, user_id, status, expires_at)
       VALUES ($1, $2, 'active', NOW() + ($3 || ' minutes')::interval)
       RETURNING *`,
      [roomId, req.user.id, String(minutes)]
    );
    await client.query('COMMIT');
    res.status(201).json({ ...ins.rows[0], message: `Kamar ditahan sementara selama ${minutes} menit` });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') {
      return res.status(409).json({ message: 'Kamar sedang ditahan sementara oleh pengguna lain' });
    }
    res.status(500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// Fitur 102: Konfigurasi diskon & promosi
router.get('/promotions', async (req, res) => {
  const [rows] = await db.query('SELECT * FROM promotions ORDER BY id DESC');
  res.json(rows);
});

router.post('/promotions', async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const name = String(req.body.name || '').trim();
    const discountType = req.body.discount_type === 'fixed' ? 'fixed' : 'percent';
    const discountValue = Number(req.body.discount_value);
    const minAmount = Number(req.body.min_amount || 0);
    const maxDiscount = req.body.max_discount !== undefined && req.body.max_discount !== '' ? Number(req.body.max_discount) : null;
    const validFrom = String(req.body.valid_from || '').trim();
    const validTo = String(req.body.valid_to || '').trim();
    const maxUses = Math.max(1, Number(req.body.max_uses || 100));

    if (!code || !name || !(discountValue > 0) || !validFrom || !validTo) {
      return res.status(400).json({ message: 'Kode, nama, nilai diskon (>0), dan masa berlaku wajib diisi' });
    }
    const [ins] = await db.query(
      `INSERT INTO promotions (code, name, discount_type, discount_value, min_amount, max_discount, valid_from, valid_to, max_uses)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [code, name, discountType, discountValue, minAmount, maxDiscount, validFrom, validTo, maxUses]
    );
    res.status(201).json({ id: ins.insertId, code, name, discount_type: discountType, discount_value: discountValue });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ message: 'Kode promosi sudah ada' });
    res.status(400).json({ message: e.message });
  }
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
  const docDate = req.body.doc_date ? String(req.body.doc_date).trim() : new Date().toISOString().slice(0, 10);
  const dueDate = req.body.due_date ? String(req.body.due_date).trim() : null;
  const promoCode = req.body.promo_code ? String(req.body.promo_code).trim().toUpperCase() : null;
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

    // Fitur 102: Validasi dan hitung diskon promosi terkonfigurasi
    const subtotalAmount = totalAmount;
    let discountAmount = 0;
    if (promoCode) {
      const prRes = await client.query('SELECT * FROM promotions WHERE UPPER(code)=$1 FOR UPDATE', [promoCode]);
      const pr = prRes.rows[0];
      if (!pr || Number(pr.active) !== 1) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: `Kode promosi "${promoCode}" tidak ditemukan atau tidak aktif` });
      }
      if (docDate < String(pr.valid_from) || docDate > String(pr.valid_to)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: `Kode promosi "${promoCode}" sudah kedaluwarsa atau belum berlaku` });
      }
      if (Number(pr.used_count) >= Number(pr.max_uses)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: `Kuota pemakaian promosi "${promoCode}" sudah habis` });
      }
      if (subtotalAmount < Number(pr.min_amount)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ message: `Minimal transaksi untuk promosi "${promoCode}" adalah Rp ${Number(pr.min_amount).toLocaleString('id-ID')}` });
      }
      if (pr.discount_type === 'percent') {
        discountAmount = Number(((subtotalAmount * Number(pr.discount_value)) / 100).toFixed(2));
        if (pr.max_discount !== null && discountAmount > Number(pr.max_discount)) {
          discountAmount = Number(pr.max_discount);
        }
      } else {
        discountAmount = Math.min(subtotalAmount, Number(pr.discount_value));
      }
      totalAmount = Number(Math.max(0, subtotalAmount - discountAmount).toFixed(2));
      await client.query('UPDATE promotions SET used_count = used_count + 1 WHERE id=$1', [pr.id]);
    }

    // Fitur 35: Nomor dokumen otomatis dari sequence tanpa bentrok (mengabaikan input user)
    const invoiceNumber = await nextInvoiceNumber(client);
    const requiredApprovals = await resolveRequiredApprovals(client, totalAmount);

    const headRes = await client.query(
      `INSERT INTO rental_invoices
         (org_id, invoice_number, property_id, customer_id, created_by, status, subtotal_amount, promo_code, discount_amount, total_amount, required_approvals, current_approvals, note, doc_date, due_date)
       VALUES ($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9,$10,0,$11,$12::date, COALESCE($13::date, $12::date + INTERVAL '7 days'))
       RETURNING *`,
      [orgId, invoiceNumber, propertyId, customerId, req.user.id, subtotalAmount, promoCode, discountAmount, totalAmount, requiredApprovals, note, docDate, dueDate]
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
    res.status(e.code === 'P0001' ? 423 : 500).json({ message: e.message });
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
    await client.query(
      `INSERT INTO decision_logs (org_id, doc_type, doc_id, decision, actor_id, reason)
       VALUES ($1, 'rental_invoices', $2, $3, $4, $5)`,
      [inv.org_id, String(inv.id), decision, req.user.id, note || `Keputusan tingkat ${nextLevel}`]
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
    res.status(e.code === 'P0001' ? 423 : 500).json({ message: e.message });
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
    await client.query(
      `INSERT INTO decision_logs (org_id, doc_type, doc_id, decision, actor_id, reason)
       VALUES ($1, 'rental_invoices', $2, 'cancelled', $3, $4)`,
      [inv.org_id, String(inv.id), req.user.id, note]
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
    res.status(e.code === 'P0001' ? 423 : 500).json({ message: e.message });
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
    res.status(e.code === 'P0001' ? 423 : 500).json({ message: e.message });
  } finally {
    client.release();
  }
});

// Fitur 97: Data cetak faktur resmi (read-only + kode verifikasi keabsahan)
router.get('/:id/print', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [rows] = await db.query(
    `SELECT inv.*, u.name AS creator_name, p.name AS property_name, o.name AS org_name
     FROM rental_invoices inv
     JOIN users u ON u.id = inv.created_by
     JOIN organizations o ON o.id = inv.org_id
     LEFT JOIN properties p ON p.id = inv.property_id
     WHERE inv.id=? AND inv.org_id=? LIMIT 1`,
    [req.params.id, orgId]
  );
  if (!rows.length) return res.status(404).json({ message: 'Dokumen tidak ditemukan' });
  const inv = rows[0];
  const [items] = await db.query('SELECT * FROM rental_invoice_items WHERE invoice_id=? ORDER BY id ASC', [inv.id]);
  const [approvals] = await db.query(
    `SELECT a.level_no, a.decision, a.created_at, u.name AS approver_name
     FROM invoice_approvals a JOIN users u ON u.id=a.approver_id
     WHERE a.invoice_id=? ORDER BY a.level_no ASC`,
    [inv.id]
  );
  const checksumInput = `${inv.invoice_number}|${inv.total_amount}|${items.length}|${inv.created_at}`;
  const verificationCode = crypto.createHash('sha256').update(checksumInput).digest('hex').slice(0, 16).toUpperCase();
  res.json({ ...inv, items, approvals, verification_code: verificationCode });
});

// Fitur 98: Buat payment intent simulasi untuk dibayar lewat webhook
router.post('/:id/payment-intent', async (req, res) => {
  const orgId = Number(req.user.org_id || 1);
  const [rows] = await db.query('SELECT id, invoice_number, total_amount FROM rental_invoices WHERE id=? AND org_id=? LIMIT 1', [
    req.params.id,
    orgId,
  ]);
  if (!rows.length) return res.status(404).json({ message: 'Dokumen tagihan tidak ditemukan' });
  const inv = rows[0];
  const intentCode = `PI-${inv.id}-${Date.now().toString(36).toUpperCase()}`;
  const [ins] = await db.query(
    `INSERT INTO payment_intents (intent_code, invoice_id, amount, status, expires_at)
     VALUES (?, ?, ?, 'pending', NOW() + INTERVAL '15 minutes')`,
    [intentCode, inv.id, Number(inv.total_amount)]
  );
  res.status(201).json({
    id: ins.insertId,
    intent_code: intentCode,
    invoice_id: inv.id,
    amount: Number(inv.total_amount),
    status: 'pending',
  });
});

// Fitur 99: Retur & pengembalian dana sebagian secara proporsional
router.post('/:id/returns', async (req, res) => {
  const itemId = Number(req.body.item_id);
  const returnQty = Number(req.body.return_qty);
  const reason = String(req.body.reason || 'Pengembalian sebagian').trim().slice(0, 255);
  const accountKey = String(req.body.account_key || `org:${Number(req.user.org_id || 1)}`).trim().slice(0, 80);

  if (!itemId || !(returnQty >= 1)) {
    return res.status(400).json({ message: 'item_id dan jumlah retur (>= 1) wajib diisi' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const invRes = await client.query('SELECT * FROM rental_invoices WHERE id=$1 AND org_id=$2 FOR UPDATE', [
      req.params.id,
      Number(req.user.org_id || 1),
    ]);
    const inv = invRes.rows[0];
    if (!inv) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Dokumen tagihan tidak ditemukan' });
    }
    if (inv.status === 'cancelled') {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: 'Dokumen yang sudah dibatalkan tidak bisa diretur' });
    }

    const itRes = await client.query('SELECT * FROM rental_invoice_items WHERE id=$1 AND invoice_id=$2 FOR UPDATE', [itemId, inv.id]);
    const item = itRes.rows[0];
    if (!item) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Baris rincian tidak ditemukan' });
    }
    const remainingQty = Number(item.qty) - Number(item.returned_qty || 0);
    if (returnQty > remainingQty) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        message: `Jumlah retur (${returnQty}) melebihi sisa yang dapat diretur (${remainingQty})`,
      });
    }

    const refundAmount = Number((returnQty * Number(item.unit_price)).toFixed(2));
    await client.query('UPDATE rental_invoice_items SET returned_qty = returned_qty + $1 WHERE id=$2', [returnQty, item.id]);
    const retIns = await client.query(
      `INSERT INTO invoice_returns (invoice_id, item_id, return_qty, refund_amount, reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [inv.id, item.id, returnQty, refundAmount, reason, req.user.id]
    );
    await client.query(
      `INSERT INTO balance_mutations (org_id, account_key, invoice_id, mutation_type, delta, note, actor_id)
       VALUES ($1,$2,$3,'reversal',$4,$5,$6)`,
      [inv.org_id, accountKey, inv.id, -refundAmount, `Retur sebagian ${returnQty}x ${item.item_name}: ${reason}`, req.user.id]
    );
    await client.query('COMMIT');
    res.status(201).json({
      ...retIns.rows[0],
      remaining_qty: remainingQty - returnQty,
      message: `Retur ${returnQty} item berhasil dengan pengembalian dana Rp ${refundAmount.toLocaleString('id-ID')}`,
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(e.code === 'P0001' ? 423 : 500).json({ message: e.message });
  } finally {
    client.release();
  }
});

module.exports = router;
