# Matriks Hak Akses SIMKOS

Dokumen ini memetakan izin aplikasi (`roles` × `permissions`), peran basis data berhak minimum (`GRANT`/`REVOKE`), serta hasil uji positif dan negatif yang diverifikasi otomatis lewat [test-fitur-17-20.js](../backend/scripts/test-fitur-17-20.js).

## 1. Matriks Peran × Izin Aplikasi

| Kode Izin | Endpoint / Halaman Utama | `super_admin` | `tenant` | `customer` |
|---|---|---|---|---|
| `dashboard.view` | `/dashboard` | Izinkan (200) | Izinkan (200) | Izinkan (200) |
| `tenants.manage` | `/admin/tenan`, `/api/admin/tenants` | Izinkan (200) | Ditolak (403) | Ditolak (403) |
| `roles.manage` | `/admin/akses`, `/api/admin/rbac/*` | Izinkan (200) | Ditolak (403) | Ditolak (403) |
| `properties.manage` | `/properti-saya` | Ditolak (403) | Izinkan (200) | Ditolak (403) |
| `monitoring.view` | `/monitoring` | Ditolak (403) | Izinkan (200) | Ditolak (403) |
| `bookings.view` | `/pesanan`, `/api/bookings` | Ditolak (403) | Izinkan (200) | Izinkan (200) |
| `bookings.approve` | Konfirmasi pesanan | Ditolak (403) | Izinkan (200) | Ditolak (403) |
| `transactions.view` | `/transaksi`, `/api/payments` | Ditolak (403) | Izinkan (200) | Izinkan (200) |
| `complaints.view` | `/pengaduan` | Ditolak (403) | Izinkan (200) | Izinkan (200) |
| `complaints.resolve` | Tindak lanjut pengaduan | Ditolak (403) | Izinkan (200) | Ditolak (403) |
| `chat.use` | `/chat` | Ditolak (403) | Izinkan (200) | Izinkan (200) |
| `profile.manage` | `/profil`, `/api/auth/profile` | Izinkan (200) | Izinkan (200) | Izinkan (200) |

## 2. Lapisan Peran Basis Data PostgreSQL (`GRANT` / `REVOKE`)

Didefinisikan di [db-roles-least-privilege.sql](../backend/sql/db-roles-least-privilege.sql) dan dijalankan via `db.queryAsRole(...)` (`SET LOCAL ROLE`):

| Peran DB PostgreSQL | Hak Diizinkan (`GRANT`) | Uji Negatif (`42501 permission denied`) |
|---|---|---|
| `simkos_public_role` | `SELECT` katalog publik (`properties`, `rooms`, `reviews`, `v_team_properties`) | `SELECT`/`DELETE` pada `users`, `INSERT` pada `roles` |
| `simkos_customer_role` | `SELECT` katalog & view `v_owned_bookings`/`v_owned_payments`; `INSERT/UPDATE` `bookings`, `payments`, `complaints`, `messages`, `reviews` | `DELETE` pada `properties`, `INSERT` pada `roles` |
| `simkos_tenant_role` | Kelola `properties`, `rooms`, update `bookings`/`payments`/`complaints`, baca `v_team_properties` | `INSERT` pada `roles`, `DELETE` pada `account_status_logs` |
| `simkos_admin_role` | Operasional penuh (`SELECT/INSERT/UPDATE/DELETE`) pada tabel aplikasi | `DROP TABLE users` (bukan pemilik skema) |
