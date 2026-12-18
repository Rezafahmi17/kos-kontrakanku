export const rupiah = (n) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(n || 0));

export const tanggal = (d) =>
  d ? new Date(String(d).replace(' ', 'T')).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';

export const waktu = (d) =>
  d ? new Date(String(d).replace(' ', 'T')).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

export const waLink = (num, text = '') => {
  let n = String(num || '').replace(/\D/g, '');
  if (n.startsWith('0')) n = '62' + n.slice(1);
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
};

export const mapsLink = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
export const mapsEmbed = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}&z=16&output=embed`;

export const STATUS = {
  pending: ['Menunggu', 'warn'], approved: ['Dikonfirmasi', 'ok'], rejected: ['Ditolak', 'bad'],
  cancelled: ['Dibatalkan', 'muted'], completed: ['Selesai', 'info'],
  paid: ['Lunas', 'ok'], active: ['Aktif', 'ok'], suspended: ['Nonaktif', 'bad'],
  open: ['Baru', 'warn'], in_progress: ['Diproses', 'info'], resolved: ['Selesai', 'ok'],
  available: ['Kosong', 'ok'], occupied: ['Disewa', 'bad'],
  success: ['Berhasil', 'ok'], failed: ['Gagal', 'bad'],
};

const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwerty123', 'qwertyui', 'abc12345', 'admin123', 'admin1234', 'simkos123',
  'iloveyou1', 'welcome1', 'rahasia1', 'rahasiaku1', 'letmein1', 'monkey12', 'test1234',
]);

export const PASSWORD_POLICY_TEXT =
  'Minimal 8 karakter, wajib campuran huruf & angka, dan bukan kata sandi umum.';

export function validatePassword(password) {
  const val = String(password || '');
  if (val.length < 8) return 'Kata sandi minimal 8 karakter';
  if (!/[A-Za-z]/.test(val) || !/\d/.test(val)) return 'Kata sandi wajib berisi campuran huruf dan angka';
  if (COMMON_PASSWORDS.has(val.toLowerCase())) return 'Kata sandi terlalu umum dan mudah ditebak, gunakan kombinasi lain';
  return null;
}
