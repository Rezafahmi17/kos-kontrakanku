'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { ArrowRight, XCircle, AlertTriangle, Loader2 } from 'lucide-react';

const PRESET_ACCOUNTS = [
  { name: 'Budi Santoso', email: 'budi.santoso@gmail.com' },
  { name: 'Siti Rahayu', email: 'siti.rahayu@gmail.com' },
];

export default function GoogleOAuthConsentPage() {
  const router = useRouter();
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
      const d = await api('/auth/oauth/google/authorize', {
        method: 'POST',
        body: { state: stateToken, email: targetEmail, name: targetName },
      });
      router.replace(`/login?oauth=google&code=${encodeURIComponent(d.code)}&state=${encodeURIComponent(d.state)}`);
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
    router.replace(`/login?oauth=google&error=${encodeURIComponent(errorCode)}&state=${encodeURIComponent(stateToken)}`);
  };

  return (
    <main className="auth-wrap">
      <div className="card auth-card" style={{ maxWidth: 440 }}>
        <div className="row gap-s mb" style={{ alignItems: 'center' }}>
          <svg width="24" height="24" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8c-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039L38.802 8.841C34.553 4.806 29.613 2.5 24 2.5C11.983 2.5 2.5 11.983 2.5 24s9.483 21.5 21.5 21.5S45.5 36.017 45.5 24c0-1.538-.135-3.022-.389-4.417z" />
            <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12.5 24 12.5c3.059 0 5.842 1.154 7.961 3.039l5.839-5.841C34.553 4.806 29.613 2.5 24 2.5C16.318 2.5 9.642 6.723 6.306 14.691z" />
            <path fill="#4CAF50" d="M24 45.5c5.613 0 10.553-2.306 14.802-6.341l-5.839-5.841C30.842 35.846 27.059 38 24 38c-5.039 0-9.345-2.608-11.124-6.481l-6.571 4.819C9.642 41.277 16.318 45.5 24 45.5z" />
            <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571l5.839 5.841C44.196 35.123 45.5 29.837 45.5 24c0-1.538-.135-3.022-.389-4.417z" />
          </svg>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Masuk dengan Google</h2>
            <p className="muted xs" style={{ margin: 0 }}>SIMKOS meminta akses nama dan alamat email Google Anda</p>
          </div>
        </div>

        {err && <div className="badge bad mb" style={{ display: 'block', padding: '10px 12px' }}>{err}</div>}

        <div className="mb">
          <div className="xs muted mb-sm">Pilih akun cepat atau masukkan akun Google Anda:</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {PRESET_ACCOUNTS.map((acc) => (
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
            <label>Email Google</label>
            <input
              type="email"
              required
              placeholder="nama@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Nama Lengkap</label>
            <input
              type="text"
              placeholder="Nama di akun Google"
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
          <button
            type="button"
            className="btn ghost sm"
            disabled={busy}
            onClick={() => handleAbort('access_denied')}
          >
            <XCircle size={14} />
            <span>Batalkan</span>
          </button>
          <button
            type="button"
            className="btn danger sm"
            disabled={busy}
            onClick={() => handleAbort('temporarily_unavailable')}
          >
            <AlertTriangle size={14} />
            <span>Simulasi Gagal Penyedia</span>
          </button>
        </div>
      </div>
    </main>
  );
}
