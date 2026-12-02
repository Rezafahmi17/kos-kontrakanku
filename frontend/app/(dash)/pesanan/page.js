'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import Badge from '@/components/Badge';
import { api, toForm } from '@/lib/api';
import { rupiah, tanggal } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { Check, X, CreditCard, MessageSquare, ShieldCheck, ArrowRight, Upload, Wrench } from 'lucide-react';
import { WhatsAppButton } from '@/components/WhatsApp';

export default function Pesanan() {
  const { user, toast } = useApp();
  const isTenant = user.role === 'tenant';
  const [list, setList] = useState(null);
  const [pay, setPay] = useState(null);
  const [pf, setPf] = useState({ amount: '', method: 'Transfer Bank' });
  const [proof, setProof] = useState(null);
  const load = () =>
    api('/bookings')
      .then((d) => setList(Array.isArray(d) ? d : []))
      .catch((e) => toast(e.message, 'bad'));

  useEffect(() => {
    load();
  }, []); // eslint-disable-line

  const setStatus = async (id, status, ask) => {
    if (ask && !confirm(ask)) return;
    try {
      const d = await api(`/bookings/${id}/status`, { method: 'PUT', body: { status } });
      toast(d.message);
      load();
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  const submitPay = async (e) => {
    e.preventDefault();
    try {
      const d = await api(`/bookings/${pay.id}/payments`, {
        method: 'POST',
        form: toForm(pf, { proof: proof ? [proof] : [] }),
      });
      toast(d.message);
      setPay(null);
      setProof(null);
      load();
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  if (!list) return <div className="empty card">Memuat data reservasi...</div>;

  return (
    <>
      <div className="mb">
        <h1>{isTenant ? 'Persetujuan & Reservasi Masuk' : 'Riwayat Reservasi Saya'}</h1>
        <p className="muted small">
          {isTenant
            ? 'Konfirmasi permohonan sewa dari calon penyewa dan pantau pelunasan'
            : 'Pantau status permohonan kamar dan lakukan pembayaran setelah disetujui'}
        </p>
      </div>

      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Kode Booking</th>
              <th>{isTenant ? 'Penyewa' : 'Nama Properti'}</th>
              <th>Kamar / Unit</th>
              <th>Masa Sewa</th>
              <th>Total Biaya</th>
              <th>Status</th>
              <th>Tindakan</th>
            </tr>
          </thead>
          <tbody>
            {list.map((b) => (
              <tr key={b.id}>
                <td>
                  <span className="badge muted"><b>{b.code}</b></span>
                  <div className="muted xs mt-sm">{tanggal(b.created_at)}</div>
                </td>
                <td>
                  {isTenant ? (
                    <div>
                      <div className="row gap-xs">
                        <b>{b.customer_name}</b>
                        {b.customer_phone && (
                          <WhatsAppButton
                            phone={b.customer_phone}
                            text={`Halo ${b.customer_name}, perihal reservasi ${b.room_name} (${b.code}) di ${b.property_name}.`}
                            iconOnly
                            size="sm"
                          />
                        )}
                      </div>
                      <div className="muted xs">{b.customer_phone || '-'}</div>
                    </div>
                  ) : (
                    <div>
                      <Link href={`/properti/${b.property_id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>
                        {b.property_name}
                      </Link>
                      {b.whatsapp && (
                        <div style={{ marginTop: 4 }}>
                          <WhatsAppButton
                            phone={b.whatsapp}
                            text={`Halo Admin, perihal reservasi ${b.code} (${b.room_name}) di ${b.property_name}.`}
                            label="WA Admin"
                            size="sm"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </td>
                <td>
                  <b>{b.room_name}</b>
                  {isTenant && <div className="muted xs">{b.property_name}</div>}
                </td>
                <td className="small">
                  <div>{tanggal(b.start_date)}</div>
                  <div className="muted xs">{b.duration_months} bln &bull; s/d {tanggal(b.end_date)}</div>
                </td>
                <td className="small">
                  <b>{rupiah(b.total)}</b>
                  <div className="muted xs">Dibayar: {rupiah(b.paid_total)}</div>
                </td>
                <td><Badge s={b.status} /></td>
                <td>
                  <div className="row gap-s wrap">
                    {isTenant && b.status === 'pending' && (
                      <>
                        <button className="btn primary sm" onClick={() => setStatus(b.id, 'approved')}>
                          <Check size={14} />
                          <span>Konfirmasi</span>
                        </button>
                        <button
                          className="btn danger sm"
                          onClick={() => setStatus(b.id, 'rejected', 'Tolak permohonan reservasi ini?')}
                        >
                          <X size={14} />
                          <span>Tolak</span>
                        </button>
                      </>
                    )}
                    {isTenant && b.status === 'approved' && (
                      <button
                        className="btn sec sm"
                        onClick={() =>
                          setStatus(b.id, 'completed', 'Tandai sewa telah selesai? Kamar akan kembali berstatus kosong.')
                        }
                      >
                        Selesai
                      </button>
                    )}
                    {!isTenant && b.status === 'pending' && (
                      <button
                        className="btn danger sm"
                        onClick={() => setStatus(b.id, 'cancelled', 'Batalkan permohonan pemesanan ini?')}
                      >
                        Batalkan
                      </button>
                    )}
                    {!isTenant && b.status === 'approved' && Number(b.paid_total) < Number(b.total) && (
                      <button
                        className="btn primary sm"
                        onClick={() => {
                          setPay(b);
                          setPf({ amount: b.total - b.paid_total, method: 'Transfer Bank' });
                        }}
                      >
                        <CreditCard size={14} />
                        <span>Kirim Bukti Bayar</span>
                      </button>
                    )}
                    {!isTenant && (
                      <Link className="btn sec sm" href={`/chat?property=${b.property_id}`}>
                        <MessageSquare size={13} />
                        <span>Chat</span>
                      </Link>
                    )}
                    {!isTenant && b.status === 'approved' && (
                      <Link className="btn sec sm" href={`/pengaduan?property=${b.property_id}&room=${b.room_id}`}>
                        <Wrench size={13} />
                        <span>Lapor Rusak</span>
                      </Link>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && (
          <div className="empty">Belum ada riwayat reservasi pada akun Anda.</div>
        )}
      </div>

      {pay && (
        <div className="overlay" onClick={() => setPay(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submitPay}>
            <h2>Unggah Bukti Pembayaran</h2>
            <p className="muted small mb">
              Pemesanan <b>{pay.code}</b> &bull; {pay.property_name} &mdash; {pay.room_name}
            </p>
            <div className="field">
              <label>Nominal Pembayaran (Rp)</label>
              <input
                type="number"
                required
                value={pf.amount}
                onChange={(e) => setPf({ ...pf, amount: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Metode Pembayaran</label>
              <select value={pf.method} onChange={(e) => setPf({ ...pf, method: e.target.value })}>
                <option>Transfer Bank BCA</option>
                <option>Transfer Bank Mandiri</option>
                <option>Transfer Bank BRI / BNI</option>
                <option>E-Wallet (GoPay / OVO / Dana)</option>
                <option>QRIS</option>
                <option>Tunai</option>
              </select>
            </div>
            <div className="field">
              <label>Struk / Screenshot Bukti Transfer</label>
              <input
                type="file"
                required
                accept="image/*"
                onChange={(e) => setProof(e.target.files[0])}
              />
            </div>
            <div className="row mt">
              <button type="button" className="btn sec grow" onClick={() => setPay(null)}>
                Batal
              </button>
              <button className="btn primary grow" type="submit">
                <Upload size={16} />
                <span>Kirim Bukti</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
