'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, toForm, img } from '@/lib/api';
import { useApp } from '@/components/Providers';
import { MapPin, Upload, X, Save, ArrowRight, Building2 } from 'lucide-react';

export default function PropertyForm({ initial }) {
  const { toast } = useApp();
  const router = useRouter();
  const edit = !!initial;
  const [f, setF] = useState({
    name: initial?.name || '',
    type: initial?.type || 'kos',
    description: initial?.description || '',
    address: initial?.address || '',
    city: initial?.city || '',
    latitude: initial?.latitude || '',
    longitude: initial?.longitude || '',
    whatsapp: initial?.whatsapp || '',
    rules: initial?.rules || '',
    facilities: initial ? initial.facilities.map((x) => x.name).join('\n') : '',
  });
  const [files, setFiles] = useState([]);
  const [photos, setPhotos] = useState(initial?.photos || []);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const form = toForm(f, { photos: files });
      const d = await api(
        edit ? `/tenant/properties/${initial.id}` : '/tenant/properties',
        { method: edit ? 'PUT' : 'POST', form }
      );
      toast(d.message);
      router.push(edit ? '/properti-saya' : `/properti-saya/${d.id}`);
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const delPhoto = async (id) => {
    try {
      await api(`/tenant/photos/${id}`, { method: 'DELETE' });
      setPhotos(photos.filter((p) => p.id !== id));
      toast('Foto berhasil dihapus');
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  const gps = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) => {
        setF({
          ...f,
          latitude: p.coords.latitude.toFixed(7),
          longitude: p.coords.longitude.toFixed(7),
        });
        toast('Koordinat lokasi saat ini berhasil diambil');
      },
      () => toast('Tidak dapat mendeteksi koordinat perangkat Anda', 'bad')
    );

  return (
    <form className="card" onSubmit={submit}>
      <div className="grid2">
        <div className="field">
          <label>Nama Kos / Kontrakan</label>
          <input
            required
            placeholder="Contoh: Kos Melati Asri"
            value={f.name}
            onChange={set('name')}
          />
        </div>
        <div className="field">
          <label>Tipe Properti</label>
          <select value={f.type} onChange={set('type')}>
            <option value="kos">Kos-kosan</option>
            <option value="kontrakan">Rumah Kontrakan</option>
          </select>
        </div>
      </div>

      <div className="grid2">
        <div className="field">
          <label>Alamat Lengkap</label>
          <input
            required
            placeholder="Jalan, nomor rumah, RT/RW, kelurahan"
            value={f.address}
            onChange={set('address')}
          />
        </div>
        <div className="field">
          <label>Kota / Kabupaten</label>
          <input
            placeholder="Contoh: Malang, Surabaya, Jakarta"
            value={f.city}
            onChange={set('city')}
          />
        </div>
      </div>

      <div className="grid3">
        <div className="field">
          <label>Latitude (Google Maps)</label>
          <input
            placeholder="-7.9797000"
            value={f.latitude}
            onChange={set('latitude')}
          />
        </div>
        <div className="field">
          <label>Longitude (Google Maps)</label>
          <input
            placeholder="112.6304000"
            value={f.longitude}
            onChange={set('longitude')}
          />
        </div>
        <div className="field">
          <label>&nbsp;</label>
          <button type="button" className="btn sec block" onClick={gps}>
            <MapPin size={15} />
            <span>Deteksi Posisi Saya</span>
          </button>
        </div>
      </div>

      <div className="field">
        <label>Nomor WhatsApp Pengelola (Format: 628xxxxxxxxxx)</label>
        <input
          placeholder="6281234567890"
          value={f.whatsapp}
          onChange={set('whatsapp')}
        />
      </div>

      <div className="field">
        <label>Deskripsi Properti</label>
        <textarea
          placeholder="Jelaskan kenyamanan, akses jalan, lingkungan sekitar, dan keunggulan properti..."
          value={f.description}
          onChange={set('description')}
        />
      </div>

      <div className="field">
        <label>Daftar Fasilitas (Pisahkan tiap baris baru atau tanda koma)</label>
        <textarea
          placeholder={'WiFi Cepat\nAC\nKamar Mandi Dalam\nKasur Springbed\nParkir Motor Luas\nDapur Bersama'}
          value={f.facilities}
          onChange={set('facilities')}
        />
      </div>

      <div className="field">
        <label>Tata Tertib &amp; Peraturan Hunian</label>
        <textarea
          placeholder="Contoh: Batas bertamu pukul 22.00, menjaga ketenangan, tidak membawa hewan peliharaan..."
          value={f.rules}
          onChange={set('rules')}
        />
      </div>

      <div className="field">
        <label>Foto Properti {edit ? '(Unggah foto tambahan)' : '(Pilih foto)'}</label>
        <input
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => setFiles(e.target.files)}
        />
        {photos.length > 0 && (
          <div className="photo-grid mt">
            {photos.map((p) => (
              <div className="ph" key={p.id}>
                <img src={img(p.path)} alt="" />
                <button
                  type="button"
                  onClick={() => delPhoto(p.id)}
                  title="Hapus foto ini"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="row mt">
        <button className="btn primary" disabled={busy} type="submit">
          <Save size={16} />
          <span>
            {busy ? 'Menyimpan...' : edit ? 'Simpan Pembaruan' : 'Simpan & Lanjutkan ke Kamar'}
          </span>
        </button>
      </div>
    </form>
  );
}
