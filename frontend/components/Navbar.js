'use client';
import Link from 'next/link';
import { useApp } from '@/components/Providers';
import { img } from '@/lib/api';
import { Building2, LayoutDashboard, LogIn } from 'lucide-react';

export function Avatar({ user, size }) {
  const p = user?.photo;
  return p ? (
    <img src={img(p)} alt="" className={`avatar ${size || ''}`} />
  ) : (
    <div className={`avatar ${size || ''}`}>
      {(user?.name || '?')[0].toUpperCase()}
    </div>
  );
}

export default function Navbar() {
  const { user } = useApp();
  return (
    <header className="nav">
      <div className="container">
        <Link href="/" className="logo">
          <div className="logo-mark">
            <Building2 size={19} strokeWidth={2.2} />
          </div>
          <span>SIMKOS</span>
        </Link>
        <nav className="nav-links">
          {user ? (
            <Link href="/dashboard" className="btn sm">
              <LayoutDashboard size={15} />
              <span>Dashboard ({user.name.split(' ')[0]})</span>
            </Link>
          ) : (
            <Link href="/login" className="btn primary sm">
              <LogIn size={15} />
              <span>Masuk</span>
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <p className="muted small">
          &copy; {new Date().getFullYear()} SIMKOS &mdash; Sistem Informasi Manajemen Kos &amp; Kontrakan. Seluruh hak cipta dilindungi.
        </p>
      </div>
    </footer>
  );
}
