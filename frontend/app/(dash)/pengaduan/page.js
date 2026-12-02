'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import Badge from '@/components/Badge';
import { api, img, toForm } from '@/lib/api';
import { tanggal } from '@/lib/format';
import { useApp } from '@/components/Providers';
import {
  Wrench, ExternalLink, AlertCircle, CheckCircle2,
  Building2, Send, Upload, Plus, History
} from 'lucide-react';

export default function Pengaduan() {
  const { user, toast } = useApp();
  const searchParams = useSearchParams();
  const isCustomer = user?.role === 'customer';

  // State untuk Tenant & Customer
  const [list, setList] = useState(null);

  // State khusus Customer
  const [rentals, setRentals] = useState([]);
  const [selectedRental, setSelectedRental] = useState('');
  const [facility, setFacility] = useState('');
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const loadComplaints = () => {
    api('/complaints')
      .then((d) => setList(Array.isArray(d) ? d : []))
      .catch((e) => toast(e.message, 'bad'));
  };

  useEffect(() => {
    loadComplaints();

    if (isCustomer) {
      api('/customer/active-rentals')
        .then((data) => {
          const arr = Array.isArray(data) ? data : [];
          setRentals(arr);
          const paramProp = searchParams.get('property');
          const paramRoom = searchParams.get('room');
          if (paramProp && arr.length) {
            const match = arr.find((r) => String(r.property_id) === String(paramProp) && (!paramRoom || String(r.room_id) === String(paramRoom)));
            if (match) {
              setSelectedRental(`${match.property_id}-${match.room_id}`);
              setShowForm(true);
            } else {
              setSelectedRental(`${arr[0].property_id}-${arr[0].room_id}`);
            }
          } else if (arr.length) {
            setSelectedRental(`${arr[0].property_id}-${arr[0].room_id}`);
          }
        })
        .catch(() => setRentals([]));
    }
  }, [isCustomer]); // eslint-disable-line

  // Tenant: Update Status
  const setStatus = async (id, status) => {
    try {
      await api(`/complaints/${id}/status`, { method: 'PUT', body: { status } });
      toast('Status perbaikan diperbarui');
      loadComplaints();
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  // Customer: Kirim Pengaduan Baru
  const submitComplaint = async (e) => {
    e.preventDefault();
    if (!selectedRental) {
      toast('Pilih unit hunian yang Anda tinggali', 'bad');
      return;
    }
    const [property_id, room_id] = selectedRental.split('-');
    setSubmitting(true);
    try {
      const form = toForm(
        { property_id, room_id, facility, description },
        { photo: photo ? [photo] : [] }
      );
      const res = await api('/complaints', { method: 'POST', form });
      toast(res.message);
      setFacility('');
      setDescription('');
      setPhoto(null);
      setShowForm(false);
      loadComplaints();
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      setSubmitting(false);
    }
  };

  // ---------- TAMPILAN CUSTOMER ----------
  if (isCustomer) {
    return (
      <>
        <div className="row between wrap mb">
          <div>
            <h1>Lapor Kerusakan Fasilitas</h1>
            <p className="muted small">
              Ajukan permohonan perbaikan untuk fasilitas yang rusak pada unit hunian yang sedang Anda sewa
            </p>
          </div>
          {rentals.length > 0 && !showForm && (
            <button className="btn primary sm" onClick={() => setShowForm(true)}>
              <Plus size={16} />
              <span>Buat Laporan Baru</span>
            </button>
          )}
        </div>

        {rentals.length === 0 ? (
          <div className="card empty">
            <AlertCircle size={40} className="muted" style={{ margin: '0 auto 12px', color: 'var(--warn)' }} />
            <h3>Belum Ada Unit yang Ditinggali</h3>
            <p className="muted small mt-sm" style={{ maxWidth: 480, margin: '8px auto 20px' }}>
              Fitur laporan kerusakan fasilitas hanya dapat digunakan untuk unit kos atau kontrakan yang sudah Anda pesan dan telah disetujui oleh pengelola.
            </p>
            <div className="row gap-s" style={{ justifyContent: 'center' }}>
              <Link href="/pesanan" className="btn sec sm">
                Lihat Pesanan Saya
              </Link>
              <Link href="/" className="btn primary sm">
                Cari Hunian Sekarang
              </Link>
            </div>
          </div>
        ) : (
          <>
            {showForm && (
              <div className="card mb">
                <div className="row between mb">
                  <div className="row gap-s">
                    <Wrench size={18} style={{ color: 'var(--accent)' }} />
                    <h3 style={{ margin: 0 }}>Formulir Laporan Kerusakan</h3>
                  </div>
                  <button className="btn sec sm" onClick={() => setShowForm(false)}>
                    Batal
                  </button>
                </div>

                <form onSubmit={submitComplaint}>
                  <div className="grid2">
                    <div className="field">
                      <label>Pilih Unit Hunian yang Ditinggali</label>
                      <select
                        value={selectedRental}
                        onChange={(e) => setSelectedRental(e.target.value)}
                        required
                      >
                        {rentals.map((r) => (
                          <option key={`${r.property_id}-${r.room_id}`} value={`${r.property_id}-${r.room_id}`}>
                            {r.property_name} &mdash; {r.room_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field">
                      <label>Fasilitas yang Mengalami Kerusakan</label>
                      <input
                        required
                        placeholder="Contoh: Kran air bocor, AC tidak dingin, Lampu mati"
                        value={facility}
                        onChange={(e) => setFacility(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="field">
                    <label>Rincian Kerusakan / Kendala</label>
                    <textarea
                      required
                      placeholder="Jelaskan kondisi kerusakan secara rinci agar pengelola dapat menyiapkan perbaikan..."
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      rows={3}
                    />
                  </div>

                  <div className="field">
                    <label>Foto Bukti Kerusakan (Opsional)</label>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => setPhoto(e.target.files?.[0] || null)}
                    />
                  </div>

                  <div className="row gap-s mt">
                    <button className="btn primary" type="submit" disabled={submitting}>
                      <Send size={15} />
                      <span>{submitting ? 'Mengirim Laporan...' : 'Kirim Laporan Kerusakan'}</span>
                    </button>
                  </div>
                </form>
              </div>
            )}

            <div className="card">
              <div className="row between mb">
                <h3>Riwayat Pengaduan Saya</h3>
                <span className="muted small">{list ? `${list.length} laporan` : ''}</span>
              </div>

              {!list ? (
                <div className="empty">Memuat riwayat pengaduan...</div>
              ) : list.length === 0 ? (
                <div className="empty">
                  <CheckCircle2 size={36} className="muted" style={{ margin: '0 auto 10px', color: 'var(--ok)' }} />
                  <p>Belum ada laporan kerusakan yang diajukan.</p>
                </div>
              ) : (
                list.map((c) => (
                  <div className="room" key={c.id} style={{ alignItems: 'flex-start' }}>
                    <div className="grow">
                      <div className="row gap-s mb-sm">
                        <b>{c.facility}</b>
                        <Badge s={c.status} />
                      </div>
                      <div className="muted xs">
                        Hunian: <b>{c.property_name}</b> {c.room_name ? `(${c.room_name})` : ''} &bull; Tanggal: {tanggal(c.created_at)}
                      </div>
                      <p className="small mt-sm" style={{ color: 'var(--text-secondary)' }}>
                        {c.description}
                      </p>
                      {c.photo && (
                        <div className="mt-sm">
                          <a
                            href={img(c.photo)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn sec sm"
                          >
                            <ExternalLink size={13} />
                            <span>Lihat Foto Kerusakan</span>
                          </a>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </>
    );
  }

  // ---------- TAMPILAN ADMIN TENAN ----------
  return (
    <>
      <div className="mb">
        <h1>Pusat Pengaduan Fasilitas Rusak</h1>
        <p className="muted small">Laporan kerusakan dari penghuni aktif otomatis masuk ke halaman ini dan diteruskan ke email Anda</p>
      </div>

      <div className="card">
        <h3 className="mb">Daftar Laporan Masuk dari Penghuni</h3>
        {!list ? (
          <div className="empty">Memuat daftar laporan pengaduan...</div>
        ) : list.length === 0 ? (
          <div className="empty">
            <CheckCircle2 size={36} className="muted" style={{ margin: '0 auto 10px', color: 'var(--ok)' }} />
            <p>Tidak ada kendala atau fasilitas rusak yang dilaporkan saat ini.</p>
          </div>
        ) : (
          list.map((c) => (
            <div className="room" key={c.id} style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <div className="row gap-s mb-sm">
                  <b>{c.facility}</b>
                  <Badge s={c.status} />
                </div>
                <div className="muted xs">
                  Properti: <b>{c.property_name}</b> {c.room_name ? `(${c.room_name})` : ''} &bull; Pelapor: <b>{c.reporter_name}</b>{' '}
                  {c.reporter_email && `(${c.reporter_email})`} &bull; {tanggal(c.created_at)}
                </div>
                <p className="small mt-sm" style={{ color: 'var(--text-secondary)' }}>
                  {c.description}
                </p>
                {c.photo && (
                  <div className="mt-sm">
                    <a
                      href={img(c.photo)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn sec sm"
                    >
                      <ExternalLink size={13} />
                      <span>Lihat Foto Kerusakan</span>
                    </a>
                  </div>
                )}
              </div>

              <div style={{ minWidth: 160 }}>
                <label className="xs muted">Status Penanganan:</label>
                <select
                  value={c.status}
                  onChange={(e) => setStatus(c.id, e.target.value)}
                >
                  <option value="open">Laporan Baru</option>
                  <option value="in_progress">Sedang Ditangani</option>
                  <option value="resolved">Selesai Diperbaiki</option>
                </select>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
}
