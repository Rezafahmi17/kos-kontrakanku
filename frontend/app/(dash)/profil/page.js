'use client';
import { useEffect, useState } from 'react';
import { Avatar } from '@/components/Navbar';
import Badge from '@/components/Badge';
import { api, toForm } from '@/lib/api';
import { PASSWORD_POLICY_TEXT, validatePassword, waktu } from '@/lib/format';
import { useApp } from '@/components/Providers';
import { Save, Camera, Lock, History, ShieldAlert, Monitor, Link2, Unlink } from 'lucide-react';

export default function Profil() {
  const { user, setUser, logout, toast } = useApp();
  const [f, setF] = useState({
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    current_password: '',
    new_password: '',
    two_factor_enabled: Number(user.two_factor_enabled ?? 1) === 1,
  });
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  const [history, setHistory] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [identities, setIdentities] = useState([]);
  const [socialHistory, setSocialHistory] = useState([]);
  const [linkForm, setLinkForm] = useState({ provider: 'google', provider_user_id: '', provider_email: '' });
  const [scope, setScope] = useState('mine');

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    const qs = scope === 'all' && user.role === 'super_admin' ? '?all=1' : '';
    api(`/auth/login-history${qs}`)
      .then((d) => setHistory(Array.isArray(d) ? d : []))
      .catch(() => setHistory([]));
  }, [scope, user.role]);

  const loadSocial = () => {
    api('/auth/external-identities')
      .then((d) => setIdentities(Array.isArray(d) ? d : []))
      .catch(() => setIdentities([]));
    api('/auth/external-identities/history')
      .then((d) => setSocialHistory(Array.isArray(d) ? d : []))
      .catch(() => setSocialHistory([]));
  };

  useEffect(() => {
    api('/auth/sessions')
      .then((d) => setSessions(Array.isArray(d) ? d : []))
      .catch(() => setSessions([]));
    loadSocial();
  }, []);

  const linkProvider = async (e) => {
    e.preventDefault();
    try {
      const d = await api('/auth/external-identities/link', { method: 'POST', body: linkForm });
      toast(d.message);
      setLinkForm({ ...linkForm, provider_user_id: '', provider_email: '' });
      loadSocial();
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  const unlinkProvider = async (id) => {
    try {
      const d = await api(`/auth/external-identities/${id}`, { method: 'DELETE' });
      toast(d.message);
      loadSocial();
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

  const logoutAll = async () => {
    if (!confirm('Akhiri semua sesi aktif di seluruh perangkat (termasuk perangkat ini)?')) return;
    try {
      const d = await api('/auth/logout-all', { method: 'POST' });
      toast(d.message);
      localStorage.removeItem('simkos_token');
      window.location.href = '/login';
    } catch (e2) {
      toast(e2.message, 'bad');
    }
  };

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
        form: toForm(
          { ...f, two_factor_enabled: f.two_factor_enabled ? '1' : '0' },
          { photo: photo ? [photo] : [] }
        ),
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
        <p className="muted small">Perbarui data kontak, foto avatar, keamanan kata sandi, dan pantau riwayat masuk</p>
      </div>

      <form className="card mb" style={{ maxWidth: 680 }} onSubmit={submit}>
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
            <div className="xs muted mt-sm">Format JPG, PNG, atau WEBP. Maksimal 4 MB.</div>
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
            <h3>{Number(user.has_password ?? 1) === 1 ? 'Ubah Kata Sandi (Opsional)' : 'Buat Kata Sandi Akun (Belum Diatur)'}</h3>
          </div>
          <div className="grid2">
            {Number(user.has_password ?? 1) === 1 && (
              <div className="field">
                <label>Kata Sandi Saat Ini</label>
                <input
                  type="password"
                  placeholder="Kata sandi lama"
                  value={f.current_password}
                  onChange={set('current_password')}
                />
              </div>
            )}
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
          <label className="row gap-s mt-sm" style={{ cursor: 'pointer', fontWeight: 500 }}>
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={f.two_factor_enabled}
              onChange={(e) => setF({ ...f, two_factor_enabled: e.target.checked })}
            />
            <span>Aktifkan Verifikasi 2 Langkah (kode OTP sekali pakai saat masuk)</span>
          </label>
        </div>

        <div className="row mt">
          <button className="btn primary" disabled={busy} type="submit">
            <Save size={16} />
            <span>{busy ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
          </button>
        </div>
      </form>

      <div className="card mb">
        <div className="row between wrap mb">
          <div className="row gap-s">
            <Monitor size={18} className="muted" />
            <div>
              <h3>Sesi Aktif ({sessions.length} perangkat)</h3>
              <p className="muted xs">Daftar sesi masuk yang masih aktif sebelum kedaluwarsa</p>
            </div>
          </div>
          <button type="button" className="btn danger sm" onClick={logoutAll}>
            <ShieldAlert size={14} />
            <span>Keluar dari Semua Perangkat</span>
          </button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Perangkat</th>
                <th>Alamat IP</th>
                <th>Masuk Pada</th>
                <th>Kedaluwarsa</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="small">
                    <b>{s.device || '-'}</b>{' '}
                    {s.is_current && <span className="badge ok">Perangkat Ini</span>}
                  </td>
                  <td className="small"><code>{s.ip_address || '-'}</code></td>
                  <td className="small muted">{waktu(s.created_at)}</td>
                  <td className="small muted">{waktu(s.expires_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {sessions.length === 0 && <div className="empty">Tidak ada sesi aktif.</div>}
        </div>
      </div>

      <div className="card mb">
        <div className="row between wrap mb">
          <div className="row gap-s">
            <Link2 size={18} className="muted" />
            <div>
              <h3>Akun Sosial Terhubung ({identities.length})</h3>
              <p className="muted xs">Tautkan penyedia eksternal (Google, Facebook, X) ke akun lokal Anda</p>
            </div>
          </div>
        </div>
        {identities.length > 0 && (
          <div className="table-wrap mb">
            <table>
              <thead>
                <tr>
                  <th>Penyedia</th>
                  <th>ID Penyedia</th>
                  <th>Email</th>
                  <th>Ditautkan</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {identities.map((item) => (
                  <tr key={item.id}>
                    <td className="small"><b style={{ textTransform: 'uppercase' }}>{item.provider}</b></td>
                    <td className="small"><code>{item.provider_user_id}</code></td>
                    <td className="small muted">{item.provider_email || '-'}</td>
                    <td className="small muted">{waktu(item.created_at)}</td>
                    <td>
                      <button type="button" className="btn ghost sm" onClick={() => unlinkProvider(item.id)}>
                        <Unlink size={13} />
                        <span>Putus</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <form onSubmit={linkProvider} className="grid3" style={{ alignItems: 'end', gap: 10 }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Penyedia</label>
            <select value={linkForm.provider} onChange={(e) => setLinkForm({ ...linkForm, provider: e.target.value })}>
              <option value="google">Google</option>
              <option value="facebook">Facebook</option>
              <option value="x">X</option>
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>ID Pengguna di Penyedia</label>
            <input
              required
              placeholder="Contoh: fb-123456789"
              value={linkForm.provider_user_id}
              onChange={(e) => setLinkForm({ ...linkForm, provider_user_id: e.target.value })}
            />
          </div>
          <button type="submit" className="btn primary">
            <Link2 size={15} />
            <span>Tautkan Akun</span>
          </button>
        </form>

        {socialHistory.length > 0 && (
          <div className="mt">
            <div className="xs muted mb-sm">Riwayat penautan &amp; pelepasan akun sosial:</div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Aktivitas</th>
                  </tr>
                </thead>
                <tbody>
                  {socialHistory.map((sh) => (
                    <tr key={sh.id}>
                      <td className="small muted">{waktu(sh.created_at)}</td>
                      <td className="small"><code>{sh.action}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="row between wrap mb">
          <div className="row gap-s">
            <History size={18} className="muted" />
            <div>
              <h3>Riwayat Masuk Akun</h3>
              <p className="muted xs">Catatan waktu, alamat jaringan (IP), perangkat, dan status setiap percobaan masuk</p>
            </div>
          </div>
          {user.role === 'super_admin' && (
            <div className="tabs" style={{ marginBottom: 0 }}>
              <button type="button" className={scope === 'mine' ? 'on' : ''} onClick={() => setScope('mine')}>
                Akun Saya
              </button>
              <button type="button" className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>
                Semua Pengguna
              </button>
            </div>
          )}
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Waktu</th>
                {scope === 'all' && <th>Pengguna / Email</th>}
                <th>Alamat Jaringan (IP)</th>
                <th>Perangkat</th>
                <th>Hasil</th>
                <th>Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {(history || []).map((h) => (
                <tr key={h.id}>
                  <td className="small">{waktu(h.created_at)}</td>
                  {scope === 'all' && (
                    <td className="small">
                      <b>{h.user_name || '-'}</b>
                      <div className="muted xs">{h.email}</div>
                    </td>
                  )}
                  <td className="small"><code>{h.ip_address || '-'}</code></td>
                  <td className="small">{h.device || '-'}</td>
                  <td><Badge s={h.result} /></td>
                  <td className="small muted">{h.reason || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {history && history.length === 0 && (
            <div className="empty">Belum ada riwayat masuk yang tercatat.</div>
          )}
        </div>
      </div>
    </>
  );
}
