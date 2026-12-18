# Pustaka Logika Basis Data SIMKOS (Fitur 71)

Dokumen ini mendokumentasikan seluruh *stored function*, *stored procedure*, *trigger*, *scheduled event*, dan *security view* yang tertanam pada PostgreSQL SIMKOS (migrasi `011_db_logic_functions_procedures_triggers_views.sql`).

## 1. Stored Functions

### `fn_calculate_late_fee(p_base_amount, p_due_date, p_as_of_date, p_daily_rate, p_max_cap_rate)` (Fitur 63)
- **Tujuan**: Menghitung denda keterlambatan pembayaran tagihan (1% per hari, batas maksimal 20% dari nominal pokok).
- **Parameter**:
  - `p_base_amount NUMERIC`: nominal tagihan pokok.
  - `p_due_date DATE`: tanggal jatuh tempo.
  - `p_as_of_date DATE` (default `CURRENT_DATE`): tanggal acuan perhitungan.
  - `p_daily_rate NUMERIC` (default `0.01`): tarif denda harian.
  - `p_max_cap_rate NUMERIC` (default `0.20`): batas maksimal persentase denda.
- **Keluaran**: `NUMERIC(14,2)` (0.00 jika belum lewat jatuh tempo atau nominal <= 0).
- **Dipakai oleh**: Laporan transaksi (`GET /api/reports/transactions`), view `v_customer_invoice_summary`, rekap harian `sp_run_daily_recap`, dan batch kursor `sp_batch_assess_late_fees`.
- **Contoh**:
  ```sql
  SELECT fn_calculate_late_fee(1000000, '2026-01-01', '2026-01-06'); -- 50000.00
  ```

### `fn_calculate_net_invoice(p_subtotal, p_discount, p_tax_rate)` (Fitur 63)
- **Tujuan**: Menghitung nilai bersih tagihan setelah diskon (minimal 0) ditambah pajak.
- **Contoh**:
  ```sql
  SELECT fn_calculate_net_invoice(1500000, 100000, 0.11); -- 1554000.00
  ```

### `fn_is_valid_nik(p_nik)` & `fn_is_valid_property_code(p_code)` (Fitur 70)
- **Tujuan**: Validasi format NIK Indonesia (16 digit, bukan nol semua, provinsi 11–99, tanggal lahir 01–31/41–71, bulan 01–12) dan kode properti (`KOS-XXXX` / `KTR-XXXX`).
- **Dipakai oleh**: `CHECK` constraint `chk_users_nik_valid` pada tabel `users` dan `chk_properties_code_valid` pada tabel `properties`.
- **Contoh**:
  ```sql
  SELECT fn_is_valid_nik('1871011505990001'); -- true
  SELECT fn_is_valid_property_code('KOS-1001'); -- true
  ```

## 2. Stored Procedures

### `sp_create_rental_invoice_checked(...)` (Fitur 64 & 65)
- **Tujuan**: Proses utama pembuatan tagihan sewa dalam satu panggilan prosedur dengan validasi aturan bisnis, parameter keluaran `OUT`, dan error terstruktur (`RAISE EXCEPTION USING ERRCODE`).
- **Parameter IN**: `p_org_id`, `p_property_id`, `p_customer_id`, `p_actor_id`, `p_item_name`, `p_qty`, `p_unit_price`, `p_doc_date`, `p_raise_on_error`.
- **Parameter OUT**: `o_code`, `o_message`, `o_invoice_id`, `o_invoice_number`.
- **3 Skenario Uji Terdokumentasi**:
  1. **Berhasil**: Properti aktif, periode terbuka, `qty > 0`, `unit_price >= 0` -> `o_code = 'OK'`, dokumen dan mutasi tersimpan.
  2. **Gagal aturan**: `qty <= 0` -> `ERR_INVALID_AMOUNT` (`P0400`); periode `closed` -> `ERR_PERIOD_CLOSED` (`P0423`).
  3. **Data tidak ada**: `p_property_id` tidak ditemukan -> `ERR_PROPERTY_NOT_FOUND` (`P0404`).

### `sp_run_daily_recap(p_target_date)` (Fitur 68)
- **Tujuan**: Menghitung dan menyimpan rekap transaksi harian ke `daily_recap_snapshots` secara idempoten (`ON CONFLICT DO UPDATE`). Dijalankan otomatis oleh penjadwal `dbScheduler.js`.

### `sp_batch_assess_late_fees(p_as_of_date, OUT o_processed, OUT o_total_fee)` (Fitur 69)
- **Tujuan**: Memeriksa seluruh tagihan terlambat satu per satu memakai `CURSOR` (`cur_overdue`) dan mencatat denda ke `invoice_late_fees` secara idempoten (`ON CONFLICT DO NOTHING`) sehingga aman dijalankan berulang.

## 3. Triggers

- `trg_guard_facility_stock` (Fitur 66): Menolak `stock_qty < 0` (`P0422`) pada `facility_stocks`.
- `trg_guard_invoice_item` (Fitur 66 & 67): Menolak `qty <= 0` atau `unit_price < 0` (`P0400`) serta menghitung `subtotal = qty * unit_price`.
- `trg_auto_invoice_number` (Fitur 67): Mengisi nomor urut otomatis `INV-YYYYMM-XXXX` dari `doc_sequences`.
- `trg_recalc_invoice_total` (Fitur 67): Menghitung ulang `subtotal_amount` dan `total_amount` kepala tagihan setiap kali rincian ditambah, diubah, atau dihapus.

## 4. Security Views & Savepoint

- `v_public_owner_directory` & `v_customer_invoice_summary` (Fitur 111): Peran `simkos_public_role` dicabut aksesnya pada tabel dasar `users` dan `rental_invoices`, dan hanya diberi hak `SELECT` pada view aman.
- `POST /api/db-logic/invoices/batch-savepoint` (Fitur 112): Menggunakan `SAVEPOINT` & `ROLLBACK TO SAVEPOINT` per item agar kegagalan satu rincian hanya membatalkan rincian tersebut saat `allow_partial = true`.

## 5. Cara Menjalankan Skrip Uji Otomatis

```bash
node backend/scripts/test-fitur-63-71-111-112.js
```
