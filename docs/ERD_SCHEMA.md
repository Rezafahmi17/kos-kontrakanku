# Rancangan Skema Relasional, Diagram Relasi (ERD), dan Aturan Kunci Asing SIMKOS

Dokumen ini menyelaraskan rancangan skema relasional dengan 36 tabel aktual pada PostgreSQL (Neon) serta alasan pemilihan aturan `ON DELETE` dan `ON UPDATE` pada setiap kunci asing.

## 1. Diagram Relasi Entitas (ERD Inti & RBAC)

```mermaid
erDiagram
    organizations ||--o{ users : "org_id"
    organizations ||--o{ properties : "org_id"
    organizations ||--o{ bookings : "org_id"
    organizations ||--o{ important_documents : "org_id"

    users ||--o{ users : "manager_id"
    users ||--o{ properties : "tenant_id"
    users ||--o{ bookings : "customer_id"
    users ||--o{ reviews : "customer_id"
    users ||--o{ complaints : "customer_id"
    users ||--o{ notifications : "user_id"
    users ||--o{ user_sessions : "user_id"
    users ||--o{ login_history : "user_id"
    users ||--o{ external_identities : "user_id"
    users ||--o{ user_roles : "user_id"

    roles ||--o{ roles : "parent_role_id"
    roles ||--o{ user_roles : "role_id"
    roles ||--o{ role_permissions : "role_id"
    permissions ||--o{ role_permissions : "permission_id"

    ref_property_types ||--o{ properties : "type"
    ref_room_statuses ||--o{ rooms : "status"
    ref_booking_statuses ||--o{ bookings : "status"
    ref_payment_methods ||--o{ payments : "method"

    properties ||--o{ property_photos : "property_id"
    properties ||--o{ property_facilities : "property_id"
    properties ||--o{ rooms : "property_id"
    properties ||--o{ bookings : "property_id"
    properties ||--o{ complaints : "property_id"
    properties ||--o{ reviews : "property_id"

    rooms ||--o{ bookings : "room_id"
    bookings ||--o{ payments : "booking_id"
```

## 2. Alasan Aturan `ON DELETE` dan `ON UPDATE` Kunci Asing

| Tabel Anak | Kolom FK | Tabel Induk | `ON UPDATE` | `ON DELETE` | Alasan |
|---|---|---|---|---|---|
| `users`, `properties`, `rooms`, `bookings`, `payments`, `messages`, `complaints`, `important_documents` | `org_id` | `organizations(id)` | `CASCADE` | `RESTRICT` | Organisasi yang masih memiliki data aktif tidak boleh terhapus secara tidak sengaja. |
| `properties` | `type` | `ref_property_types(code)` | `CASCADE` | `RESTRICT` | Kategori acuan yang sedang dipakai properti tidak boleh dihapus; perubahan kode acuan otomatis tersinkron. |
| `rooms` | `status` | `ref_room_statuses(code)` | `CASCADE` | `RESTRICT` | Status kamar yang masih dipakai tidak boleh hilang dari tabel acuan. |
| `bookings` | `status` | `ref_booking_statuses(code)` | `CASCADE` | `RESTRICT` | Status pemesanan terjaga agar tidak menyisakan status yatim. |
| `payments` | `method` | `ref_payment_methods(code)` | `CASCADE` | `RESTRICT` | Metode pembayaran terpakai dilindungi dari penghapusan. |
| `property_photos`, `property_facilities`, `rooms` | `property_id` | `properties(id)` | `CASCADE` | `CASCADE` | Foto, fasilitas, dan kamar merupakan bagian langsung dari properti sehingga ikut terhapus bila properti dihapus. |
| `payments` | `booking_id` | `bookings(id)` | `CASCADE` | `CASCADE` | Pembayaran tidak bermakna tanpa transaksi pemesanannya. |
| `user_sessions`, `login_otps`, `external_identities`, `user_roles`, `role_permissions` | `user_id` / `role_id` / `permission_id` | `users` / `roles` / `permissions` | `CASCADE` | `CASCADE` | Data sesi, kredensial, dan tabel penghubung otomatis dibersihkan saat akun atau peran dihapus. |
| `users.manager_id`, `roles.parent_role_id`, `complaints.customer_id`, `complaints.room_id`, `activity_logs.user_id`, `bookings.approved_by`, `important_documents.approved_by` | kolom relasi opsional | `users` / `roles` / `rooms` | `CASCADE` | `SET NULL` | Jejak riwayat, audit, dan pengaduan tetap utuh meski akun atasan/pelapor/penyetuju dihapus. |
