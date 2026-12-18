'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken } from '@/lib/api';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export default function Providers({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    if (!getToken()) { setLoading(false); return; }
    api('/auth/me').then((d) => setUser(d.user)).catch(() => localStorage.removeItem('simkos_token')).finally(() => setLoading(false));
  }, []);

  const login = (token, u) => { localStorage.setItem('simkos_token', token); setUser(u); };
  const logout = () => {
    api('/auth/logout', { method: 'POST' }).catch(() => {}).finally(() => {
      localStorage.removeItem('simkos_token');
      setUser(null);
      window.location.href = '/';
    });
  };

  const toast = useCallback((message, type = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);

  return (
    <Ctx.Provider value={{ user, setUser, loading, login, logout, toast }}>
      {children}
      <div className="toasts">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.type}`}>{t.message}</div>)}
      </div>
    </Ctx.Provider>
  );
}
