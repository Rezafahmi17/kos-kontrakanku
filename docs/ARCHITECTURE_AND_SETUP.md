# Arsitektur Sistem & Panduan Pemasangan SIMKOS (Fitur 80)

## 1. Diagram Arsitektur & Alur Data

```mermaid
flowchart LR
  User["Browser HP / Laptop"] -->|HTTPS| FE["Frontend Next.js 14 (Vercel)"]
  FE -->|REST API + JWT Bearer| API["Backend Express.js (Vercel / Node.js)"]
  API -->|Cache Hit / TTL| Cache["Query Cache In-Memory"]
  API -->|Write / Transaction| Primary[("PostgreSQL Primary (Neon)")]
  API -->|Read Query| Replica[("PostgreSQL Read Replica / Read Pool")]
  Primary -->|Streaming WAL| Replica
  Primary -->|Logical Dump + SHA-256| Backup["Backup & PITR Recovery"]
```

### Komponen Utama
- **Frontend (`frontend/`)**: Next.js 14 App Router, antarmuka responsif HP & desktop untuk publik, penyewa (`customer`), admin tenan (`tenant`), dan `super_admin`.
- **Backend (`backend/`)**: Express.js REST API dengan autentikasi JWT + sesi database (`user_sessions`), 2FA OTP, OAuth, RBAC dinamis, alur transaksi tagihan, analitik, audit/hash-chain, dan logika basis data.
- **Database (`backend/migrations/001..012`)**: PostgreSQL (Neon) dengan 3NF, partisi tabel besar (`rental_ledger_entries`), stored function/procedure/trigger, security view, dan peran hak minimum.

## 2. Panduan Pemasangan dari Nol di Komputer Lain

### Prasyarat
- Node.js versi **18+** dan `npm`
- Akun/Database **PostgreSQL 15+** (lokal atau Neon PostgreSQL)

### Langkah Pemasangan
1. **Unduh repositori**:
   ```bash
   git clone https://github.com/Rezafahmi17/kos-kontrakanku.git
   cd kos-kontrakanku
   ```
2. **Pasang dependensi Backend & konfigurasi `.env`**:
   ```bash
   cd backend
   npm install
   ```
   Buat berkas `backend/.env` berisi:
   ```env
   PORT=5000
   DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
   # Opsional untuk salinan baca terpisah (Fitur 116):
   DATABASE_REPLICA_URL=postgresql://USER:PASSWORD@REPLICA_HOST/DATABASE?sslmode=require
   JWT_SECRET=rahasia-jwt-minimal-32-karakter
   ```
3. **Jalankan skema awal, migrasi berurutan, dan data contoh**:
   ```bash
   node scripts/init-db.js
   node scripts/migrate.js
   node scripts/seed-50k-benchmark.js
   ```
4. **Jalankan Backend API**:
   ```bash
   npm run dev
   ```
   Cek kesehatan server pada `http://localhost:5000/api/health` (harus mengembalikan `{"status":"ok","database":"postgresql"}`).
5. **Pasang & jalankan Frontend Next.js** (di terminal terpisah):
   ```bash
   cd frontend
   npm install
   ```
   Buat berkas `frontend/.env.local`:
   ```env
   NEXT_PUBLIC_API_URL=http://localhost:5000
   ```
   Jalankan:
   ```bash
   npm run dev
   ```
   Buka browser pada `http://localhost:3000`.
