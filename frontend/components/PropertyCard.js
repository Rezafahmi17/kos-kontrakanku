'use client';
import { useState } from 'react';
import Link from 'next/link';
import { img } from '@/lib/api';
import { rupiah } from '@/lib/format';
import { MapPin, Star, Home, BedDouble } from 'lucide-react';
import { WhatsAppButton } from '@/components/WhatsApp';

export default function PropertyCard({ p }) {
  const [imgErr, setImgErr] = useState(false);
  const full = Number(p.available_rooms) === 0;

  return (
    <Link href={`/properti/${p.id}`} className="pcard">
      <div className="thumb">
        {p.cover && !imgErr ? (
          <img
            src={img(p.cover)}
            alt={p.name}
            loading="lazy"
            onError={() => setImgErr(true)}
          />
        ) : (
          <div className="thumb-placeholder">
            {p.type === 'kos' ? <BedDouble size={36} strokeWidth={1.5} /> : <Home size={36} strokeWidth={1.5} />}
            <span>{p.type === 'kos' ? 'Kos' : 'Kontrakan'}</span>
          </div>
        )}
        <span className="tag">{p.type === 'kos' ? 'Kos' : 'Kontrakan'}</span>
      </div>

      <div className="body">
        <div className="row between">
          <div className="row gap-xs muted xs">
            <MapPin size={13} style={{ flexShrink: 0, color: 'var(--accent)' }} />
            <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
              {p.city || 'Malang'}
            </span>
          </div>
          {p.rating ? (
            <div className="stars xs">
              <Star size={13} fill="#f59e0b" color="#f59e0b" />
              <b>{p.rating}</b>
              <span className="muted xs">({p.review_count})</span>
            </div>
          ) : null}
        </div>

        <h3 title={p.name}>{p.name}</h3>
        <p className="muted xs" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {p.address}
        </p>

        <div className="row between mt-sm">
          <div className="price">
            {p.min_price ? rupiah(p.min_price) : '-'}
            <span className="price-unit"> /bulan</span>
          </div>
        </div>

        <div className="row between" style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
          <span className={`badge ${full ? 'bad' : 'ok'}`}>
            {full ? 'Kamar Penuh' : `${p.available_rooms} unit kosong`}
          </span>
          {p.whatsapp && (
            <WhatsAppButton
              phone={p.whatsapp}
              text={`Halo Admin, saya tertarik dengan ${p.name}. Apakah unitnya masih tersedia?`}
              label="WhatsApp"
              size="sm"
            />
          )}
        </div>
      </div>
    </Link>
  );
}
