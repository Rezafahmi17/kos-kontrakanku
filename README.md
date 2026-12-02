# SIMKOS — Sistem Informasi Manajemen Kosan & Kontrakan

Struktur terpisah **frontend** (Next.js) dan **backend** (Node.js + Express) dengan database **MySQL**.

```
koskontrakkan/
├─ backend/    REST API (Express, mysql2, JWT, multer, nodemailer)  → http://localhost:5000
│  ├─ schema.sql            skema database
│  ├─ scripts/setup-db.js   buat DB + super admin + data demo
│  └─ src/{config,middleware,routes,utils}
└─ frontend/   Next.js 14 (App Router, JavaScript)                  → http://localhost:3000
```

## Menjalankan
1. Nyalakan **MySQL** di XAMPP (port 3307; sesuaikan `backend/.env` bila berbeda).
2. Backend:
   ```
   cd backend
   npm install
   npm run db:setup     # sekali saja
   npm run dev
   ```
3. Frontend (terminal lain):
   ```
   cd frontend
   npm install
   npm run dev
   ```
4. Buka http://localhost:3000

## Akun demo
| Peran | Email | Sandi |
|---|---|---|
| Super Admin | admin@simkos.com | admin123 |
| Admin Tenan | tenan@simkos.com | tenan123 |
| Customer | customer@simkos.com | customer123 |
| Tenan menunggu konfirmasi | tenanbaru@simkos.com | tenan123 |

## Fitur sesuai kebutuhan
- **Super Admin**: login, profil (foto/email/sandi), konfirmasi/tolak/nonaktifkan akun tenan.
- **Dashboard umum**: katalog kos/kontrakan (foto, fasilitas, alamat, Google Maps, tautan & nomor WhatsApp).
- **Admin Tenan**: daftar akun, login, profil, upload foto/fasilitas/koordinat Google Maps, pantau kamar disewa vs kosong, tautan pengaduan fasilitas rusak → masuk email, koordinasi via WhatsApp, konfirmasi pemesanan.
- **Customer**: daftar, login, profil, jelajah katalog, lihat foto & fasilitas, pesan kamar, chat admin, transaksi (upload bukti bayar).

## Fitur tambahan (profesionalitas)
Pencarian & filter (jenis, kota, harga, ketersediaan), ulasan & rating, notifikasi in-app, dashboard statistik + grafik pendapatan, tingkat hunian, verifikasi pembayaran + kwitansi cetak, status pengaduan (baru/diproses/selesai), email otomatis (status akun, pemesanan, pengaduan), validasi bentrok pemesanan, JWT + bcrypt, batas ukuran & tipe upload.

## Email
Isi `SMTP_*` di `backend/.env` agar email terkirim. Jika kosong, isi email dicetak di console backend.
