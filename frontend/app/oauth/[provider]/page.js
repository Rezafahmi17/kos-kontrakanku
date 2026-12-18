'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { ArrowRight, XCircle, AlertTriangle, Loader2 } from 'lucide-react';

const PROVIDER_META = {
  google: {
    label: 'Google',
    placeholder: 'nama@gmail.com',
    presets: [
      { name: 'Budi Santoso', email: 'budi.santoso@gmail.com' },
      { name: 'Siti Rahayu', email: 'siti.rahayu@gmail.com' },
    ],
  },
  facebook: {
    label: 'Facebook',
    placeholder: 'nama@facebook.com',
    presets: [
      { name: 'Rina Wijaya', email: 'rina.wijaya@facebook.com' },
      { name: 'Budi Santoso', email: 'budi.santoso@gmail.com' },
    ],
  },
  x: {
    label: 'X',
    placeholder: 'nama@x.com',
    presets: [
      { name: 'Dimas Pratama', email: 'dimas.pratama@x.com' },
      { name: 'Budi Santoso', email: 'budi.santoso@gmail.com' },
    ],
  },
};

export default function OAuthConsentPage() {
  const params = useParams();
  const router = useRouter();
  const provider = String(params?.provider || 'google').toLowerCase();
  const meta = PROVIDER_META[provider] || PROVIDER_META.google;

  const [stateToken, setStateToken] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    setStateToken(sp.get('state') || '');
  }, []);

  const authorizeWith = async (targetEmail, targetName) => {
    setErr('');
    if (!stateToken) {
      setErr('Parameter state OAuth tidak ditemukan. Silakan mulai dari halaman login.');
      return;
    }
    setBusy(true);
    try {
      const d = await api(`/auth/oauth/${provider}/authorize`, {
        method: 'POST',
        body: { state: stateToken, email: targetEmail, name: targetName },
      });
      router.replace(`/login?oauth=${provider}&code=${encodeURIComponent(d.code)}&state=${encodeURIComponent(d.state)}`);
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    authorizeWith(email, name);
  };

  const handleAbort = (errorCode) => {
    router.replace(`/login?oauth=${provider}&error=${encodeURIComponent(errorCode)}&state=${encodeURIComponent(stateToken)}`);
  };

  return (
    <main className="auth-wrap">
      <div className="card auth-card" style={{ maxWidth: 440 }}>
        <div className="mb">
          <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Masuk dengan {meta.label}</h2>
          <p className="muted xs" style={{ margin: '4px 0 0' }}>
            SIMKOS meminta akses nama dan alamat email akun {meta.label} Anda
          </p>
        </div>

        {err && <div className="badge bad mb" style={{ display: 'block', padding: '10px 12px' }}>{err}</div>}

        <div className="mb">
          <div className="xs muted mb-sm">Pilih akun cepat atau masukkan email {meta.label}:</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {meta.presets.map((acc) => (
              <button
                key={acc.email}
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => authorizeWith(acc.email, acc.name)}
                style={{ justifyContent: 'space-between', textAlign: 'left', padding: '10px 14px' }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>{acc.name}</div>
                  <div className="xs muted">{acc.email}</div>
                </div>
                <ArrowRight size={15} />
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ borderTop: '1px solid var(--border)', paddingTop: 16 }}>
          <div className="field">
            <label>Email {meta.label}</label>
            <input
              type="email"
              required
              placeholder={meta.placeholder}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Nama Lengkap</label>
            <input
              type="text"
              placeholder={`Nama di akun ${meta.label}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <button type="submit" className="btn primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? <Loader2 size={16} className="au-spin" /> : null}
            <span>Lanjutkan ke SIMKOS</span>
          </button>
        </form>

        <div className="row gap-s mt" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 14 }}>
          <button type="button" className="btn ghost sm" disabled={busy} onClick={() => handleAbort('access_denied')}>
            <XCircle size={14} />
            <span>Batalkan</span>
          </button>
          <button type="button" className="btn danger sm" disabled={busy} onClick={() => handleAbort('temporarily_unavailable')}>
            <AlertTriangle size={14} />
            <span>Simulasi Gagal</span>
          </button>
        </div>
      </div>
    </main>
  );
}
