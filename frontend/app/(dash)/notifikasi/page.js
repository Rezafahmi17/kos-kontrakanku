'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { waktu } from '@/lib/format';
import { Bell, CheckCheck } from 'lucide-react';

export default function Notifikasi() {
  const [d, setD] = useState({ items: [] });
  const load = () => api('/notifications').then(setD).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const readAll = async () => {
    await api('/notifications/read', { method: 'PUT' });
    load();
  };

  return (
    <>
      <div className="row between mb">
        <div>
          <h1>Pusat Pemberitahuan</h1>
          <p className="muted small">Informasi aktivitas akun, reservasi, pembayaran, dan pesan</p>
        </div>
        <button className="btn sec sm" onClick={readAll}>
          <CheckCheck size={16} />
          <span>Tandai Semua Dibaca</span>
        </button>
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {d.items.length === 0 ? (
          <div className="empty">
            <Bell size={36} className="muted" style={{ margin: '0 auto 10px' }} />
            <p>Tidak ada pemberitahuan baru saat ini.</p>
          </div>
        ) : (
          d.items.map((n) => (
            <Link
              key={n.id}
              href={n.link || '#'}
              className={`notif ${n.is_read ? '' : 'unread'}`}
            >
              <div className="row between">
                <div className="row gap-s">
                  {!n.is_read && (
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: 'var(--accent)',
                        display: 'inline-block',
                      }}
                    />
                  )}
                  <b>{n.title}</b>
                </div>
                <span className="muted xs">{waktu(n.created_at)}</span>
              </div>
              <p className="small muted mt-sm" style={{ paddingLeft: !n.is_read ? 16 : 0 }}>
                {n.body}
              </p>
            </Link>
          ))
        )}
      </div>
    </>
  );
}
