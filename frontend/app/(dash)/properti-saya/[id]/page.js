'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import PropertyForm from '@/components/PropertyForm';
import Badge from '@/components/Badge';
import { api } from '@/lib/api';
import { rupiah } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { ArrowLeft, Plus, BedDouble, Trash2, Edit3, CheckCircle2 } from 'lucide-react';

export default function KelolaProperti() {
  const routeParams = useParams();
  const id = routeParams?.id;
  const { toast } = useApp();
  const [p, setP] = useState(null);
  const [r, setR] = useState({ name: '', price: '', size: '', description: '' });
  const load = () => {
    if (!id) return;
    api(`/tenant/properties/${id}`)
      .then(setP)
      .catch((e) => toast(e.message, 'bad'));
  };

  useEffect(() => {
    if (id) load();
  }, [id]); // eslint-disable-line

  const addRoom = async (e) => {
    e.preventDefault();
    if (!id) return;
    try {
      await api(`/tenant/properties/${id}/rooms`, { method: 'POST', body: r });
      setR({ name: '', price: '', size: '', description: '' });
      toast('Kamar baru berhasil ditambahkan');
      load();
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  const toggle = async (room) => {
    const next = room.status === 'available' ? 'occupied' : 'available';
    await api(`/tenant/rooms/${room.id}`, { method: 'PUT', body: { status: next } });
    load();
  };

  const edit = async (room) => {
    const price = prompt('Perbarui harga sewa per bulan:', room.price);
    if (!price) return;
    await api(`/tenant/rooms/${room.id}`, { method: 'PUT', body: { price } });
    toast('Harga kamar diperbarui');
    load();
  };

  const del = async (room) => {
    if (!confirm(`Hapus ${room.name}?`)) return;
    try {
      await api(`/tenant/rooms/${room.id}`, { method: 'DELETE' });
      toast('Kamar berhasil dihapus');
      load();
    } catch (e) {
      toast(e.message, 'bad');
    }
  };

  if (!p) return <div className="empty card">Memuat rincian properti...</div>;

  return (
    <>
      <Link href="/properti-saya" className="row gap-s muted small mb">
        <ArrowLeft size={16} />
        <span>Kembali ke daftar properti</span>
      </Link>
      <div className="mb">
        <h1>Kelola: {p.name}</h1>
        <p className="muted small">Atur daftar kamar, ketersediaan, harga sewa, serta spesifikasi detail properti</p>
      </div>

      <div className="card mb">
        <div className="row between mb">
          <div className="row gap-s">
            <BedDouble size={20} className="muted" />
            <h2>Daftar Kamar / Unit ({p.rooms.length})</h2>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nama Kamar</th>
                <th>Dimensi / Ukuran</th>
                <th>Harga Sewa</th>
                <th>Status Keterisian</th>
                <th>Tindakan</th>
              </tr>
            </thead>
            <tbody>
              {p.rooms.map((x) => (
                <tr key={x.id}>
                  <td>
                    <b>{x.name}</b>
                    {x.description && <div className="muted xs mt-sm">{x.description}</div>}
                  </td>
                  <td className="small">{x.size || '-'}</td>
                  <td className="small"><b>{rupiah(x.price)}</b>/bln</td>
                  <td><Badge s={x.status} /></td>
                  <td>
                    <div className="row gap-s">
                      <button className="btn sec sm" onClick={() => toggle(x)}>
                        {x.status === 'available' ? 'Tandai Disewa' : 'Tandai Kosong'}
                      </button>
                      <button className="btn sec sm" onClick={() => edit(x)}>
                        <Edit3 size={13} />
                        <span>Harga</span>
                      </button>
                      <button className="btn danger sm" onClick={() => del(x)} title="Hapus Kamar">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form
          className="mt-lg"
          style={{ paddingTop: 20, borderTop: '1px solid var(--border)' }}
          onSubmit={addRoom}
        >
          <h4 className="mb">Tambah Kamar / Unit Baru</h4>
          <div className="grid3" style={{ gridTemplateColumns: '2fr 1fr 1fr 2fr auto', alignItems: 'end' }}>
            <div>
              <label>Nama Unit / Kamar</label>
              <input
                required
                value={r.name}
                onChange={(e) => setR({ ...r, name: e.target.value })}
                placeholder="Contoh: Kamar 101"
              />
            </div>
            <div>
              <label>Harga per Bulan</label>
              <input
                required
                type="number"
                value={r.price}
                onChange={(e) => setR({ ...r, price: e.target.value })}
                placeholder="1500000"
              />
            </div>
            <div>
              <label>Ukuran</label>
              <input
                value={r.size}
                onChange={(e) => setR({ ...r, size: e.target.value })}
                placeholder="3x4 m"
              />
            </div>
            <div>
              <label>Keterangan Tambahan</label>
              <input
                value={r.description}
                onChange={(e) => setR({ ...r, description: e.target.value })}
                placeholder="Lantai 1, jendela luar..."
              />
            </div>
            <button className="btn primary" type="submit">
              <Plus size={16} />
              <span>Tambah</span>
            </button>
          </div>
        </form>
      </div>

      <div className="mb">
        <h2>Data Utama, Lokasi &amp; Foto Properti</h2>
        <p className="muted small">Perbarui data yang tampil di katalog pencarian calon penyewa</p>
      </div>
      <PropertyForm initial={p} />
    </>
  );
}
