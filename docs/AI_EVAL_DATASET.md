# Kumpulan Pertanyaan Uji Mutu Jawaban AI SIMKOS (Fitur 127)

Berikut 20 pertanyaan uji baku beserta kata kunci jawaban acuan yang disimpan pada tabel `ai_eval_cases` dan dijalankan ulang setiap perubahan versi model/prompt untuk mendeteksi regresi mutu (`POST /api/ai/eval/run` & `GET /api/ai/eval/compare`):

| Kode | Kategori | Pertanyaan Uji | Kata Kunci Acuan |
|---|---|---|---|
| `EVAL-01` | Denda | Berapa denda keterlambatan pembayaran tagihan sewa? | `1%`, `hari`, `20%` |
| `EVAL-02` | Pembayaran | Bagaimana cara melihat tagihan sewa saya? | `tagihan`, `menu`, `status` |
| `EVAL-03` | Pengaduan | Bagaimana cara melaporkan kerusakan fasilitas kamar? | `pengaduan`, `kerusakan`, `foto` |
| `EVAL-04` | Keamanan | Apa yang terjadi jika salah kata sandi lima kali? | `terkunci`, `5`, `menit` |
| `EVAL-05` | Keamanan | Bagaimana cara keluar dari semua perangkat sekaligus? | `profil`, `sesi`, `keluar` |
| `EVAL-06` | Keamanan | Apakah tersedia verifikasi dua langkah 2FA? | `2fa`, `otp`, `profil` |
| `EVAL-07` | Tenan | Syarat apa yang diperlukan untuk mendaftar sebagai admin tenan? | `identitas`, `perjanjian`, `pdf` |
| `EVAL-08` | Akses | Bisakah penyewa melihat laporan transaksi pemilik lain? | `tidak`, `hak akses`, `milik` |
| `EVAL-09` | Transaksi | Apakah tagihan yang sudah dibatalkan bisa dibatalkan lagi? | `tidak`, `mutasi`, `dibatalkan` |
| `EVAL-10` | Transaksi | Bagaimana cara menggunakan kode promo saat membuat tagihan? | `promo`, `kuota`, `diskon` |
| `EVAL-11` | Periode | Mengapa transaksi bulan lalu tidak bisa ditambah lagi? | `periode`, `ditutup`, `dikunci` |
| `EVAL-12` | Laporan | Format berkas apa yang tersedia untuk ekspor laporan? | `csv`, `cetak`, `excel` |
| `EVAL-13` | Laporan | Apakah filter laporan bisa disimpan untuk dipakai lagi? | `favorit`, `pribadi`, `penyaring` |
| `EVAL-14` | Audit | Apakah baris log audit bisa dihapus lewat web? | `tidak`, `permanen`, `audit` |
| `EVAL-15` | Audit | Bagaimana sistem membuktikan log audit tidak dimanipulasi? | `hash`, `sha-256`, `verifikasi` |
| `EVAL-16` | AI | Apakah NIK dan nomor HP dikirim mentah ke layanan AI? | `disamarkan`, `masking`, `sensitif` |
| `EVAL-17` | AI | Bolehkah AI langsung mengubah harga kamar secara otomatis? | `persetujuan`, `manusia`, `petugas` |
| `EVAL-18` | AI | Bagaimana jika kuota pemakaian AI harian saya habis? | `kuota`, `ditolak`, `harian` |
| `EVAL-19` | Pemulihan | Bagaimana cara memulihkan data bila terjadi kesalahan input massal? | `backup`, `pitr`, `pulihkan` |
| `EVAL-20` | Konkurensi | Apa yang terjadi jika dua pengguna memesan stok terakhir bersamaan? | `satu`, `kunci`, `tidak` |
