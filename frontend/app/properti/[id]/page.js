'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useParams } from 'next/navigation';
import Navbar, { Footer } from '@/components/Navbar';
import { api, img } from '@/lib/api';
import { rupiah, tanggal, mapsLink, mapsEmbed } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { WhatsAppButton } from '@/components/WhatsApp';
import {
  MapPin, Star, ArrowLeft, Check, MessageCircle, MessageSquare,
  Wrench, ExternalLink, Share2, Building2, Calendar, BedDouble, ShieldCheck, User
} from 'lucide-react';

export default function Detail() {
  const routeParams = useParams();
  const id = routeParams?.id;
  const { user, toast } = useApp();
  const router = useRouter();
  const [p, setP] = useState(null);
  const [err, setErr] = useState('');
  const [active, setActive] = useState(0);
  const [booking, setBooking] = useState(null);
  const [bf, setBf] = useState({ start_date: '', duration_months: 1, note: '' });
  const [rv, setRv] = useState({ rating: 5, comment: '' });

  const load = () => {
    if (!id) return;
    api(`/properties/${id}`).then(setP).catch((e) => setErr(e.message));
  };
  useEffect(() => { if (id) load(); }, [id]); // eslint-disable-line

  if (err) {
    return (
      <>
        <Navbar />
        <div className="container empty card mt-lg">
          <p>{err}</p>
          <Link href="/" className="btn sec mt">Kembali ke Katalog</Link>
        </div>
      </>
    );
  }

  if (!p) {
    return (
      <>
        <Navbar />
        <div className="container empty mt-lg">Memuat rincian properti...</div>
      </>
    );
  }

  const openBook = (room) => {
    if (!user) {
      toast('Silakan login terlebih dahulu untuk memesan', 'bad');
      router.push('/login');
      return;
    }
    if (user.role !== 'customer') {
      toast('Hanya akun customer/penyewa yang dapat melakukan pemesanan', 'bad');
      return;
    }
    setBooking(room);
  };

  const submitBook = async (e) => {
    e.preventDefault();
    try {
      await api('/bookings', { method: 'POST', body: { ...bf, room_id: booking.id } });
      toast('Pemesanan berhasil terkirim. Menunggu konfirmasi pemilik.');
      setBooking(null);
      router.push('/pesanan');
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  const submitReview = async (e) => {
    e.preventDefault();
    try {
      await api(`/properties/${id}/reviews`, { method: 'POST', body: rv });
      toast('Ulasan Anda berhasil dikirim');
      setRv({ rating: 5, comment: '' });
      load();
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  const copyLink = () => {
    navigator.clipboard?.writeText(`${window.location.origin}/lapor/${p.id}`);
    toast('Tautan form pengaduan disalin ke clipboard');
  };

  const hasMap = p.latitude && p.longitude;
  const photos = p.photos;
  const total = bf.duration_months * (booking?.price || 0);

  return (
    <>
      <Navbar />
      <div className="container" style={{ marginTop: 24 }}>
        <Link href="/" className="row gap-s muted small mb">
          <ArrowLeft size={16} />
          <span>Kembali ke katalog properti</span>
        </Link>

        <div className="row between wrap mb">
          <div>
            <div className="row gap-s mb-sm">
              <span className="badge info">{p.type === 'kos' ? 'Kos' : 'Kontrakan'}</span>
              <span className="badge ok">{p.available_rooms} unit tersedia</span>
            </div>
            <h1>{p.name}</h1>
            <div className="row gap-xs muted small mt-sm">
              <MapPin size={15} />
              <span>{p.address}{p.city ? `, ${p.city}` : ''}</span>
            </div>
          </div>
          {p.rating ? (
            <div className="row gap-s">
              <div className="stars">
                <Star size={18} fill="#f59e0b" color="#f59e0b" />
                <b style={{ fontSize: '1.1rem' }}>{p.rating}</b>
              </div>
              <span className="muted small">({p.review_count} ulasan terverifikasi)</span>
            </div>
          ) : null}
        </div>

        <div className="gallery">
          <div className="main">
            {photos.length ? (
              <img
                src={img(photos[active]?.path)}
                alt={p.name}
                onError={(e) => {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src = 'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?auto=format&fit=crop&w=900&q=80';
                }}
              />
            ) : (
              <div className="empty" style={{ height: '100%', display: 'grid', placeItems: 'center' }}>
                <Building2 size={64} className="muted" />
              </div>
            )}
          </div>
          <div className="side">
            {photos.filter((_, i) => i !== active).slice(0, 2).map((ph) => (
              <img
                key={ph.id}
                src={img(ph.path)}
                alt=""
                onError={(e) => {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src = 'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=900&q=80';
                }}
                onClick={() => setActive(photos.findIndex((x) => x.id === ph.id))}
              />
            ))}
          </div>
        </div>

        <div className="detail">
          <div>
            <div className="card mb">
              <h2>Deskripsi Hunian</h2>
              <p className="mt" style={{ whiteSpace: 'pre-line', color: 'var(--text-secondary)' }}>
                {p.description || 'Tidak ada deskripsi rinci untuk properti ini.'}
              </p>
              {p.rules && (
                <>
                  <h3 className="mt-lg">Peraturan dan Tata Tertib</h3>
                  <p className="mt-sm" style={{ whiteSpace: 'pre-line', color: 'var(--text-secondary)' }}>
                    {p.rules}
                  </p>
                </>
              )}
            </div>

            <div className="card mb">
              <h2 className="mb">Fasilitas Properti</h2>
              <div className="row wrap gap-s">
                {p.facilities.length ? (
                  p.facilities.map((f) => (
                    <span key={f.id} className="chip">
                      <Check size={14} style={{ color: 'var(--ok)' }} />
                      <span>{f.name}</span>
                    </span>
                  ))
                ) : (
                  <span className="muted small">Belum ada rincian fasilitas.</span>
                )}
              </div>
            </div>

            <div className="card mb">
              <div className="row between mb">
                <h2>Pilihan Kamar / Unit</h2>
                <span className="muted small">Total {p.rooms.length} unit</span>
              </div>
              {p.rooms.length === 0 && (
                <div className="empty">Belum ada data kamar atau unit untuk hunian ini.</div>
              )}
              {p.rooms.map((r) => (
                <div className="room" key={r.id}>
                  <div>
                    <div className="row gap-s">
                      <b>{r.name}</b>
                      {r.size && <span className="muted small">&bull; {r.size}</span>}
                    </div>
                    {r.description && <div className="muted small mt-sm">{r.description}</div>}
                    {r.status === 'occupied' && r.occupied_until && (
                      <div className="xs muted mt-sm">Terisi hingga {tanggal(r.occupied_until)}</div>
                    )}
                  </div>
                  <div className="row gap-s">
                    <div className="price" style={{ fontSize: '1.05rem' }}>
                      {rupiah(r.price)}
                      <span className="price-unit"> /bln</span>
                    </div>
                    {r.status === 'available' ? (
                      <button className="btn primary sm" onClick={() => openBook(r)}>
                        Pilih &amp; Pesan
                      </button>
                    ) : (
                      <span className="badge bad">Sudah Terisi</span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {hasMap && (
              <div className="card mb">
                <div className="row between mb">
                  <h2>Lokasi Presisi</h2>
                  <a
                    className="btn sec sm"
                    href={mapsLink(p.latitude, p.longitude)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Buka di Google Maps</span>
                    <ExternalLink size={14} />
                  </a>
                </div>
                <iframe
                  className="map"
                  src={mapsEmbed(p.latitude, p.longitude)}
                  loading="lazy"
                  title="Peta Lokasi"
                />
              </div>
            )}

            <div className="card">
              <div className="row between mb">
                <h2>Ulasan Penghuni</h2>
                <span className="muted small">{p.reviews.length} ulasan</span>
              </div>
              {p.reviews.length === 0 && (
                <div className="empty">Belum ada ulasan untuk hunian ini.</div>
              )}
              {p.reviews.map((r) => (
                <div key={r.id} style={{ padding: '14px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                  <div className="row between">
                    <div className="row gap-s">
                      <b>{r.name}</b>
                      <div className="stars">
                        <Star size={13} fill="#f59e0b" color="#f59e0b" />
                        <span className="small"><b>{r.rating}.0</b></span>
                      </div>
                    </div>
                    <span className="muted xs">{tanggal(r.created_at)}</span>
                  </div>
                  <p className="small mt-sm" style={{ color: 'var(--text-secondary)' }}>{r.comment}</p>
                </div>
              ))}

              {user?.role === 'customer' && (
                <form onSubmit={submitReview} className="mt-lg" style={{ paddingTop: 16, borderTop: '1px solid var(--border)' }}>
                  <h3>Tulis Ulasan Anda</h3>
                  <p className="muted xs mb">Hanya penyewa yang telah diverifikasi dapat menuliskan ulasan</p>
                  <div className="grid2">
                    <div className="field">
                      <label>Penilaian Bintang</label>
                      <select value={rv.rating} onChange={(e) => setRv({ ...rv, rating: e.target.value })}>
                        {[5, 4, 3, 2, 1].map((n) => (
                          <option key={n} value={n}>{n} Bintang</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Komentar Ulasan</label>
                      <input
                        placeholder="Pengalaman selama tinggal..."
                        value={rv.comment}
                        onChange={(e) => setRv({ ...rv, comment: e.target.value })}
                      />
                    </div>
                  </div>
                  <button className="btn primary sm" type="submit">
                    Kirim Ulasan
                  </button>
                </form>
              )}
            </div>
          </div>

          <aside className="card" style={{ position: 'sticky', top: 90, padding: 24 }}>
            <div className="muted xs" style={{ fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
              Tarif Sewa Mulai Dari
            </div>
            <div className="price" style={{ fontSize: '1.8rem', fontWeight: 800, marginTop: 4 }}>
              {rupiah(p.min_price)}
              <span className="price-unit" style={{ fontSize: '0.9rem', fontWeight: 500, color: 'var(--text-muted)' }}> /bulan</span>
            </div>

            <div style={{ marginTop: 10, marginBottom: 16 }}>
              <span className={`badge ${p.available_rooms ? 'ok' : 'bad'}`}>
                {p.available_rooms ? `${p.available_rooms} dari ${p.total_rooms} unit kosong` : 'Semua unit terisi'}
              </span>
            </div>

            <div style={{ padding: '12px 0', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)', marginBottom: 16 }}>
              <div className="row gap-xs xs muted">
                <User size={14} style={{ color: 'var(--accent)' }} />
                <span>Pengelola: <b style={{ color: 'var(--text)' }}>{p.tenant_name}</b></span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {p.whatsapp && (
                <WhatsAppButton
                  phone={p.whatsapp}
                  text={`Halo ${p.tenant_name || 'Admin'}, saya tertarik bertanya mengenai properti ${p.name}.`}
                  label="Chat WhatsApp Admin"
                  className="block"
                />
              )}

              <button
                type="button"
                className="btn sec block"
                onClick={() => {
                  if (user?.role === 'customer') {
                    router.push(`/chat?property=${p.id}`);
                  } else {
                    toast('Silakan login sebagai customer untuk memulai chat', 'bad');
                    if (!user) router.push('/login');
                  }
                }}
              >
                <MessageSquare size={16} />
                <span>Chat dengan Pengelola</span>
              </button>
            </div>
          </aside>
        </div>
      </div>

      {booking && (
        <div className="overlay" onClick={() => setBooking(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submitBook}>
            <h2>Konfirmasi Pemesanan</h2>
            <p className="muted small mb">
              {p.name} &bull; {booking.name} &bull; {rupiah(booking.price)} /bln
            </p>
            <div className="field">
              <label>Tanggal Mulai Sewa</label>
              <input
                type="date"
                required
                min={new Date().toISOString().slice(0, 10)}
                value={bf.start_date}
                onChange={(e) => setBf({ ...bf, start_date: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Durasi Sewa (Bulan)</label>
              <input
                type="number"
                min="1"
                max="36"
                value={bf.duration_months}
                onChange={(e) => setBf({ ...bf, duration_months: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Catatan Tambahan (Opsional)</label>
              <textarea
                placeholder="Rencana kedatangan, permohonan khusus..."
                value={bf.note}
                onChange={(e) => setBf({ ...bf, note: e.target.value })}
              />
            </div>
            <div className="alert ok mb">
              <ShieldCheck size={18} />
              <div>
                Total Estimasi Biaya: <b>{rupiah(total)}</b>
              </div>
            </div>
            <div className="row">
              <button type="button" className="btn sec grow" onClick={() => setBooking(null)}>
                Batal
              </button>
              <button className="btn primary grow" type="submit">
                Kirim Reservasi
              </button>
            </div>
          </form>
        </div>
      )}
      <Footer />
    </>
  );
}
