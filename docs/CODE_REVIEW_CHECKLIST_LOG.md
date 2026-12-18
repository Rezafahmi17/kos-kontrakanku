# Tinjauan Kode Silang (Cross Code Review) & Daftar Periksa SIMKOS (Fitur 169)

## Daftar Periksa Keamanan & Mutu
- [x] Seluruh query basis data memakai *prepared statement* (`$1, $2` / `?`) tanpa penyambungan masukan langsung.
- [x] Endpoint pengubah data terlindungi autentikasi sesi, pemeriksaan izin sisi server (RBAC), dan CSRF.
- [x] Data sensitif (kata sandi, kunci API, NIK, rekening) di-hash atau dienkripsi dengan kunci di luar repositori.
- [x] Unggahan berkas diperiksa tipe, ukuran, dan *magic bytes* biner aslinya.
- [x] Transaksi multi-langkah memakai `BEGIN`/`COMMIT`/`ROLLBACK` (atau `SAVEPOINT`) serta penanganan error ramah.
- [x] Antarmuka responsif HP/desktop, tidak memicu geser horizontal, dan bebas `dangerouslySetInnerHTML`.

## Catatan 10 Temuan Tinjauan Kode Silang & Tindak Lanjutnya

| No | Peninjau | Pemilik Kode | Berkas / Modul | Temuan | Risiko | Tindak Lanjut Perbaikan | Status |
|---|---|---|---|---|---|---|---|
| 1 | Anggota B | Anggota A | `backend/src/routes/invoices.js` | Parameter `CASE WHEN $1 = 'paid'` memicu galat inferensi tipe PostgreSQL saat webhook diproses. | Tinggi | Ditambahkan cast eksplisit `$1::varchar` dan diverifikasi ulang lewat `test-fitur-43-44-97-102.js`. | **Selesai** |
| 2 | Anggota A | Anggota B | `backend/src/middleware/upload.js` | Validasi unggah gambar hanya mengecek `mimetype` sehingga skrip menyamar `.jpg` bisa lolos. | Kritis | Ditambahkan validasi *magic bytes* biner (`hasValidMagicBytes`) + nama acak 32-hex. | **Selesai** |
| 3 | Anggota B | Anggota A | `backend/src/routes/reports.js` | Filter grafik pada `/laporan` awalnya belum meneruskan rentang tanggal `from_ym`/`to_ym`. | Sedang | Diteruskan `from_ym` & `to_ym` ke `/reports/dashboard-views` agar grafik ikut tersaring tanggal. | **Selesai** |
| 4 | Anggota A | Anggota B | `backend/src/routes/ai.js` | `INSERT INTO ai_user_quotas` tanpa `RETURNING` memicu galat `column "id" does not exist`. | Tinggi | Ditambahkan `RETURNING user_id` karena kunci utama tabel tersebut adalah `user_id`. | **Selesai** |
| 5 | Anggota B | Anggota A | `backend/migrations/010_audit_logs...sql` | FK `ON DELETE SET NULL` pada `audit_logs.actor_id` bentrok dengan trigger *append-only* saat hapus user uji. | Tinggi | Diubah menjadi referensi historis `actor_id INT NULL` agar log audit tetap tak tersentuh. | **Selesai** |
| 6 | Anggota A | Anggota B | `backend/migrations/014_grant_analytics_views...sql` | Peran DB `simkos_admin_role` belum punya `GRANT SELECT` pada 3 view dashboard untuk Teks-ke-SQL. | Sedang | Ditambahkan migrasi `014` yang memberi `GRANT SELECT` hanya ke `simkos_admin_role` & `simkos_tenant_role`. | **Selesai** |
| 7 | Anggota B | Anggota A | `frontend/app/globals.css` | Cetak laporan pada kertas berpotensi memotong kolom tabel lebar. | Sedang | Ditambahkan aturan `@media print` A4 landscape dengan `.table-wrap { overflow: visible }`. | **Selesai** |
| 8 | Anggota A | Anggota B | `.gitignore` | Folder `backend/backups/*` berisiko ikut ter-commit membawa salinan data database. | Kritis | Ditambahkan `backend/backups/*` ke `.gitignore` dan divalidasi lewat scan git. | **Selesai** |
| 9 | Anggota B | Anggota A | `backend/src/routes/ux.js` | Query ekspor pribadi sempat merujuk kolom `check_in` padahal kolom skema `bookings` adalah `start_date`. | Sedang | Diperbaiki ke `start_date` dan lulus uji `test-fitur-151-159.js`. | **Selesai** |
| 10 | Anggota A | Anggota B | `backend/src/app.js` & `frontend/next.config.js` | Header keamanan (`CSP`, `HSTS`, `X-Frame-Options`, `nosniff`) belum seragam di backend & frontend. | Tinggi | Diterapkan seragam pada Express middleware dan `next.config.js` beserta uji header otomatis. | **Selesai** |
