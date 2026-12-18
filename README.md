# SIMKOS — Sistem Informasi Manajemen Kosan & Kontrakan

Struktur terpisah **frontend** (Next.js 14) dan **backend** (Node.js + Express) dengan database **PostgreSQL (Neon)** dan siap hosting di **Vercel**.

```
koskontrakkan/
├─ backend/    REST API (Express, pg/PostgreSQL, JWT, multer, nodemailer)
│  ├─ api/index.js          entry serverless untuk Vercel
│  ├─ vercel.json           routing Vercel untuk Express
│  ├─ schema.postgres.sql   skema database PostgreSQL (Neon)
│  ├─ scripts/setup-db.js   buat tabel + Super Admin + data demo
│  └─ src/{app.js,server.js,config,middleware,routes,utils}
└─ frontend/   Next.js 14 (App Router, JavaScript, responsif HP & Laptop)
```

## Menjalankan Lokal (dengan Neon PostgreSQL)
1. Buat database gratis di [Neon Console](https://console.neon.tech) lalu salin `DATABASE_URL`.
2. Salin `backend/.env.example` menjadi `backend/.env` dan isi `DATABASE_URL` serta `JWT_SECRET`.
3. Backend:
   ```bash
   cd backend
   npm install
   npm run db:setup     # sekali saja: buat tabel + Super Admin + data demo
   npm run dev
   ```
4. Frontend (terminal lain):
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
5. Buka `http://localhost:3000` (atau `http://<IP-LAPTOP>:3000` dari HP pada Wi-Fi yang sama).

## Hosting di Neon + Vercel
1. **Database di Neon (`https://console.neon.tech`)**:
   - Buat project baru (misal `simkos`, region Singapore).
   - Salin `DATABASE_URL` (`postgresql://...?sslmode=require`).
   - Jalankan `npm run db:setup` dari lokal (dengan `DATABASE_URL` Neon di `backend/.env`) **atau** jalankan isi file `backend/schema.postgres.sql` di **Neon SQL Editor**.
2. **Backend di Vercel (`https://vercel.com/new`)**:
   - Import repo GitHub `Rezafahmi17/kos-kontrakanku`.
   - Atur **Root Directory** = `backend`.
   - Tambahkan Environment Variables:
     - `DATABASE_URL` = *(connection string Neon)*
     - `JWT_SECRET` = *(teks acak panjang)*
     - `FRONTEND_URL` = *(URL frontend Vercel Anda)*
   - Klik **Deploy** &rarr; verifikasi `https://<backend-anda>.vercel.app/api/health` mengembalikan `{"status":"ok","database":"postgresql"}`.
3. **Frontend di Vercel (`https://vercel.com/new`)**:
   - Import repo yang sama sekali lagi.
   - Atur **Root Directory** = `frontend` (Framework: **Next.js**).
   - Tambahkan Environment Variable:
     - `BACKEND_URL` = `https://<backend-anda>.vercel.app`
   - Klik **Deploy**.

## Akun Demo (dibuat oleh `npm run db:setup`)
| Peran | Email | Sandi |
|---|---|---|
| Super Admin | `admin@simkos.com` | `admin123` |
| Admin Tenan | `tenan@simkos.com` | `tenan123` |
| Customer | `customer@simkos.com` | `customer123` |
| Tenan menunggu konfirmasi | `tenanbaru@simkos.com` | `tenan123` |
