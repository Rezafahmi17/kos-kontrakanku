# Rencana Pemulihan Bencana (DRP), Backup, & PITR SIMKOS (Fitur 75, 76, 81)

## 1. Target Pemulihan & Penanggung Jawab

| Komponen | Nilai / Penanggung Jawab |
|---|---|
| **RTO (Target Waktu Pemulihan)** | Maksimal **30 menit** sejak insiden terkonfirmasi |
| **RPO (Target Kehilangan Data Maksimal)** | Maksimal **5 menit** (WAL/PITR Neon) atau **24 jam** (backup logis harian) |
| **Koordinator Insiden** | Administrator Sistem (Super Admin SIMKOS) |
| **Penanggung Jawab Basis Data** | Pengelola Database PostgreSQL / Neon |
| **Penanggung Jawab Aplikasi** | Pengelola Deployment Vercel (Frontend & Backend API) |

## 2. Prosedur Pemulihan Backup Logis (Fitur 75)
1. Jalankan backup berkala:
   ```bash
   node backend/scripts/backup-and-restore.js
   ```
   Berkas cadangan tersimpan di `backend/backups/simkos-backup-latest.json` lengkap dengan checksum SHA-256 (`simkos-backup-latest.sha256`).
2. Jika basis data utama rusak/hilang, verifikasi integritas checksum SHA-256 berkas cadangan.
3. Buat database/skema baru yang bersih, pulihkan skema (`node backend/scripts/migrate.js`), lalu masukkan seluruh baris dari berkas backup.
4. Bandingkan jumlah tabel dan baris terhadap metadata backup, lalu arahkan `DATABASE_URL` ke database hasil pemulihan dan uji endpoint `/api/health` serta `/api/properties`.

## 3. Prosedur Pemulihan Titik Waktu Tertentu / PITR (Fitur 76)
1. **Pada Neon PostgreSQL (WAL Biner)**: Buka Console Neon -> *Branches* -> *Restore / Branch from timestamp* -> pilih tepat 1 menit sebelum kesalahan (`T_before_mistake`) -> salin connection string baru ke `DATABASE_URL`.
2. **Simulasi & Replay Otomatis Lokal/Aplikasi**: Jalankan:
   ```bash
   node backend/scripts/pitr-recovery.js
   ```
   Skrip mengambil snapshot dasar (`T_base`), memutar ulang catatan perubahan berurutan (`audit_logs`) yang terjadi strictly `<= T_target_before_mistake`, dan mengabaikan transaksi kesalahan setelahnya.

## 4. Hasil Simulasi Uji Pemulihan Nyata (Tercatat)
- **Simulasi Backup & Restore (`backup-and-restore.js`)**:
  - Total tabel dipulihkan & diverifikasi: **11 tabel utama** (`organizations`, `roles`, `permissions`, `users`, `properties`, `rooms`, `bookings`, `payments`, `rental_invoices`, `rental_invoice_items`, `facility_stocks`).
  - Kecocokan jumlah baris sumber vs hasil restore ke skema `simkos_restore_verify`: **100% sama**.
  - Waktu pemulihan & verifikasi query aplikasi: **`2.406 ms`** (jauh di bawah RTO 30 menit).
- **Simulasi PITR (`pitr-recovery.js`)**:
  - Perubahan sah dicatat pada `T1`, kesalahan penimpaan data disimulasikan pada `T_mistake`.
  - Pemutaran ulang snapshot + log perubahan `<= T_target` berhasil memulihkan nama dan alamat properti **100% kembali ke kondisi tepat sebelum kesalahan**.
