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
};
