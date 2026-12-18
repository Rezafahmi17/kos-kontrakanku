# Rencana Pengujian & Hasil Uji Tiap Fitur SIMKOS (Fitur 79)

Seluruh fitur yang dipilih telah memiliki skenario uji tertulis, dijalankan otomatis terhadap database PostgreSQL Neon, dan dicatat hasil serta perbaikannya.

| Kelompok Fitur | Cakupan Fitur | Skrip Uji Otomatis | Skenario Uji Inti | Status |
|---|---|---|---|---|
| **Autentikasi & Keamanan Akun** | Fitur 01–12, 82–87 | `backend/scripts/test-fitur-12-82-83.js`, `test-fitur-84-87.js` | Daftar, login bcrypt, kebijakan sandi, sesi/logout, lockout, 2FA OTP, OAuth Google/Facebook/X, gabung akun, magic link, uji anti SQLi | **LULUS 100%** |
| **Otorisasi & RBAC** | Fitur 13–22, 90–92 | `test-fitur-13-16.js`, `test-fitur-17-20.js`, `test-fitur-21-22-90-91-92.js` | Peran/izin dinamis, hierarki CTE rekursif, view kepemilikan, 4 peran DB hak minimum, peran sementara, persetujuan 2-orang, multi-org, maker-checker | **LULUS 100%** |
| **Skema & Data Induk** | Fitur 23–33, 93–95 | `test-fitur-23-29.js`, `test-fitur-30-33-93-95.js` | Migrasi berurutan, tabel referensi, constraint CHECK/UNIQUE, CRUD+paging, soft delete/restore, riwayat versi, impor CSV idempoten, kurs bertanggal efektif, hierarki lokasi, penggabungan duplikat | **LULUS 100%** |
| **Transaksi & Alur Kerja** | Fitur 34–44, 97–102 | `test-fitur-34-42.js`, `test-fitur-43-44-97-102.js` | Kepala-rincian, nomor urut, mutasi saldo, transisi status, approval berjenjang, pembatalan pembalik, rollback atomik, idempotensi, lampiran, tenggat, tutup periode, kode cetak, webhook HMAC, retur parsial, jadwal berulang, tahan kamar, promo | **LULUS 100%** |
| **Laporan & Analitik** | Fitur 45–53, 103–105 | `test-fitur-45-53-103.js`, `test-fitur-104-105.js` | JOIN multi-tabel, GROUP BY/RANK, 3 view dashboard, perbandingan periode + basis nol, tabel silang dinamis, tabel ringkasan, daftar putih anti-SQLi, CSV/cetak, scope peran, grafik interaktif, outbox surel + retry batas, favorit pribadi | **LULUS 100%** |
| **Audit, Log, & Kepatuhan** | Fitur 54–62, 108–110 | `test-fitur-54-62-108-110.js` | Audit nilai lama/baru, trigger SQL langsung, log aktivitas, error terstruktur + pesan ramah, append-only DB role, deteksi brute-force/hapus massal, arsip retensi, keputusan permanen, notif keamanan bebas token, rantai hash SHA-256, linimasa dokumen | **LULUS 100%** |
| **Logika di Dalam Basis Data** | Fitur 63–71, 111–112 | `test-fitur-63-71-111-112.js` | Stored function denda/total, stored procedure + OUT/RAISE terstruktur, trigger penjaga stok & total otomatis, event rekap harian, batch kursor idempoten, function validasi NIK/kode + CHECK, pustaka terdokumentasi, security view, transaksi SAVEPOINT | **LULUS 100%** |
| **Kinerja, Pemulihan, & Mutu** | Fitur 72–81, 114–116 | `test-fitur-72-81-114-116.js` | Seed 50.500 baris, EXPLAIN sebelum/sesudah indeks (10x–31x lebih cepat), slow query log, backup/restore 11 tabel utuh, PITR, konkurensi `FOR UPDATE`, uji beban 40 req 0 error, partisi + DETACH, cache TTL + invalidasi, replikasi & ukur lag | **LULUS 100%** |
| **Integrasi Kecerdasan Buatan** | Fitur 118–127 | `test-fitur-118-127.js` | Log biaya/token per hari, asisten konteks hak akses + sitasi, Teks-ke-SQL daftar putih view, ringkasan cache hash + flag, pelabelan + koreksi manusia, pencarian semantik kosinus, kuota harian, masking/unmasking PII, persetujuan manusia keluaran berisiko, evaluasi 20 soal antarversi (`48.33%` → `91.67%`) | **LULUS 100%** |
| **Integrasi Layanan & API** | Fitur 129–138 | `test-fitur-129-138.js`, `test-api-contracts.js` | REST API v1 (200/201/400/401/403/404), kunci API hash SHA-256 + cabut, dokumentasi OpenAPI/curl, webhook keluar HMAC + backoff, outbox surel `SKIP LOCKED`, layanan kurs publik ber-cache + fallback, impor API luar idempoten, antrean job latar, rate limit 429 terisolasi, uji kontrak API otomatis | **LULUS 100%** |

## Catatan Perbaikan Selama Pengujian
1. Cast eksplisit `$1::varchar` pada query PostgreSQL `CASE WHEN` di webhook pembayaran agar tidak memicu galat tipe parameter.
2. Penyesuaian kolom `ON DELETE RESTRICT` agar menerima SQLSTATE `23001` selain `23503`.
3. Penyesuaian `audit_logs.actor_id` tanpa FK destruktif agar penghapusan data uji tidak melanggar trigger *append-only*.
4. Penghapusan cache otomatis (`queryCache.invalidatePrefix`) setelah transaksi tulis baru agar hasil agregasi tidak basi.
