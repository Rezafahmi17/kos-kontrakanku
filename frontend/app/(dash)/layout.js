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
  Search, Bell, LogOut, Menu, X, PanelLeftClose, PanelLeftOpen, Shield, ShieldCheck, Database, FileSpreadsheet, BarChart3, Sparkles
} from 'lucide-react';

const MENU_ICONS = {
  dashboard: LayoutDashboard,
  tenan: UserCheck,
  akses: Shield,
  audit: ShieldCheck,
  datainduk: Database,
  tagihan: FileSpreadsheet,
  laporan: BarChart3,
  ai: Sparkles,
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

const ROLE_LABEL = {
  super_admin: 'Super Admin',
  tenant: 'Admin Tenan',
  customer: 'Customer',
};

function buildMenu(user) {
  const perms = new Set(Array.isArray(user?.permissions) ? user.permissions : []);
  const isTenant = perms.has('properties.manage') || perms.has('bookings.approve');
  const isCustomerOnly = user?.role === 'customer' && !perms.has('tenants.manage') && !isTenant;
  const items = [
    { href: '/dashboard', label: 'Dashboard', icon: 'dashboard', perm: 'dashboard.view' },
    ...(isCustomerOnly ? [{ href: '/', label: 'Cari Hunian', icon: 'katalog', perm: null }] : []),
    { href: '/admin/tenan', label: 'Konfirmasi Tenan', icon: 'tenan', perm: 'tenants.manage' },
    { href: '/admin/akses', label: 'Peran & Hak Akses', icon: 'akses', perm: 'roles.manage' },
    { href: '/admin/audit', label: 'Audit & Kepatuhan', icon: 'audit', perm: 'tenants.manage' },
    { href: '/admin/data-induk', label: 'Data Induk', icon: 'datainduk', perm: 'tenants.manage' },
    { href: '/tagihan', label: 'Tagihan Sewa', icon: 'tagihan', perm: 'dashboard.view' },
    { href: '/laporan', label: 'Laporan & Analitik', icon: 'laporan', perm: 'dashboard.view' },
    { href: '/asisten-ai', label: 'Asisten AI', icon: 'ai', perm: 'dashboard.view' },
    { href: '/properti-saya', label: 'Properti Saya', icon: 'properti', perm: 'properties.manage' },
    { href: '/monitoring', label: 'Pantau Kamar', icon: 'monitoring', perm: 'monitoring.view' },
    { href: '/pesanan', label: isTenant ? 'Konfirmasi Pesanan' : 'Pesanan Saya', icon: 'pesanan', key: isTenant ? 'pesanan' : undefined, perm: 'bookings.view' },
    { href: '/transaksi', label: isTenant ? 'Data Transaksi' : 'Riwayat Bayar', icon: 'transaksi', perm: 'transactions.view' },
    { href: '/pengaduan', label: isTenant ? 'Pengaduan Fasilitas' : 'Lapor Kerusakan', icon: 'pengaduan', key: isTenant ? 'pengaduan' : undefined, perm: 'complaints.view' },
    { href: '/chat', label: isTenant ? 'Chat Penyewa' : 'Chat Pengelola', icon: 'chat', key: 'chat', perm: 'chat.use' },
    { href: '/profil', label: 'Profil Saya', icon: 'profil', perm: 'profile.manage' },
  ];
  return items.filter((item) => !item.perm || perms.has(item.perm));
}

export default function DashLayout({ children }) {
  const { user, setUser, loading, logout } = useApp();
  const router = useRouter();
  const path = usePathname();
  const [counts, setCounts] = useState({});
  const [notif, setNotif] = useState({ unread: 0, unread_chat: 0 });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [lang, setLang] = useState('id');
  const [tMap, setTMap] = useState({});
  const [accessState, setAccessState] = useState({ checked: false, allowed: true, message: '' });

  useEffect(() => {
    if (!user) return;
    api('/ux/language')
      .then((d) => {
        const chosen = d?.preferred_lang || 'id';
        setLang(chosen);
        return api(`/ux/i18n?lang=${chosen}`);
      })
      .then((tr) => setTMap(tr?.messages || {}))
      .catch(() => {});
  }, [user?.id]);

  const toggleLanguage = async () => {
    const next = lang === 'id' ? 'en' : 'id';
    setLang(next);
    try {
      await api('/ux/language', { method: 'PUT', body: { lang: next } });
      const tr = await api(`/ux/i18n?lang=${next}`);
      setTMap(tr?.messages || {});
    } catch {}
  };

  const t = (key, fallback) => tMap[key] || fallback;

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

  // Fitur 16: Cek izin akses halaman langsung ke server pada setiap perpindahan alamat
  useEffect(() => {
    if (!user) return;
    let active = true;
    setAccessState((s) => ({ ...s, checked: false }));
    api(`/auth/check-access?path=${encodeURIComponent(path)}`)
      .then((d) => {
        if (!active) return;
        setAccessState({ checked: true, allowed: true, message: '' });
        if (Array.isArray(d.permissions)) {
          setUser((prev) => {
            if (!prev) return prev;
            const same =
              JSON.stringify(prev.permissions || []) === JSON.stringify(d.permissions) &&
              JSON.stringify(prev.roles || []) === JSON.stringify(d.roles || []);
            return same ? prev : { ...prev, permissions: d.permissions, roles: d.roles };
          });
        }
      })
      .catch((e) => {
        if (!active) return;
        setAccessState({
          checked: true,
          allowed: false,
          message: e.message || 'Akses ditolak: Anda tidak memiliki izin membuka halaman ini.',
        });
      });
    return () => { active = false; };
  }, [user?.id, path]);

  useEffect(() => {
    if (!user) return;
    const tick = async () => {
      try {
        const n = await api('/notifications');
        setNotif({ unread: n.unread, unread_chat: n.unread_chat });
        if ((user.permissions || []).includes('bookings.approve')) {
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

  const menu = buildMenu(user);
  const count = (k) => (k === 'chat' ? notif.unread_chat : counts[k]);
  const roleLabelText =
    Array.isArray(user.roles) && user.roles.length
      ? user.roles.map((r) => ROLE_LABEL[r] || r).join(' + ')
      : ROLE_LABEL[user.role] || user.role;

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

        <div className="sep">{roleLabelText}</div>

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
            <span className="item-label">{t('nav.logout', 'Keluar Akun')}</span>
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
            <span className="small muted">Portal &bull; <b>{roleLabelText}</b></span>
          </div>

          <div className="row gap-s">
            <button
              type="button"
              className="btn sec sm"
              onClick={toggleLanguage}
              aria-label="Ganti Bahasa"
              title="Ganti Bahasa (ID / EN)"
            >
              {lang.toUpperCase()}
            </button>
            <Link href="/notifikasi" className="btn sec sm" aria-label="Notifikasi" style={{ position: 'relative' }}>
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
                <div className="xs muted">{roleLabelText}</div>
              </div>
            </Link>
          </div>
        </div>

        <main id="main-content" tabIndex={-1} className="content">
          {!accessState.checked ? (
            <div className="empty">Memeriksa izin akses...</div>
          ) : !accessState.allowed ? (
            <div className="card" style={{ maxWidth: 520, margin: '40px auto', textAlign: 'center', padding: 32 }}>
              <Shield size={36} style={{ margin: '0 auto 12px', color: 'var(--bad)' }} />
              <h2>403 &mdash; Akses Ditolak</h2>
              <p className="muted small mt-sm mb">{accessState.message}</p>
              <Link href="/dashboard" className="btn primary sm">Kembali ke Dashboard</Link>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
