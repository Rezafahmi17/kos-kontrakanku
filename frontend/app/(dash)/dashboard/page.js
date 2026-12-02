'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/components/Providers';
import { api } from '@/lib/api';
import { rupiah, tanggal } from '@/lib/format';
import {
  Users, Building2, BedDouble, ClipboardList, Wallet,
  AlertCircle, ArrowRight, TrendingUp, CheckCircle2, Wrench, MessageSquare
} from 'lucide-react';

function Stat({ n, l, icon: Icon, color }) {
  return (
    <div className="stat">
      <div className="row between mb-sm">
        <span className="l">{l}</span>
        {Icon && (
          <div style={{ color: color || 'var(--text-muted)' }}>
            <Icon size={18} />
          </div>
        )}
      </div>
      <div className="n" style={color ? { color } : undefined}>{n}</div>
    </div>
  );
}

function AdminDash() {
  const [s, setS] = useState(null);
  useEffect(() => {
    api('/admin/stats').then(setS).catch(() => {});
  }, []);

  if (!s) return <div className="empty">Memuat ringkasan admin...</div>;

  return (
    <>
      {s.tenants_pending > 0 && (
        <div className="alert">
          <AlertCircle size={18} />
          <div className="grow">
            Ada <b>{s.tenants_pending}</b> pendaftaran pemilik properti (tenan) yang menunggu persetujuan Anda.
          </div>
          <Link href="/admin/tenan" className="btn sm">
            <span>Tinjau Sekarang</span>
            <ArrowRight size={14} />
          </Link>
        </div>
      )}

      <div className="stats">
        <Stat n={s.tenants_active} l="Tenan Aktif" icon={Users} color="var(--ok)" />
        <Stat n={s.tenants_pending} l="Menunggu Konfirmasi" icon={AlertCircle} color="var(--warn)" />
        <Stat n={s.customers} l="Penyewa Terdaftar" icon={Users} />
        <Stat n={s.properties} l="Total Properti" icon={Building2} />
        <Stat n={`${s.rooms_occupied} / ${s.rooms}`} l="Hunian Terisi" icon={BedDouble} />
        <Stat n={s.bookings} l="Total Reservasi" icon={ClipboardList} />
        <Stat n={rupiah(s.revenue)} l="Pendapatan Lunas" icon={Wallet} color="var(--ok)" />
      </div>
    </>
  );
}

function TenantDash() {
  const [s, setS] = useState(null);
  useEffect(() => {
    api('/tenant/stats').then(setS).catch(() => {});
  }, []);

  if (!s) return <div className="empty">Memuat data operasional...</div>;
  const monthlyList = s.monthly || [];
  const max = Math.max(1, ...monthlyList.map((m) => Number(m.total || 0)));
  const occ = s.rooms ? Math.round((s.occupied / s.rooms) * 100) : 0;

  return (
    <>
      <div className="stats">
        <Stat n={s.properties} l="Properti Saya" icon={Building2} />
        <Stat n={s.rooms} l="Total Kamar / Unit" icon={BedDouble} />
        <Stat n={s.occupied} l="Unit Terisi" icon={CheckCircle2} color="var(--bad)" />
        <Stat n={s.available} l="Unit Kosong" icon={CheckCircle2} color="var(--ok)" />
        <Stat n={s.pending_bookings} l="Pesanan Menunggu" icon={ClipboardList} color="var(--warn)" />
        <Stat n={s.open_complaints} l="Pengaduan Terbuka" icon={AlertCircle} color="var(--bad)" />
        <Stat n={rupiah(s.revenue)} l="Total Pendapatan" icon={Wallet} color="var(--ok)" />
      </div>

      <div className="grid2">
        <div className="card">
          <div className="row between mb">
            <h3>Tingkat Okupansi Hunian</h3>
            <span className="badge info">{occ}% Terisi</span>
          </div>
          <div className="progress mt">
            <div style={{ width: `${occ}%` }} />
          </div>
          <p className="muted small mt">
            {s.occupied} dari {s.rooms} kamar saat ini telah ditempati oleh penyewa.
          </p>
        </div>

        <div className="card">
          <div className="row between mb">
            <h3>Tren Pendapatan (6 Bulan)</h3>
            <TrendingUp size={18} className="muted" />
          </div>
          {monthlyList.length ? (
            <div className="bars" style={{ marginBottom: 20 }}>
              {monthlyList.map((m) => (
                <div key={m.bulan} className="bar" style={{ height: `${(Number(m.total) / max) * 100}%` }}>
                  <span>{rupiah(m.total)}</span>
                  <em>{m.bulan}</em>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty">Belum ada riwayat transaksi pembayaran lunas.</div>
          )}
        </div>
      </div>
    </>
  );
}

function CustomerDash() {
  const [b, setB] = useState([]);
  useEffect(() => {
    api('/bookings').then(setB).catch(() => {});
  }, []);

  const active = b.filter((x) => x.status === 'approved');

  return (
    <>
      <div className="stats">
        <Stat n={b.length} l="Total Reservasi" icon={ClipboardList} />
        <Stat
          n={b.filter((x) => x.status === 'pending').length}
          l="Menunggu Konfirmasi"
          icon={AlertCircle}
          color="var(--warn)"
        />
        <Stat n={active.length} l="Sewa Aktif" icon={CheckCircle2} color="var(--ok)" />
      </div>

      <div className="card">
        <div className="row between mb">
          <h3>Sewa Aktif Saya</h3>
          <Link href="/" className="btn sm">
            <span>Cari Properti Lain</span>
            <ArrowRight size={14} />
          </Link>
        </div>
        {active.length === 0 ? (
          <div className="empty">Anda belum memiliki sewa kamar atau rumah yang aktif.</div>
        ) : (
          active.map((x) => (
            <div className="room wrap between" key={x.id}>
              <div>
                <b>{x.property_name} &bull; {x.room_name}</b>
                <div className="muted small mt-sm">
                  Periode sewa: {tanggal(x.start_date)} &mdash; {tanggal(x.end_date)}
                </div>
              </div>
              <div className="row gap-s wrap">
                <span className="badge ok">Aktif</span>
                <Link className="btn sec sm" href={`/pengaduan?property=${x.property_id}&room=${x.room_id}`}>
                  <Wrench size={13} />
                  <span>Lapor Kerusakan</span>
                </Link>
                <Link className="btn sec sm" href={`/chat?property=${x.property_id}`}>
                  <MessageSquare size={13} />
                  <span>Chat Pengelola</span>
                </Link>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
}

export default function Dashboard() {
  const { user } = useApp();
  return (
    <>
      <div className="mb-lg">
        <h1>Selamat Datang, {user.name}</h1>
        <p className="muted small">Pantau status, aktivitas dan transaksi Anda secara langsung</p>
      </div>
      {user.role === 'super_admin' && <AdminDash />}
      {user.role === 'tenant' && <TenantDash />}
      {user.role === 'customer' && <CustomerDash />}
    </>
  );
}
