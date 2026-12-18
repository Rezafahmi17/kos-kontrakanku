# Dokumentasi Normalisasi Basis Data SIMKOS (1NF → 2NF → 3NF)

## 1. Kondisi Sebelum Normalisasi (Unnormalized / 0NF)

Pada rancangan awal sebelum dinormalisasi, seluruh data sewa kos tersimpan dalam satu struktur lebar dengan kolom berulang dan ketergantungan campuran:

`sewa_kos(kode_booking, nama_penyewa, email_penyewa, hp_penyewa, nama_properti, tipe_properti, alamat_properti, daftar_foto, daftar_fasilitas, nama_pemilik, email_pemilik, nama_kamar, harga_kamar, status_kamar, tgl_mulai, tgl_selesai, durasi, total_bayar, status_booking, nominal_bayar, metode_bayar, status_bayar)`

Permasalahan:
- Kolom `daftar_foto` dan `daftar_fasilitas` berisi banyak nilai dalam satu sel (melanggar 1NF).
- Data kamar, properti, pemilik, dan penyewa ditulis berulang di setiap transaksi (anomali insert, update, delete).
- `tipe_properti`, `status_kamar`, `status_booking`, dan `metode_bayar` berupa teks bebas yang rawan salah ketik.

## 2. Tahap Normalisasi ke Bentuk Normal Ketiga (3NF)

1. **1NF (Nilai Atomik & Tanpa Grup Berulang)**
   - Memecah `daftar_foto` menjadi tabel `property_photos(id, property_id, path)` dan `daftar_fasilitas` menjadi `property_facilities(id, property_id, name)`.
   - Setiap tabel diberi kunci utama (`PRIMARY KEY`).

2. **2NF (Menghilangkan Ketergantungan Parsial)**
   - Memisahkan entitas pengguna (`users`), properti (`properties`), kamar (`rooms`), pemesanan (`bookings`), dan pembayaran (`payments`) sehingga atribut non-kunci bergantung penuh pada kunci utama tabel masing-masing.
   - Relasi banyak-ke-banyak dipisah ke tabel penghubung: `role_permissions(role_id, permission_id)` dan `user_roles(user_id, role_id)`.

3. **3NF (Menghilangkan Ketergantungan Transitif)**
   - Data pemilik tidak disimpan di `properties` melainkan dirujuk lewat `tenant_id -> users(id)`.
   - Data penyewa tidak disimpan berulang di `bookings` melainkan dirujuk lewat `customer_id -> users(id)`.
   - Nilai acuan berulang dipisah ke tabel acuan (`ref_property_types`, `ref_room_statuses`, `ref_booking_statuses`, `ref_payment_methods`) dan dirujuk dengan kunci asing.

## 3. Denormalisasi Terkontrol yang Disengaja (Beralasan Tertulis)

| Tabel & Kolom | Alasan Disengaja |
|---|---|
| `bookings.total` | Menyimpan snapshot total biaya pada saat pemesanan dibuat. Jika harga `rooms.price` naik di kemudian hari, tagihan transaksi lama tidak ikut berubah. |
| `bookings.property_id` (selain `room_id`) | Mempercepat query filter per properti dan otorisasi pemilik tanpa selalu melakukan join tambahan melalui `rooms`, tetap dijaga konsisten oleh API transaksi. |
| `complaints.reporter_name`, `complaints.reporter_email` | Menyimpan snapshot identitas pelapor agar riwayat kerusakan fasilitas tetap terbaca walaupun akun `customer_id` suatu saat dihapus (`ON DELETE SET NULL`). |
| `login_history.email` | Mencatat alamat email persis yang diketik saat percobaan masuk gagal (termasuk email yang belum terdaftar sehingga `user_id` bernilai `NULL`). |
