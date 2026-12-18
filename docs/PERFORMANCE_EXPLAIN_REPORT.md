# Laporan Kinerja, EXPLAIN, Partisi, Konkurensi, & Uji Beban SIMKOS

Pengujian dilakukan langsung pada PostgreSQL Neon menggunakan tabel berpartisi `rental_ledger_entries` berisi **50.500 baris** (`backend/scripts/seed-50k-benchmark.js` dan `backend/scripts/test-fitur-72-81-114-116.js`).

## 1. Perbandingan EXPLAIN Sebelum & Sesudah Indeks (Fitur 73)

| Query | Sebelum Indeks (Seq Scan) | Sesudah Indeks (Index Scan) | Perbaikan | Hasil Data |
|---|---|---|---|---|
| **Q1** (`status='overdue'`, `city='Bandar Lampung'`, Q2 2026, `ORDER BY entry_date DESC LIMIT 20`) | `0.808 ms` (Seq Scan) | `0.077 ms` (`idx_ledger_status_city_date`) | **10,5x lebih cepat** | Identik |
| **Q2** (`property_code='KOS-0042'`, `entry_date >= '2026-01-01'`, `GROUP BY`) | `2.542 ms` (Seq Scan) | `0.082 ms` (`idx_ledger_prop_date`) | **31,0x lebih cepat** | Identik |

## 2. Daftar Query Lambat & Tindak Lanjut (Fitur 74)

Seluruh query lambat terekam pada tabel `slow_query_logs` dan dipantau otomatis lewat `backend/src/config/db.js`:
1. `bench_q1_overdue_city` (Prioritas: **High**) -> Ditindaklanjuti dengan indeks komposit `idx_ledger_status_city_date (status, city, entry_date DESC)`.
2. `bench_q2_property_summary` (Prioritas: **High**) -> Ditindaklanjuti dengan indeks komposit `idx_ledger_prop_date (property_code, entry_date)`.
3. `bench_q3_high_amount_group` (Prioritas: **Medium**) -> Ditindaklanjuti dengan tabel ringkasan bulanan (`report_monthly_summaries`) dan cache TTL (`queryCache.js`).

## 3. Partisi Tabel Besar (Fitur 114)
- Tabel `rental_ledger_entries` dipartisi `PARTITION BY RANGE (entry_date)` (`2024`, `2025`, `2026_q1`–`q4`, `future`).
- Uji `EXPLAIN (ANALYZE)` untuk kuartal Q2 2026 (`2026-04-01..2026-06-30`) hanya memindai partisi `rental_ledger_2026_q2` dalam **`1.684 ms`** tanpa menyentuh partisi lain.
- `ALTER TABLE rental_ledger_entries DETACH PARTITION rental_ledger_2024` melepas data lama secara instan tanpa menghapus baris satu per satu.

## 4. Cache Kueri Berat & Uji Beban (Fitur 78 & 115)
- Kueri agregasi 50.500 baris (`/api/db-logic/heavy-summary`): permintaan pertama **`228.382 ms`** (`cached: false`), permintaan kedua **`0.022 ms`** (`cached: true`). Saat data baru dimasukkan via `/api/db-logic/ledger-entry`, cache otomatis dihapus (*invalidated*) sehingga permintaan berikutnya membaca data terbaru.
- Uji beban 40 permintaan serentak (`/api/properties` & `/api/db-logic/heavy-summary`): **0 galat basis data** (rata-rata katalog `191.56 ms`).

## 5. Pengujian Konkurensi Dua Sesi Serentak (Fitur 77)
- **Skenario**: 1 stok terakhir (`stock_qty = 1`) pada `facility_stocks` diklaim bersamaan oleh Sesi A dan Sesi B melalui `POST /api/db-logic/stocks/:id/claim` yang menggunakan transaksi `BEGIN` + `SELECT ... FOR UPDATE`.
- **Hasil**: Sesi A mengunci baris dan berhasil (`HTTP 200`, stok menjadi `0`); Sesi B menunggu kunci dilepas, membaca stok `0`, lalu ditolak aman (`HTTP 409`). Stok akhir tepat `0` (tidak terjual ganda dan tidak negatif).

## 6. Replikasi Primary -> Read Replica (Fitur 116)
- Pool tulis (`DATABASE_URL`) dan pool baca (`DATABASE_REPLICA_URL`) dipisahkan di `backend/src/config/db.js`.
- Uji tulis penanda di primary lalu baca dari pool replica mencatat jeda replikasi **`60.84 ms`** pada tabel `replication_lag_logs`.
