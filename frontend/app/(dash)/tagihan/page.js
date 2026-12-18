'use client';
import { useEffect, useState } from 'react';
import { api, img } from '@/lib/api';
import { useApp } from '@/components/Providers';
import { rupiah as rp, waktu } from '@/lib/format';
import { FileSpreadsheet, Plus, Trash2, CheckCircle2, XCircle, Paperclip, Send, Wallet, Printer, Clock } from 'lucide-react';
import Link from 'next/link';

const newIdemKey = () => `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export default function TagihanPage() {
  const { user, toast } = useApp();
  const [invoices, setInvoices] = useState([]);
  const [overdue, setOverdue] = useState([]);
  const [balanceData, setBalanceData] = useState({ balance: 0, total_mutations: 0, mutations: [] });
  const [rules, setRules] = useState([]);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);

  const [note, setNote] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [items, setItems] = useState([{ item_name: 'Sewa Kamar Bulanan', qty: 1, unit_price: 1500000 }]);
  const [idemKey, setIdemKey] = useState(newIdemKey);

  const loadAll = async () => {
    try {
      const [inv, bal, rls, ov] = await Promise.all([
        api('/invoices'),
        api('/invoices/balance'),
        api('/invoices/approval-rules'),
        api('/invoices/overdue'),
      ]);
      setInvoices(inv);
      setBalanceData(bal);
      setRules(rls);
      setOverdue(ov);
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const openDetail = async (id) => {
    try {
      const d = await api(`/invoices/${id}`);
      setSelected(d);
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  const updateItem = (idx, field, val) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: val } : it)));
  };

  const createInvoice = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/invoices', {
        method: 'POST',
        body: {
          note,
          due_date: dueDate || undefined,
          promo_code: promoCode || undefined,
          idempotency_key: idemKey,
          items: items.map((it) => ({ item_name: it.item_name, qty: Number(it.qty), unit_price: Number(it.unit_price) })),
        },
      });
      toast(d.idempotent_replay ? 'Permintaan duplikat dicegah (idempoten)' : d.message);
      setNote('');
      setDueDate('');
      setPromoCode('');
      setItems([{ item_name: 'Sewa Kamar Bulanan', qty: 1, unit_price: 1500000 }]);
      setIdemKey(newIdemKey());
      await loadAll();
      await openDetail(d.id);
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (id, status) => {
    setBusy(true);
    try {
      const d = await api(`/invoices/${id}/status`, { method: 'PUT', body: { status } });
      toast(d.message);
      await loadAll();
      await openDetail(id);
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const approveInvoice = async (id, decision) => {
    setBusy(true);
    try {
      const d = await api(`/invoices/${id}/approve`, { method: 'POST', body: { decision } });
      toast(d.message);
      await loadAll();
      await openDetail(id);
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const cancelInvoice = async (id) => {
    setBusy(true);
    try {
      const d = await api(`/invoices/${id}/cancel`, { method: 'POST', body: { note: 'Dibatalkan lewat halaman tagihan' } });
      toast(d.message);
      await loadAll();
      await openDetail(id);
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const uploadAttachment = async (id, file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    setBusy(true);
    try {
      await api(`/invoices/${id}/attachments`, { method: 'POST', form: fd });
      toast('Lampiran berhasil diunggah');
      await loadAll();
      await openDetail(id);
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const estimatedTotal = items.reduce((s, it) => s + Number(it.qty || 0) * Number(it.unit_price || 0), 0);

  return (
    <>
      <div className="mb">
        <h1>Dokumen Tagihan &amp; Transaksi Sewa</h1>
        <p className="muted small">Kepala &amp; rincian, penomoran otomatis, mutasi saldo, alur status, persetujuan bertingkat, dan lampiran berkas</p>
      </div>

      <div className="stats mb">
        <div className="stat">
          <div className="xs muted row gap-s"><Wallet size={14} /><span>Saldo Mutasi Aktif</span></div>
          <div className="n">{rp(balanceData.balance)}</div>
          <div className="xs muted">{balanceData.total_mutations} mutasi tercatat</div>
        </div>
        <div className="stat">
          <div className="xs muted">Total Dokumen Tagihan</div>
          <div className="n">{invoices.length}</div>
          <div className="xs muted">
            {rules.map((r) => `${r.required_levels} tingkat >= ${rp(r.min_amount)}`).join(' · ')}
          </div>
        </div>
        <div className="stat">
          <div className="xs muted row gap-s"><Clock size={14} /><span>Dokumen Terlambat</span></div>
          <div className="n">{overdue.length}</div>
          <div className="xs muted">Melewati tanggal jatuh tempo</div>
        </div>
      </div>

      <form className="card mb" onSubmit={createInvoice}>
        <div className="row between mb-sm">
          <div className="row gap-s"><FileSpreadsheet size={16} className="muted" /><h3>Buat Dokumen Tagihan Baru</h3></div>
          <span className="xs muted">Total Rincian: <b>{rp(estimatedTotal)}</b></span>
        </div>

        {items.map((it, idx) => (
          <div key={idx} className="grid3 mb-sm" style={{ gap: 8, alignItems: 'end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Nama Rincian #{idx + 1}</label>
              <input required value={it.item_name} onChange={(e) => updateItem(idx, 'item_name', e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Jumlah (Qty)</label>
              <input type="number" min="1" required value={it.qty} onChange={(e) => updateItem(idx, 'qty', e.target.value)} />
            </div>
            <div className="row gap-s" style={{ alignItems: 'end' }}>
              <div className="field grow" style={{ marginBottom: 0 }}>
                <label>Harga Satuan (Rp)</label>
                <input type="number" min="0" required value={it.unit_price} onChange={(e) => updateItem(idx, 'unit_price', e.target.value)} />
              </div>
              {items.length > 1 && (
                <button type="button" className="btn danger sm" onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>
        ))}

        <div className="row gap-s mb-sm">
          <button type="button" className="btn sec sm" onClick={() => setItems((p) => [...p, { item_name: '', qty: 1, unit_price: 0 }])}>
            <Plus size={14} /><span>Tambah Baris Rincian</span>
          </button>
        </div>

        <div className="grid3" style={{ gap: 10 }}>
          <div className="field">
            <label>Tanggal Jatuh Tempo</label>
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Kode Promo (Opsional)</label>
            <input placeholder="Contoh: HEMAT10 / POTONG100K" value={promoCode} onChange={(e) => setPromoCode(e.target.value)} />
          </div>
          <div className="field">
            <label>Catatan Dokumen</label>
            <input placeholder="Catatan tambahan (opsional)" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>

        <button type="submit" className="btn primary sm" disabled={busy}>Simpan Dokumen (Atomik &amp; Idempoten)</button>
      </form>

      <div className="card mb">
        <h3 className="mb-sm">Daftar Dokumen Tagihan</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Nomor</th><th>Pembuat</th><th>Rincian</th><th>Total</th><th>Persetujuan</th><th>Status</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="small"><code>{inv.invoice_number}</code></td>
                  <td className="small">{inv.creator_name}</td>
                  <td className="small muted">{inv.item_count} item · {inv.attachment_count} lampiran</td>
                  <td className="small"><b>{rp(inv.total_amount)}</b></td>
                  <td className="small">{inv.current_approvals}/{inv.required_approvals}</td>
                  <td><span className={`badge ${inv.status === 'approved' || inv.status === 'completed' ? 'ok' : inv.status === 'cancelled' ? 'bad' : 'warn'}`}>{inv.status}</span></td>
                  <td>
                    <button type="button" className="btn sec sm" onClick={() => openDetail(inv.id)}>Buka Detail</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {invoices.length === 0 && <div className="empty">Belum ada dokumen tagihan.</div>}
        </div>
      </div>

      {selected && (
        <div className="card mb">
          <div className="row between wrap mb-sm">
            <div>
              <h3>Detail {selected.invoice_number} <span className="badge warn">{selected.status}</span></h3>
              <p className="xs muted">Total: <b>{rp(selected.total_amount)}</b> · Persetujuan: {selected.current_approvals}/{selected.required_approvals} tingkat</p>
            </div>
            <div className="row wrap gap-s">
              {selected.status === 'draft' && (
                <button type="button" className="btn primary sm" disabled={busy} onClick={() => changeStatus(selected.id, 'submitted')}>
                  <Send size={13} /><span>Ajukan</span>
                </button>
              )}
              {selected.status === 'submitted' && Number(selected.created_by) !== Number(user?.id) && (
                <>
                  <button type="button" className="btn primary sm" disabled={busy} onClick={() => approveInvoice(selected.id, 'approved')}>
                    <CheckCircle2 size={13} /><span>Setujui</span>
                  </button>
                  <button type="button" className="btn danger sm" disabled={busy} onClick={() => approveInvoice(selected.id, 'rejected')}>
                    <XCircle size={13} /><span>Tolak</span>
                  </button>
                </>
              )}
              {selected.status === 'approved' && (
                <button type="button" className="btn primary sm" disabled={busy} onClick={() => changeStatus(selected.id, 'completed')}>
                  Selesaikan
                </button>
              )}
              {!['cancelled', 'completed'].includes(selected.status) && (
                <button type="button" className="btn danger sm" disabled={busy} onClick={() => cancelInvoice(selected.id)}>
                  Batalkan &amp; Balik Saldo
                </button>
              )}
              <Link href={`/cetak/tagihan/${selected.id}`} className="btn sec sm">
                <Printer size={13} /><span>Cetak Faktur</span>
              </Link>
            </div>
          </div>

          <h4 className="small mb-sm">Baris Rincian</h4>
          <div className="table-wrap mb">
            <table>
              <thead><tr><th>Item</th><th>Qty</th><th>Harga Satuan</th><th>Subtotal</th></tr></thead>
              <tbody>
                {(selected.items || []).map((it) => (
                  <tr key={it.id}>
                    <td className="small">{it.item_name}</td>
                    <td className="small">{it.qty}</td>
                    <td className="small">{rp(it.unit_price)}</td>
                    <td className="small"><b>{rp(it.subtotal)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid2">
            <div>
              <h4 className="small mb-sm">Riwayat Status</h4>
              {(selected.status_logs || []).map((l) => (
                <div key={l.id} className="xs muted mb-sm">
                  <b>{l.from_status || 'baru'} &rarr; {l.to_status}</b> oleh {l.actor_name || '-'} ({waktu(l.created_at)})
                </div>
              ))}
            </div>
            <div>
              <div className="row between mb-sm">
                <h4 className="small">Lampiran (PDF/Gambar maks. 2 MB)</h4>
                <label className="btn sec sm" style={{ cursor: 'pointer' }}>
                  <Paperclip size={13} /><span>Unggah</span>
                  <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" style={{ display: 'none' }} onChange={(e) => { uploadAttachment(selected.id, e.target.files?.[0]); e.target.value = ''; }} />
                </label>
              </div>
              {(selected.attachments || []).map((a) => (
                <div key={a.id} className="xs mb-sm">
                  <a href={img(a.filename)} target="_blank" rel="noreferrer">{a.original_name}</a> ({Math.round(a.size_bytes / 1024)} KB)
                </div>
              ))}
              {(selected.attachments || []).length === 0 && <div className="xs muted">Belum ada lampiran.</div>}
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <h3 className="mb-sm">Riwayat Mutasi Saldo</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Waktu</th><th>Dokumen</th><th>Jenis</th><th>Perubahan (Delta)</th><th>Keterangan</th></tr></thead>
            <tbody>
              {(balanceData.mutations || []).map((m) => (
                <tr key={m.id}>
                  <td className="small muted">{waktu(m.created_at)}</td>
                  <td className="small"><code>{m.invoice_number || '-'}</code></td>
                  <td className="small"><span className={`badge ${m.mutation_type === 'reversal' ? 'bad' : 'ok'}`}>{m.mutation_type}</span></td>
                  <td className="small"><b>{Number(m.delta) >= 0 ? `+${rp(m.delta)}` : rp(m.delta)}</b></td>
                  <td className="small muted">{m.note || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(balanceData.mutations || []).length === 0 && <div className="empty">Belum ada mutasi saldo.</div>}
        </div>
      </div>
    </>
  );
}
