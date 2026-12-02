'use client';
import { useEffect, useState } from 'react';
import Badge from '@/components/Badge';
import { api, img } from '@/lib/api';
import { rupiah, tanggal } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { Printer, Check, X, CreditCard, ExternalLink, Receipt } from 'lucide-react';

function printReceipt(p) {
  const w = window.open('', '_blank', 'width=680,height=720');
  if (!w) return;
  w.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Kwitansi Resmi #${p.code}</title>
        <style>
          body { font-family: 'Segoe UI', system-ui, sans-serif; padding: 48px; color: #0f172a; margin: 0; }
          .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 20px; }
          .brand { font-size: 24px; font-weight: 800; letter-spacing: -0.5px; }
          .title { font-size: 16px; color: #64748b; }
          table { width: 100%; border-collapse: collapse; margin-top: 32px; font-size: 14px; }
          td { padding: 12px 0; border-bottom: 1px solid #e2e8f0; }
          td.label { color: #64748b; width: 35%; }
          td.val { font-weight: 600; }
          .amount-box { margin-top: 36px; padding: 20px; background: #f8fafc; border-radius: 8px; border: 1px solid #e2e8f0; text-align: right; }
          .amount-label { font-size: 13px; color: #64748b; }
          .amount-val { font-size: 28px; font-weight: 800; color: #059669; }
          .footer { margin-top: 48px; font-size: 12px; color: #94a3b8; text-align: center; }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <div class="brand">SIMKOS</div>
            <div class="title">Bukti Pembayaran Elektronik</div>
          </div>
          <div style="text-align: right;">
            <div style="font-size: 14px; font-weight: 700;">${p.code}</div>
            <div style="font-size: 12px; color: #64748b;">${tanggal(p.created_at)}</div>
          </div>
        </div>
        <table>
          <tr><td class="label">Nama Properti</td><td class="val">${p.property_name}</td></tr>
          <tr><td class="label">Kamar / Unit</td><td class="val">${p.room_name}</td></tr>
          <tr><td class="label">Nama Penyewa</td><td class="val">${p.customer_name}</td></tr>
          <tr><td class="label">Metode Transaksi</td><td class="val">${p.method}</td></tr>
          <tr><td class="label">Status Verifikasi</td><td class="val" style="color: #059669;">LUNAS / DITERIMA</td></tr>
        </table>
        <div class="amount-box">
          <div class="amount-label">Jumlah Pembayaran Diterima</div>
          <div class="amount-val">${rupiah(p.amount)}</div>
        </div>
        <div class="footer">
          Kwitansi ini diterbitkan secara otomatis oleh Sistem Informasi Manajemen Kos &amp; Kontrakan (SIMKOS).
        </div>
        <script>
          window.onload = function() { window.print(); }
        </script>
      </body>
    </html>
  `);
  w.document.close();
}

export default function Transaksi() {
  const { user, toast } = useApp();
  const isTenant = user.role === 'tenant';
  const [list, setList] = useState(null);
  const load = () =>
    api('/payments')
      .then((d) => setList(Array.isArray(d) ? d : []))
      .catch((e) => toast(e.message, 'bad'));

  useEffect(() => {
    load();
  }, []); // eslint-disable-line

  const verify = async (id, status) => {
    try {
      const d = await api(`/payments/${id}/status`, { method: 'PUT', body: { status } });
      toast(d.message);
      load();
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  if (!list) return <div className="empty card">Memuat riwayat transaksi...</div>;
  const total = list
    .filter((x) => x.status === 'paid')
    .reduce((a, x) => a + Number(x.amount), 0);

  return (
    <>
      <div className="mb">
        <h1>{isTenant ? 'Verifikasi Pembayaran Masuk' : 'Riwayat Pembayaran Sewa'}</h1>
        <p className="muted small">
          {isTenant
            ? 'Cek bukti transfer dan konfirmasi pembayaran dari penyewa Anda'
            : 'Daftar transaksi pembayaran sewa dan cetak kwitansi resmi'}
        </p>
      </div>

      <div className="stats">
        <div className="stat">
          <div className="row between mb-sm">
            <span className="l">{isTenant ? 'Total Pendapatan Terverifikasi' : 'Total Dana Terbayar'}</span>
            <Receipt size={18} style={{ color: 'var(--ok)' }} />
          </div>
          <div className="n" style={{ color: 'var(--ok)' }}>{rupiah(total)}</div>
        </div>
      </div>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Pemesanan</th>
              {isTenant && <th>Nama Penyewa</th>}
              <th>Nominal</th>
              <th>Metode</th>
              <th>Bukti Struk</th>
              <th>Status</th>
              <th>Tindakan</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id}>
                <td className="small muted">{tanggal(p.created_at)}</td>
                <td>
                  <span className="badge muted"><b>{p.code}</b></span>
                  <div className="muted xs mt-sm">{p.property_name} &mdash; {p.room_name}</div>
                </td>
                {isTenant && <td className="small"><b>{p.customer_name}</b></td>}
                <td className="small"><b>{rupiah(p.amount)}</b></td>
                <td className="small">{p.method}</td>
                <td>
                  {p.proof ? (
                    <a
                      href={img(p.proof)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn sec sm"
                      style={{ display: 'inline-flex' }}
                    >
                      <ExternalLink size={13} />
                      <span>Lihat Foto</span>
                    </a>
                  ) : (
                    <span className="muted xs">-</span>
                  )}
                </td>
                <td><Badge s={p.status} /></td>
                <td>
                  <div className="row gap-s">
                    {isTenant && p.status === 'pending' && (
                      <>
                        <button className="btn primary sm" onClick={() => verify(p.id, 'paid')}>
                          <Check size={14} />
                          <span>Terima</span>
                        </button>
                        <button className="btn danger sm" onClick={() => verify(p.id, 'rejected')}>
                          <X size={14} />
                          <span>Tolak</span>
                        </button>
                      </>
                    )}
                    {p.status === 'paid' && (
                      <button className="btn sec sm" onClick={() => printReceipt(p)}>
                        <Printer size={14} />
                        <span>Kwitansi</span>
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && (
          <div className="empty">Belum ada data transaksi yang tercatat.</div>
        )}
      </div>
    </>
  );
}
