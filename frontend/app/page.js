'use client';
import { useEffect, useState } from 'react';
import Navbar, { Footer } from '@/components/Navbar';
import PropertyCard from '@/components/PropertyCard';
import { api } from '@/lib/api';
import { Search, Building2 } from 'lucide-react';

export default function Home() {
  const [items, setItems] = useState([]);
  const [cities, setCities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [f, setF] = useState({ q: '', type: '', city: '', max: '', available: '' });

  const load = (params = f) => {
    setLoading(true);
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
    api(`/properties?${qs}`)
      .then((d) => setItems(Array.isArray(d) ? d : []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    api('/cities')
      .then((d) => setCities(Array.isArray(d) ? d : []))
      .catch(() => setCities([]));
  }, []); // eslint-disable-line

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  return (
    <>
      <Navbar />

      {/* Architectural Hero Section */}
      <section className="hero">
        <div className="hero-bg" aria-hidden="true" />
        <div className="hero-glow" aria-hidden="true" />
        <div className="hero-grid" aria-hidden="true" />
        <div className="container hero-inner">
          <div className="hero-eyebrow">SIMKOS &bull; HUNIAN TERVERIFIKASI</div>
          <h1>
            Temukan Kos &amp; Kontrakan{' '}
            <span className="hero-accent">Nyaman &amp; Presisi</span>
          </h1>
          <p>
            Jelajahi pilihan kamar dan rumah kontrakan dengan foto asli, fasilitas lengkap, peta lokasi akurat, dan komunikasi langsung dengan pengelola.
          </p>
        </div>
      </section>

      {/* Search Filter Bar */}
      <div className="container">
        <div className="filters-wrapper">
          <form className="filters" onSubmit={(e) => { e.preventDefault(); load(); }}>
            <div className="field-group">
              <label>Pencarian</label>
              <div className="input-with-icon">
                <Search size={16} className="input-icon" />
                <input
                  placeholder="Nama properti, alamat..."
                  value={f.q}
                  onChange={set('q')}
                />
              </div>
            </div>
            <div className="field-group">
              <label>Tipe Hunian</label>
              <select value={f.type} onChange={set('type')}>
                <option value="">Semua Tipe</option>
                <option value="kos">Kos</option>
                <option value="kontrakan">Kontrakan</option>
              </select>
            </div>
            <div className="field-group">
              <label>Kota</label>
              <select value={f.city} onChange={set('city')}>
                <option value="">Semua Kota</option>
                {cities.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label>Maksimal Harga</label>
              <select value={f.max} onChange={set('max')}>
                <option value="">Tanpa Batas</option>
                {[1000000, 1500000, 2000000, 3000000, 5000000].map((n) => (
                  <option key={n} value={n}>&le; Rp {(n / 1000000).toLocaleString('id-ID')} Jt/bln</option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label>Ketersediaan</label>
              <select value={f.available} onChange={set('available')}>
                <option value="">Semua Status</option>
                <option value="1">Hanya yang Kosong</option>
              </select>
            </div>
            <div className="field-group btn-col">
              <label className="btn-label-placeholder">&nbsp;</label>
              <button className="btn primary search-btn" type="submit">
                <Search size={16} />
                <span>Cari</span>
              </button>
            </div>
          </form>
        </div>

        {/* Catalog Section */}
        <div style={{ paddingTop: 36, paddingBottom: 60 }}>
          <div className="row between mb">
            <div>
              <h2>Katalog Properti</h2>
              <p className="muted small">Daftar kos dan kontrakan yang terdaftar di platform</p>
            </div>
            <div className="row gap-s">
              {(f.q || f.type || f.city || f.max || f.available) && (
                <button
                  className="btn sec sm"
                  onClick={() => {
                    const emptyF = { q: '', type: '', city: '', max: '', available: '' };
                    setF(emptyF);
                    load(emptyF);
                  }}
                >
                  Reset Filter
                </button>
              )}
              <span className="badge muted">
                {items.length} Unit Tersedia
              </span>
            </div>
          </div>

          {loading ? (
            <div className="empty card">
              <Building2 size={36} className="muted" style={{ margin: '0 auto 10px' }} />
              <p>Memuat daftar properti...</p>
            </div>
          ) : items.length === 0 ? (
            <div className="empty card">
              <Building2 size={36} className="muted" style={{ margin: '0 auto 10px' }} />
              <p>Tidak ada hunian yang cocok dengan pencarian Anda.</p>
              <button
                className="btn sec sm mt"
                onClick={() => {
                  const emptyF = { q: '', type: '', city: '', max: '', available: '' };
                  setF(emptyF);
                  load(emptyF);
                }}
              >
                Lihat Semua
              </button>
            </div>
          ) : (
            <div className="cards">
              {items.map((p) => (
                <PropertyCard key={p.id} p={p} />
              ))}
            </div>
          )}
        </div>
      </div>

      <Footer />
    </>
  );
}
