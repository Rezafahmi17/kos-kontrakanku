# Pemeriksaan Kerentanan Mandiri (OWASP Top 10) & Laporan Perbaikan SIMKOS (Fitur 147)

Pemeriksaan mandiri dilakukan terhadap kode sumber backend, frontend, dan basis data SIMKOS mengacu pada daftar periksa **OWASP Top 10**.

## Daftar Temuan, Tingkat Risiko, & Bukti Perbaikan

| No | Kategori OWASP | Temuan Awal | Risiko | Perbaikan yang Diterapkan | Status Uji Ulang |
|---|---|---|---|---|---|
| 1 | **A01: Broken Access Control** | Perubahan data sensitif belum mewajibkan token CSRF unik per sesi. | Tinggi | Menambahkan `user_sessions.csrf_token` unik tiap sesi + middleware `requireCsrf` (Fitur 140) serta pemeriksaan RBAC sisi server pada seluruh endpoint. | **TERTUTUP (LULUS)** |
| 2 | **A02: Cryptographic Failures** | Kolom NIK dan rekening bank berpotensi terbaca mentah bila cadangan database bocor. | Tinggi | Mengenkripsi `nik_encrypted` dan `bank_account_encrypted` dengan **AES-256-GCM** menggunakan kunci eksternal `PII_ENCRYPTION_KEY` di luar database (Fitur 143). | **TERTUTUP (LULUS)** |
| 3 | **A03: Injection (SQLi & XSS)** | Risiko penyisipan SQL pada filter dinamis dan skrip XSS pada keluaran. | Kritis | Seluruh query menggunakan *prepared statement* (`$1, $2`), daftar putih ketat pada kolom `ORDER BY`, *output encoding* (`encodeHtml` + React escaping), dan header **CSP** aktif (Fitur 141 & 142). | **TERTUTUP (LULUS)** |
| 4 | **A04: Insecure Design (Upload)** | Pemeriksaan unggahan berkas sebelumnya hanya mengecek `mimetype` dan ekstensi sehingga skrip palsu bernama `.jpg` berisiko lolos. | Tinggi | Menambahkan validasi **magic bytes** biner (`FF D8 FF`, `89 50 4E 47`, `%PDF-`), nama acak 32-hex di luar folder web, dan header `X-Content-Type-Options: nosniff` (Fitur 144). | **TERTUTUP (LULUS)** |
| 5 | **A05: Security Misconfiguration** | Header keamanan HTTP (`CSP`, `HSTS`, `X-Frame-Options`, `Permissions-Policy`) dan `HttpOnly/SameSite` cookie belum aktif menyeluruh. | Sedang | Mengaktifkan seluruh header keamanan di Express (`app.js`) & Next.js (`next.config.js`), menonaktifkan `X-Powered-By`, serta mengatur cookie `HttpOnly; SameSite=Strict` (Fitur 145). | **TERTUTUP (LULUS)** |
| 6 | **A07: Identification & Auth** | Risiko kebocoran rahasia konfigurasi bila `.env` ikut ter-commit. | Tinggi | Memastikan `.env` dan `backend/backups/*` diabaikan `.gitignore`, menyediakan `.env.example` bersih tanpa rahasia, dan menjalankan pemindaian repositori (Fitur 146). | **TERTUTUP (LULUS)** |

## Bukti Uji Ulang Otomatis
Seluruh perbaikan di atas diverifikasi ulang secara otomatis melalui:
```bash
node backend/scripts/test-fitur-140-149.js
```
