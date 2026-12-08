'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useApp } from '@/components/Providers';
import { Avatar } from '@/components/Navbar';
import BrandLogo from '@/components/BrandLogo';
import { api } from '@/lib/api';
import {
  LayoutDashboard, UserCheck, User, Building2, BedDouble,
  ClipboardList, CreditCard, Wrench, MessageSquare, Share2,
  Search, Bell, LogOut, Menu, X, PanelLeftClose, PanelLeftOpen
} from 'lucide-react';

const MENU_ICONS = {
  dashboard: LayoutDashboard,
  tenan: UserCheck,
  profil: User,
  properti: Building2,
  monitoring: BedDouble,
  pesanan: ClipboardList,
  transaksi: CreditCard,
  pengaduan: Wrench,
  chat: MessageSquare,
  koordinasi: Share2,
  katalog: Search,
};

const MENUS = {
  super_admin: [
    { href: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { href: '/admin/tenan', label: 'Konfirmasi Tenan', icon: 'tenan' },
    { href: '/profil', label: 'Profil Saya', icon: 'profil' },
  ],
  tenant: [
    { href: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { href: '/properti-saya', label: 'Properti Saya', icon: 'properti' },
    { href: '/monitoring', label: 'Pantau Kamar', icon: 'monitoring' },
    { href: '/pesanan', label: 'Konfirmasi Pesanan', icon: 'pesanan', key: 'pesanan' },
    { href: '/transaksi', label: 'Data Transaksi', icon: 'transaksi' },
    { href: '/pengaduan', label: 'Pengaduan Fasilitas', icon: 'pengaduan', key: 'pengaduan' },
    { href: '/chat', label: 'Chat Penyewa', icon: 'chat', key: 'chat' },
    { href: '/profil', label: 'Profil Saya', icon: 'profil' },
  ],
  customer: [
    { href: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { href: '/', label: 'Cari Hunian', icon: 'katalog' },
    { href: '/pesanan', label: 'Pesanan Saya', icon: 'pesanan' },
    { href: '/transaksi', label: 'Riwayat Bayar', icon: 'transaksi' },
    { href: '/pengaduan', label: 'Lapor Kerusakan', icon: 'pengaduan' },
    { href: '/chat', label: 'Chat Pengelola', icon: 'chat', key: 'chat' },
    { href: '/profil', label: 'Profil Saya', icon: 'profil' },
  ],
};

const ROLE_LABEL = {
  super_admin: 'Super Admin',
  tenant: 'Admin Tenan',
  customer: 'Customer'
};

export default function DashLayout({ children }) {
  const { user, loading, logout } = useApp();
  const router = useRouter();
  const path = usePathname();
  const [counts, setCounts] = useState({});
  const [notif, setNotif] = useState({ unread: 0, unread_chat: 0 });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem('simkos_sidebar_collapsed') === '1') setCollapsed(true);
    } catch {}
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem('simkos_sidebar_collapsed', next ? '1' : '0'); } catch {}
      return next;
    });
  };

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [loading, user, router]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [path]);

  useEffect(() => {
    if (!user) return;
    const tick = async () => {
      try {
        const n = await api('/notifications');
        setNotif({ unread: n.unread, unread_chat: n.unread_chat });
        if (user.role === 'tenant') {
          const s = await api('/tenant/stats');
          setCounts({ pesanan: s.pending_bookings, pengaduan: s.open_complaints });
        }
      } catch {}
    };
    tick();
    const t = setInterval(tick, 10000);
    return () => clearInterval(t);
  }, [user, path]);

  if (loading || !user) {
    return <div className="empty" style={{ paddingTop: 140 }}>Memuat sesi Anda...</div>;
  }

  const menu = MENUS[user.role] || [];
  const count = (k) => (k === 'chat' ? notif.unread_chat : counts[k]);

  return (
    <div className={`shell ${collapsed ? 'collapsed' : ''}`}>
      {sidebarOpen && (
        <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />
      )}

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-head">
          <Link href="/" className="logo" style={{ color: '#fff' }} title="SIMKOS">
            <BrandLogo size={34} dark />
          </Link>
          <button
            type="button"
            className="mobile-menu-btn"
            style={{ color: '#fff' }}
            onClick={() => setSidebarOpen(false)}
            aria-label="Tutup Menu"
          >
            <X size={20} />
          </button>
        </div>

        <div className="sep">{ROLE_LABEL[user.role]}</div>

        {menu.map((item) => {
          const Icon = MENU_ICONS[item.icon] || LayoutDashboard;
          const isActive = path === item.href || (item.href !== '/' && item.href !== '/dashboard' && path.startsWith(item.href));
          const num = item.key ? count(item.key) : 0;
          return (
            <Link
              key={item.href + item.label}
              href={item.href}
              className={`item ${isActive ? 'on' : ''}`}
              data-tip={item.label}
              aria-label={item.label}
            >
              <Icon size={18} strokeWidth={isActive ? 2.2 : 1.8} style={{ flexShrink: 0 }} />
              <span className="item-label">{item.label}</span>
              {num > 0 && <span className="count">{num}</span>}
            </Link>
          );
        })}

        <div className="sidebar-bottom">
          <button
            type="button"
            onClick={logout}
            className="item logout-btn"
            data-tip="Keluar Akun"
            aria-label="Keluar Akun"
          >
            <LogOut size={18} style={{ flexShrink: 0 }} />
            <span className="item-label">Keluar Akun</span>
          </button>
        </div>
      </aside>

      <div className="shell-main">
        <div className="topbar">
          <div className="row gap-s">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Buka Menu"
            >
              <Menu size={22} />
            </button>
            <button
              type="button"
              className="sidebar-toggle-btn"
              onClick={toggleCollapsed}
              title={collapsed ? 'Buka Sidebar' : 'Tutup Sidebar'}
              aria-label={collapsed ? 'Buka Sidebar' : 'Tutup Sidebar'}
            >
              {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </button>
            <span className="small muted">Portal &bull; <b>{ROLE_LABEL[user.role]}</b></span>
          </div>

          <div className="row gap-s">
            <Link href="/notifikasi" className="btn sec sm" style={{ position: 'relative' }}>
              <Bell size={15} />
              {notif.unread > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: -4,
                    right: -4,
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: 'var(--bad)',
                    border: '2px solid #fff'
                  }}
                />
              )}
            </Link>
            <Link href="/profil" className="row gap-s" style={{ padding: '4px 8px', borderRadius: 'var(--radius)', border: '1px solid var(--border)' }}>
              <Avatar user={user} />
              <div className="small" style={{ lineHeight: 1.2 }}>
                <b>{user.name}</b>
                <div className="xs muted">{ROLE_LABEL[user.role]}</div>
              </div>
            </Link>
          </div>
        </div>

        <main className="content">{children}</main>
      </div>
    </div>
  );
}
