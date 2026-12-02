'use client';
import { useEffect, useState } from 'react';
import Badge from '@/components/Badge';
import { api } from '@/lib/api';
import { rupiah, tanggal } from '@/lib/format';
import { BedDouble, CheckCircle2, User, Calendar, Building2 } from 'lucide-react';

export default function Monitoring() {
  const [rooms, setRooms] = useState(null);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    api('/tenant/monitoring')
      .then((d) => setRooms(Array.isArray(d) ? d : []))
      .catch(() => setRooms([]));
  }, []);

  if (!rooms) return <div className="empty card">Memuat data ketersediaan kamar...</div>;

  const shown = rooms.filter((r) => !filter || r.status === filter);
  const groups = shown.reduce((a, r) => {
    (a[r.property_name] = a[r.property_name] || []).push(r);
    return a;
  }, {});
  const occ = rooms.filter((r) => r.status === 'occupied').length;

  return (
    <>
      <div className="mb">
        <h1>Monitoring Keterisian Kamar &amp; Rumah</h1>
        <p className="muted small">Pantau unit yang sedang dihuni, masa akhir sewa, dan unit yang siap ditawarkan</p>
      </div>

      <div className="stats">
        <div className="stat">
          <div className="row between mb-sm">
            <span className="l">Total Unit Kamar</span>
            <BedDouble size={18} className="muted" />
          </div>
          <div className="n">{rooms.length}</div>
        </div>
        <div className="stat">
          <div className="row between mb-sm">
            <span className="l">Sudah Disewa</span>
            <CheckCircle2 size={18} style={{ color: 'var(--bad)' }} />
          </div>
          <div className="n" style={{ color: 'var(--bad)' }}>{occ}</div>
        </div>
        <div className="stat">
          <div className="row between mb-sm">
            <span className="l">Masih Kosong</span>
            <CheckCircle2 size={18} style={{ color: 'var(--ok)' }} />
          </div>
          <div className="n" style={{ color: 'var(--ok)' }}>{rooms.length - occ}</div>
        </div>
      </div>

      <div className="tabs" style={{ maxWidth: 420 }}>
        {[
          ['', 'Semua Status'],
          ['occupied', 'Hanya Terisi'],
          ['available', 'Hanya Kosong'],
        ].map(([k, l]) => (
          <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
            {l}
          </button>
        ))}
      </div>

      {Object.keys(groups).length === 0 ? (
        <div className="card empty">
          <BedDouble size={36} className="muted" style={{ margin: '0 auto 10px' }} />
          <p>Belum ada kamar atau unit yang sesuai dengan filter.</p>
        </div>
      ) : (
        Object.entries(groups).map(([name, list]) => (
          <div className="card mb" key={name}>
            <div className="row between mb">
              <div className="row gap-s">
                <Building2 size={18} className="muted" />
                <h3>{name}</h3>
              </div>
              <span className="badge info">{list[0].type === 'kos' ? 'Kos' : 'Kontrakan'}</span>
            </div>

            <div className="cards" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 14 }}>
              {list.map((r) => {
                const isOcc = r.status === 'occupied';
                return (
                  <div
                    key={r.id}
                    style={{
                      border: `1px solid ${isOcc ? 'var(--bad-border)' : 'var(--ok-border)'}`,
                      borderRadius: 'var(--radius)',
                      padding: 16,
                      background: isOcc ? 'var(--bad-soft)' : 'var(--ok-soft)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div className="row between">
                      <b>{r.name}</b>
                      <Badge s={r.status} />
                    </div>
                    <div className="price small" style={{ fontSize: '0.95rem' }}>
                      {rupiah(r.price)}
                      <span className="price-unit"> /bln</span>
                    </div>

                    {isOcc && (
                      <div className="small mt-sm" style={{ borderTop: '1px solid rgba(0,0,0,0.06)', paddingTop: 8 }}>
                        <div className="row gap-xs">
                          <User size={13} className="muted" />
                          <b>{r.occupant || 'Penyewa Terdaftar'}</b>
                        </div>
                        {r.occupied_until && (
                          <div className="row gap-xs muted xs mt-sm">
                            <Calendar size={12} />
                            <span>s/d {tanggal(r.occupied_until)}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}
    </>
  );
}
