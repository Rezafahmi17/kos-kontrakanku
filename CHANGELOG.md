# Catatan Perubahan & Rilis SIMKOS (Fitur 166)

Format mengikuti *Semantic Versioning* (`MAJOR.MINOR.PATCH`).

## [v1.2.0] - 2026-12-18
### Ditambahkan
- **Laporan & Analitik (Fitur 45–53, 103–105)**: Laporan gabungan multi-tabel, peringkat GROUP BY, 3 dashboard view PostgreSQL, perbandingan antarperiode bebas bagi-nol, tabel silang dinamis, tabel ringkasan terjadwal, daftar putih anti-SQLi, ekspor CSV/cetak rapi, grafik interaktif, outbox surel terjadwal, dan favorit laporan pribadi.
- **Audit, Log, & Kepatuhan (Fitur 54–62, 108–110)**: Trigger audit otomatis pada tabel penting, rantai hash SHA-256, log append-only berhak minimum, deteksi brute-force & hapus massal, pengarsipan retensi, jejak keputusan permanen, pemberitahuan keamanan bebas token, dan linimasa dokumen.
- **Logika Basis Data (Fitur 63–71, 111–112)**: Stored function denda/validasi NIK, stored procedure berparameter OUT & galat terstruktur, trigger penjaga stok & total otomatis, rekap harian terjadwal, batch kursor idempoten, view keamanan berlapis, dan transaksi SAVEPOINT.
- **Kinerja, Pemulihan, & Mutu (Fitur 72–81, 114–116)**: Seed 50.500 baris pada tabel berpartisi RANGE, optimasi EXPLAIN indeks 10x–31x lebih cepat, slow query log, backup/restore & PITR terverifikasi, konkurensi `FOR UPDATE`, uji beban, cache TTL + invalidasi, dan dukungan Read Replica.
- **Integrasi AI, REST API, Keamanan, UX, & Operasional (Fitur 118–169)**: Tata kelola AI (masking PII, Teks-ke-SQL aman, vektor semantik, kuota, persetujuan manusia, 20 soal evaluasi), REST API v1 + kunci API hash + webhook HMAC + outbox `SKIP LOCKED` + rate limiter 429, CSRF per sesi, enkripsi AES-256-GCM, magic-byte upload, header keamanan & CSP, i18n dua bahasa dari DB, FTS GIN, skrip pemasangan sekali jalan, dan CI test runner.

## [v1.1.0] - 2026-12-16
### Ditambahkan
- Migrasi penuh ke PostgreSQL (Neon) + deployment siap Vercel (frontend & backend).
- Autentikasi lanjutan (2FA OTP, OAuth Google/Facebook/X, gabung akun, magic link), RBAC dinamis, hierarki peran, peran sementara, persetujuan 2-orang, dan alur transaksi tagihan sewa lengkap.

## [v1.0.0] - 2026-12-10
### Rilis Awal
- Katalog properti kos & kontrakan responsif HP/laptop, manajemen kamar, pemesanan, pembayaran, pengaduan fasilitas, chat penyewa-pengelola, dan verifikasi pendaftaran admin tenan.
