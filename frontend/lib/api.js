export const getApiBase = () => {
  const envUrl = (process.env.NEXT_PUBLIC_API_URL || '').trim().replace(/\/$/, '');
  if (envUrl && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(envUrl)) {
    return envUrl;
  }
  // Same-origin proxy (Next.js rewrites -> backend port 5000) agar berjalan mulus
  // di laptop (localhost), HP lewat Wi-Fi (IP LAN), maupun tunnel/domain publik.
  return '';
};

export const API = getApiBase();

export const img = (p) =>
  !p ? null : p.startsWith('http://') || p.startsWith('https://') ? p : `${getApiBase()}/uploads/${p}`;

export function getToken() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('simkos_token');
}

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) {
    payload = form;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const baseUrl = getApiBase();
  let res;
  try {
    res = await fetch(`${baseUrl}/api${path}`, { method, headers, body: payload });
  } catch {
    throw new Error('Tidak dapat terhubung ke server. Pastikan backend berjalan dan perangkat terhubung ke jaringan yang sama.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'Terjadi kesalahan');
  return data;
}

// Bangun FormData dari objek (abaikan nilai kosong undefined/null)
export function toForm(obj, files = {}) {
  const fd = new FormData();
  Object.entries(obj).forEach(([k, v]) => {
    if (v !== undefined && v !== null) fd.append(k, v);
  });
  Object.entries(files).forEach(([k, list]) => {
    Array.from(list || []).forEach((f) => fd.append(k, f));
  });
  return fd;
}
