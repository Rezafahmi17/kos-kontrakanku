# Panduan Pengguna Per Peran SIMKOS (Fitur 168)

Panduan singkat langkah demi langkah ini disusun untuk setiap peran agar pengguna baru di luar tim pengembang dapat langsung menyelesaikan tugas utama di web SIMKOS.

```mermaid
flowchart TD
  Publik["Pengunjung Publik: Cari Hunian & Daftar Akun"] --> Cust["Penyewa (Customer): Pesan Kamar, Bayar Tagihan, Lapor Kerusakan"]
  Publik --> Tenan["Admin Tenan: Kelola Properti, Kamar, Tagihan, & Pengaduan"]
  Tenan --> Admin["Super Admin: Verifikasi Tenan, RBAC, Audit Hash-Chain, & Tata Kelola AI"]
```

## 1. Pengunjung Publik (Belum Masuk)
1. Buka halaman utama `/` untuk melihat katalog kos dan kontrakan tersedia.
2. Gunakan kolom **Cari Kota / Nama Properti** dan filter tipe (`Kos` / `Kontrakan`) untuk menyaring pilihan.
3. Klik salah satu kartu properti untuk melihat foto galeri, daftar kamar kosong, harga, dan peta lokasi.
4. Klik tombol **Masuk / Daftar** di pojok kanan atas untuk membuat akun **Penyewa** atau mengajukan akun **Admin Tenan**.

## 2. Penyewa (`customer`)
1. **Masuk Akun**: Buka `/login`, pilih tab **Penyewa**, masukkan email & sandi (atau gunakan OAuth / tautan sekali pakai).
2. **Pesan Hunian**: Pilih kamar tersedia pada halaman detail properti lalu klik **Ajukan Sewa**; pantau status pada menu **Pesanan Saya** (`/pesanan`).
3. **Cek Tagihan & Laporan Pribadi**: Buka menu **Tagihan Sewa** (`/tagihan`) atau **Laporan & Analitik** (`/laporan`) untuk melihat rincian tagihan milik sendiri, mengunduh CSV, atau menyimpan filter ke **Laporan Favorit**.
4. **Lapor Kerusakan**: Pada unit yang sedang ditempati, buka menu **Lapor Kerusakan** (`/pengaduan`), tulis keluhan, dan unggah foto kerusakan (JPG/PNG/WebP asli).
5. **Keamanan & Privasi**: Buka **Profil Saya** (`/profil`) untuk mengaktifkan 2FA OTP, mengganti kata sandi, mengunduh seluruh data pribadi (JSON), atau mengubah bahasa **ID / EN** di bilah atas.

## 3. Admin Tenan / Pemilik Hunian (`tenant`)
1. **Pendaftaran & Verifikasi**: Daftar sebagai Admin Tenan di `/register` dengan mengunggah foto identitas dan surat perjanjian PDF, lalu tunggu persetujuan Super Admin.
2. **Kelola Properti & Kamar**: Buka **Properti Saya** (`/properti-saya`) untuk menambah unit, mengatur kamar & harga, serta memantau keterisian di **Pantau Kamar** (`/monitoring`).
3. **Konfirmasi Pesanan & Tagihan**: Setujui pesanan penyewa di `/pesanan`, buat tagihan sewa beserta diskon promo di `/tagihan`, dan cetak bukti tagihan rapi.
4. **Pantau Laporan & Tindak Lanjut Pengaduan**: Buka `/laporan` untuk melihat grafik pendapatan unit sendiri, perbandingan periode, serta menanggapi laporan kerusakan di `/pengaduan`.

## 4. Super Admin (`super_admin`)
1. **Verifikasi Admin Tenan**: Buka **Konfirmasi Tenan** (`/admin/tenan`) untuk memeriksa dokumen identitas/PDF dan menyetujui atau menonaktifkan akun beserta alasannya.
2. **Kelola Peran & Hak Akses**: Buka **Peran & Hak Akses** (`/admin/akses`) untuk mengatur peran dinamis, peran sementara, persetujuan perubahan hak 2-orang, dan tinjauan akses berkala.
3. **Audit & Kepatuhan**: Buka **Audit & Kepatuhan** (`/admin/audit`) untuk menelusuri log perubahan, klik **Verifikasi Rantai Hash** (SHA-256), memantau peringatan galat/aktivitas mencurigakan, dan mengarsipkan log lama.
4. **Asisten & Tata Kelola AI**: Buka **Asisten AI** (`/asisten-ai`) untuk meninjau usulan tindakan berisiko sebelum dijalankan, memeriksa biaya pemakaian AI per hari, dan menjalankan evaluasi 20 soal uji.
