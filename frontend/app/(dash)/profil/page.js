'use client';
import { useState } from 'react';
import { Avatar } from '@/components/Navbar';
import { api, toForm } from '@/lib/api';
import { PASSWORD_POLICY_TEXT, validatePassword } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { Save, Camera, Lock, User, Mail, Phone } from 'lucide-react';

export default function Profil() {
  const { user, setUser, toast } = useApp();
  const [f, setF] = useState({
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    current_password: '',
    new_password: '',
  });
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    if (f.new_password) {
      const pwErr = validatePassword(f.new_password);
      if (pwErr) {
        toast(pwErr, 'bad');
        return;
      }
    }
    setBusy(true);
    try {
      const d = await api('/auth/profile', {
        method: 'PUT',
        form: toForm(f, { photo: photo ? [photo] : [] }),
      });
      setUser(d.user);
      setF({ ...f, current_password: '', new_password: '' });
      setPhoto(null);
      toast(d.message);
    } catch (e2) {
      toast(e2.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mb">
        <h1>Pengaturan Profil Akun</h1>
        <p className="muted small">Perbarui data kontak, foto avatar, serta keamanan kata sandi Anda</p>
      </div>

      <form className="card" style={{ maxWidth: 680 }} onSubmit={submit}>
        <div className="row gap-s mb-lg" style={{ alignItems: 'center' }}>
          {preview ? (
            <img src={preview} className="avatar lg" alt="" />
          ) : (
            <Avatar user={user} size="lg" />
          )}
          <div className="grow">
            <label className="row gap-s">
              <Camera size={15} />
              <span>Ganti Foto Avatar</span>
            </label>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const x = e.target.files[0];
                setPhoto(x);
                setPreview(x ? URL.createObjectURL(x) : null);
              }}
            />
            <div className="xs muted mt-sm">Format JPG, PNG, atau WEBP. Maksimal 5 MB.</div>
          </div>
        </div>

        <div className="grid2">
          <div className="field">
            <label>Nama Lengkap</label>
            <input required value={f.name} onChange={set('name')} />
          </div>
          <div className="field">
            <label>Nomor WhatsApp</label>
            <input value={f.phone} onChange={set('phone')} placeholder="08xxxxxxxxxx" />
          </div>
        </div>

        <div className="field">
          <label>Alamat Email</label>
          <input type="email" required value={f.email} onChange={set('email')} />
        </div>

        <div style={{ marginTop: 28, paddingTop: 20, borderTop: '1px solid var(--border)' }}>
          <div className="row gap-s mb">
            <Lock size={18} className="muted" />
            <h3>Ubah Kata Sandi (Opsional)</h3>
          </div>
          <div className="grid2">
            <div className="field">
              <label>Kata Sandi Saat Ini</label>
              <input
                type="password"
                placeholder="Kata sandi lama"
                value={f.current_password}
                onChange={set('current_password')}
              />
            </div>
            <div className="field">
              <label>Kata Sandi Baru</label>
              <input
                type="password"
                minLength={8}
                placeholder="Min. 8 karakter, huruf & angka"
                value={f.new_password}
                onChange={set('new_password')}
              />
              <div className="xs muted mt-sm">{PASSWORD_POLICY_TEXT}</div>
            </div>
          </div>
        </div>

        <div className="row mt">
          <button className="btn primary" disabled={busy} type="submit">
            <Save size={16} />
            <span>{busy ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
          </button>
        </div>
      </form>
    </>
  );
}
