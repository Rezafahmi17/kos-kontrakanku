'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, img } from '@/lib/api';
import { rupiah } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { Plus, Building2, BedDouble, Home, MapPin, Eye, Settings, Trash2 } from 'lucide-react';

export default function PropertiSaya() {
  const { toast } = useApp();
  const [list, setList] = useState(null);
  const load = () =>
    api('/tenant/properties')
      .then((d) => setList(Array.isArray(d) ? d : []))
      .catch((e) => toast(e.message, 'bad'));

  useEffect(() => {
    load();
  }, []); // eslint-disable-line

  const del = async (p) => {
    if (!confirm(`Hapus "${p.name}" beserta seluruh data kamar dan pemesanannya?`)) return;
    try {
      await api(`/tenant/properties/${p.id}`, { method: 'DELETE' });
      toast('Properti berhasil dihapus');
      load();
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  return (
    <>
      <div className="row between mb">
        <div>
          <h1>Manajemen Kos &amp; Kontrakan</h1>
          <p className="muted small">Kelola unit, perbarui informasi fasilitas, dan pantau status keterisian</p>
        </div>
        <Link href="/properti-saya/baru" className="btn primary">
          <Plus size={16} />
          <span>Tambah Properti Baru</span>
        </Link>
      </div>

      {!list ? (
        <div className="empty card">Memuat daftar properti Anda...</div>
      ) : list.length === 0 ? (
        <div className="card empty">
          <Building2 size={40} className="muted" style={{ margin: '0 auto 12px' }} />
          <p>Anda belum memiliki properti yang didaftarkan.</p>
          <Link href="/properti-saya/baru" className="btn primary mt">
            <Plus size={16} />
            <span>Daftarkan Properti Pertama</span>
          </Link>
        </div>
      ) : (
        <div className="cards">
          {list.map((p) => (
            <div key={p.id} className="pcard">
              <div className="thumb">
                {p.cover ? (
                  <img src={img(p.cover)} alt="" />
                ) : (
                  <div className="thumb-placeholder">
                    {p.type === 'kos' ? <BedDouble size={36} strokeWidth={1.5} /> : <Home size={36} strokeWidth={1.5} />}
                    <span>{p.type === 'kos' ? 'Kos' : 'Kontrakan'}</span>
                  </div>
                )}
                <span className="tag">{p.type === 'kos' ? 'Kos' : 'Kontrakan'}</span>
              </div>
              <div className="body">
                <h3>{p.name}</h3>
                <div className="row gap-xs muted small">
                  <MapPin size={14} style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.address}
                  </span>
                </div>
                <div className="price mt-sm">
                  {p.min_price ? rupiah(p.min_price) : '-'}
                  <span className="price-unit"> /bulan</span>
                </div>
                <div className="row gap-s mt-sm">
                  <span className="badge ok">{p.available_rooms} unit kosong</span>
                  <span className="badge bad">{p.total_rooms - p.available_rooms} terisi</span>
                </div>
                <div className="row gap-s mt" style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
                  <Link href={`/properti-saya/${p.id}`} className="btn sm grow">
                    <Settings size={14} />
                    <span>Kelola Unit</span>
                  </Link>
                  <Link href={`/properti/${p.id}`} className="btn sec sm" target="_blank">
                    <Eye size={14} />
                    <span>Lihat</span>
                  </Link>
                  <button className="btn danger sm" onClick={() => del(p)} title="Hapus Properti">
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
