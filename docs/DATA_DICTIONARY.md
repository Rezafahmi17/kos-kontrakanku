# Kamus Data Lengkap SIMKOS (PostgreSQL / Neon)

Total tabel basis data: **40 tabel** (dihasilkan langsung dari `information_schema` PostgreSQL Neon).

## Tabel `access_change_requests`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('access_change_requests_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `target_user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna yang menjadi objek aksi | 4 |
| `role_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke peran (roles.id) | 2 |
| `change_type` | VARCHAR(20) | NOT NULL | - | Jenis perubahan hak (grant atau revoke) | grant |
| `reason` | VARCHAR(255) | NOT NULL | - | Alasan penolakan, perubahan status, atau pengajuan | Pelanggaran aturan |
| `requester_id` | INTEGER | NOT NULL | - | Kunci asing pengaju perubahan hak sensitif | 1 |
| `approver_id` | INTEGER | NULL | - | Kunci asing penyetuju (wajib berbeda dari pengaju) | 2 |
| `status` | VARCHAR(20) | NOT NULL | `'pending'::character varying` | Status aktif entitas (terjaga CHECK/FK acuan) | active / pending |
| `decision_note` | VARCHAR(255) | NULL | - | Catatan keputusan persetujuan | Terverifikasi |
| `decided_at` | TIMESTAMPTZ | NULL | - | Waktu keputusan persetujuan ditetapkan | 2026-12-18T10:00:00Z |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `access_reviews`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('access_reviews_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `target_user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna yang menjadi objek aksi | 4 |
| `reviewer_id` | INTEGER | NOT NULL | - | Kunci asing peninjau hak akses berkala | 1 |
| `decision` | VARCHAR(20) | NOT NULL | - | Keputusan tinjauan berkala (keep atau revoke) | keep |
| `revoked_role_id` | INTEGER | NULL | - | Kunci asing peran yang dicabut saat tinjauan berkala | 2 |
| `note` | VARCHAR(255) | NOT NULL | - | Catatan tambahan transaksi atau keputusan | Disetujui pemeriksa |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `account_status_logs`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('account_status_logs_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `target_user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna yang menjadi objek aksi | 4 |
| `actor_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pelaku aksi (admin/pengguna) | 1 |
| `old_status` | VARCHAR(20) | NOT NULL | - | Status akun sebelum diubah | active |
| `new_status` | VARCHAR(20) | NOT NULL | - | Status akun setelah diubah | suspended |
| `reason` | VARCHAR(255) | NOT NULL | - | Alasan penolakan, perubahan status, atau pengajuan | Pelanggaran aturan |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `activity_logs`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('activity_logs_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `user_id` | INTEGER | NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `action` | VARCHAR(100) | NOT NULL | - | Kode aktivitas audit atau aksi hak akses | login / grant / revoke |
| `target_table` | VARCHAR(50) | NULL | - | Nama tabel sasaran aktivitas audit | bookings |
| `target_id` | INTEGER | NULL | - | ID baris sasaran aktivitas audit | 12 |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `bookings`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('bookings_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `code` | VARCHAR(30) | NOT NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `room_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke kamar (rooms.id) | 5 |
| `property_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke properti (properties.id) | 1 |
| `customer_id` | INTEGER | NOT NULL | - | Kunci asing penyewa (users.id) | 3 |
| `start_date` | DATE | NOT NULL | - | Tanggal mulai menempati kamar | 2026-01-01 |
| `end_date` | DATE | NOT NULL | - | Tanggal selesai masa sewa (CHECK >= start_date) | 2026-04-01 |
| `duration_months` | INTEGER | NOT NULL | `1` | Durasi sewa dalam bulan (CHECK >= 1) | 3 |
| `total` | NUMERIC(12,2) | NOT NULL | - | Total biaya sewa tersimpan saat transaksi (CHECK >= 0) | 4500000.00 |
| `note` | VARCHAR(255) | NULL | - | Catatan tambahan transaksi atau keputusan | Disetujui pemeriksa |
| `status` | VARCHAR(20) | NOT NULL | `'pending'::character varying` | Status aktif entitas (terjaga CHECK/FK acuan) | active / pending |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |
| `org_id` | INTEGER | NOT NULL | `1` | Kunci asing merujuk ke organisasi (multi-organisasi) | 1 |
| `approved_by` | INTEGER | NULL | - | Kunci asing penyetuju (wajib berbeda dari pembuat) | 2 |

## Tabel `complaints`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('complaints_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `property_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke properti (properties.id) | 1 |
| `customer_id` | INTEGER | NULL | - | Kunci asing penyewa (users.id) | 3 |
| `room_id` | INTEGER | NULL | - | Kunci asing merujuk ke kamar (rooms.id) | 5 |
| `reporter_name` | VARCHAR(100) | NOT NULL | - | Snapshot nama pelapor pengaduan | Budi Santoso |
| `reporter_email` | VARCHAR(150) | NULL | - | Snapshot email pelapor pengaduan | budi@example.com |
| `facility` | VARCHAR(150) | NOT NULL | - | Nama fasilitas yang dilaporkan rusak | AC Kamar |
| `description` | TEXT | NOT NULL | - | Penjelasan rinci entitas atau keluhan | AC kamar tidak dingin |
| `photo` | VARCHAR(255) | NULL | - | Nama berkas foto yang tersimpan di uploaded_files | 1735001-foto.jpg |
| `status` | VARCHAR(20) | NOT NULL | `'open'::character varying` | Status aktif entitas (terjaga CHECK/FK acuan) | active / pending |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |
| `org_id` | INTEGER | NOT NULL | `1` | Kunci asing merujuk ke organisasi (multi-organisasi) | 1 |

## Tabel `exchange_rates`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('exchange_rates_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `from_code` | VARCHAR(16) | NOT NULL | - | Kolom from_code pada tabel exchange_rates | - |
| `to_code` | VARCHAR(16) | NOT NULL | - | Kolom to_code pada tabel exchange_rates | - |
| `rate` | NUMERIC(18,6) | NOT NULL | - | Kolom rate pada tabel exchange_rates | - |
| `valid_from` | DATE | NOT NULL | - | Kolom valid_from pada tabel exchange_rates | - |
| `valid_to` | DATE | NULL | - | Kolom valid_to pada tabel exchange_rates | - |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `external_identities`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('external_identities_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `provider` | VARCHAR(30) | NOT NULL | - | Nama penyedia OAuth sosial (google, facebook, x) | google |
| `provider_user_id` | VARCHAR(150) | NOT NULL | - | ID unik pengguna di penyedia OAuth eksternal | g-9f12ab34... |
| `provider_email` | VARCHAR(150) | NULL | - | Alamat email dari penyedia OAuth eksternal | budi@gmail.com |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `important_documents`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('important_documents_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `org_id` | INTEGER | NOT NULL | `1` | Kunci asing merujuk ke organisasi (multi-organisasi) | 1 |
| `doc_number` | VARCHAR(50) | NOT NULL | - | Nomor unik dokumen penting | DOC-M4K8P1 |
| `title` | VARCHAR(150) | NOT NULL | - | Judul notifikasi atau dokumen penting | Kontrak Sewa Kamar A1 |
| `doc_type` | VARCHAR(50) | NOT NULL | `'kontrak_sewa'::character varying` | Jenis dokumen penting | kontrak_sewa |
| `amount` | NUMERIC(12,2) | NOT NULL | `0` | Nominal pembayaran atau nilai dokumen | 1500000.00 |
| `created_by` | INTEGER | NOT NULL | - | Kunci asing pembuat dokumen penting (users.id) | 1 |
| `approved_by` | INTEGER | NULL | - | Kunci asing penyetuju (wajib berbeda dari pembuat) | 2 |
| `status` | VARCHAR(20) | NOT NULL | `'pending'::character varying` | Status aktif entitas (terjaga CHECK/FK acuan) | active / pending |
| `decision_note` | VARCHAR(255) | NULL | - | Catatan keputusan persetujuan | Terverifikasi |
| `decided_at` | TIMESTAMPTZ | NULL | - | Waktu keputusan persetujuan ditetapkan | 2026-12-18T10:00:00Z |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `locations`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('locations_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `code` | VARCHAR(50) | NOT NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `name` | VARCHAR(120) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `level_type` | VARCHAR(30) | NOT NULL | `'kota'::character varying` | Kolom level_type pada tabel locations | - |
| `parent_id` | INTEGER | NULL | - | Kolom parent_id pada tabel locations | - |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `login_history`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('login_history_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `user_id` | INTEGER | NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `email` | VARCHAR(150) | NOT NULL | - | Alamat email unik pengguna | budi@example.com |
| `ip_address` | VARCHAR(64) | NULL | - | Alamat IP perangkat saat masuk | 103.10.20.30 |
| `device` | VARCHAR(255) | NULL | - | Ringkasan browser dan sistem operasi perangkat | Chrome · Windows |
| `result` | VARCHAR(20) | NOT NULL | - | Hasil percobaan masuk (success atau failed) | success |
| `reason` | VARCHAR(150) | NULL | - | Alasan penolakan, perubahan status, atau pengajuan | Pelanggaran aturan |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `login_otps`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('login_otps_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `challenge_id` | VARCHAR(64) | NOT NULL | - | ID unik sesi tantangan 2FA | 550e8400-e29b-... |
| `user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `code_hash` | VARCHAR(128) | NOT NULL | - | Hash SHA-256 kode OTP 6 digit verifikasi 2 langkah | 5e884898da... |
| `expires_at` | TIMESTAMPTZ | NOT NULL | - | Waktu kedaluwarsa token, sesi, atau hak sementara | 2026-12-25T09:00:00Z |
| `used` | SMALLINT | NOT NULL | `0` | Penanda sekali pakai (0=belum, 1=sudah dipakai) | 0 |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `magic_login_tokens`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('magic_login_tokens_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `email` | VARCHAR(150) | NOT NULL | - | Alamat email unik pengguna | budi@example.com |
| `token_hash` | VARCHAR(128) | NOT NULL | - | Hash SHA-256 token masuk tanpa sandi sekali pakai | a665a45920... |
| `used` | SMALLINT | NOT NULL | `0` | Penanda sekali pakai (0=belum, 1=sudah dipakai) | 0 |
| `expires_at` | TIMESTAMPTZ | NOT NULL | - | Waktu kedaluwarsa token, sesi, atau hak sementara | 2026-12-25T09:00:00Z |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `merged_data_archives`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('merged_data_archives_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `entity_type` | VARCHAR(40) | NOT NULL | `'properties'::character varying` | Kolom entity_type pada tabel merged_data_archives | - |
| `source_id` | INTEGER | NOT NULL | - | Kolom source_id pada tabel merged_data_archives | - |
| `target_id` | INTEGER | NOT NULL | - | ID baris sasaran aktivitas audit | 12 |
| `source_snapshot` | JSONB | NOT NULL | - | Kolom source_snapshot pada tabel merged_data_archives | - |
| `moved_counts` | JSONB | NOT NULL | - | Kolom moved_counts pada tabel merged_data_archives | - |
| `merged_by` | INTEGER | NULL | - | Kolom merged_by pada tabel merged_data_archives | - |
| `note` | VARCHAR(255) | NULL | - | Catatan tambahan transaksi atau keputusan | Disetujui pemeriksa |
| `merged_at` | TIMESTAMPTZ | NOT NULL | `now()` | Kolom merged_at pada tabel merged_data_archives | - |

## Tabel `messages`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('messages_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `property_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke properti (properties.id) | 1 |
| `customer_id` | INTEGER | NOT NULL | - | Kunci asing penyewa (users.id) | 3 |
| `sender_id` | INTEGER | NOT NULL | - | Kunci asing pengirim pesan chat (users.id) | 3 |
| `body` | TEXT | NOT NULL | - | Isi pesan chat atau notifikasi | Apakah kamar masih kosong? |
| `is_read` | SMALLINT | NOT NULL | `0` | Status sudah dibaca (0=belum, 1=sudah) | 0 |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |
| `org_id` | INTEGER | NOT NULL | `1` | Kunci asing merujuk ke organisasi (multi-organisasi) | 1 |

## Tabel `notifications`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('notifications_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `title` | VARCHAR(150) | NOT NULL | - | Judul notifikasi atau dokumen penting | Kontrak Sewa Kamar A1 |
| `body` | VARCHAR(255) | NULL | - | Isi pesan chat atau notifikasi | Apakah kamar masih kosong? |
| `link` | VARCHAR(255) | NULL | - | Tautan tujuan notifikasi di aplikasi | /pesanan |
| `is_read` | SMALLINT | NOT NULL | `0` | Status sudah dibaca (0=belum, 1=sudah) | 0 |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `oauth_merge_requests`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('oauth_merge_requests_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `merge_token_hash` | VARCHAR(128) | NOT NULL | - | Hash SHA-256 token konfirmasi penggabungan akun sosial | e3b0c44298... |
| `user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `provider` | VARCHAR(30) | NOT NULL | - | Nama penyedia OAuth sosial (google, facebook, x) | google |
| `provider_user_id` | VARCHAR(150) | NOT NULL | - | ID unik pengguna di penyedia OAuth eksternal | g-9f12ab34... |
| `provider_email` | VARCHAR(150) | NULL | - | Alamat email dari penyedia OAuth eksternal | budi@gmail.com |
| `used` | SMALLINT | NOT NULL | `0` | Penanda sekali pakai (0=belum, 1=sudah dipakai) | 0 |
| `expires_at` | TIMESTAMPTZ | NOT NULL | - | Waktu kedaluwarsa token, sesi, atau hak sementara | 2026-12-25T09:00:00Z |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `oauth_states`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('oauth_states_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `state` | VARCHAR(128) | NOT NULL | - | Token anti-CSRF OAuth berbatas waktu | 9b1deb4d-3b7d-... |
| `provider` | VARCHAR(30) | NOT NULL | `'google'::character varying` | Nama penyedia OAuth sosial (google, facebook, x) | google |
| `role_hint` | VARCHAR(20) | NOT NULL | `'customer'::character varying` | Petunjuk peran saat memulai alur OAuth | customer |
| `code` | VARCHAR(128) | NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `profile_json` | TEXT | NULL | - | Cuplikan profil sementara selama pertukaran kode OAuth | {"email":"..."} |
| `used` | SMALLINT | NOT NULL | `0` | Penanda sekali pakai (0=belum, 1=sudah dipakai) | 0 |
| `expires_at` | TIMESTAMPTZ | NOT NULL | - | Waktu kedaluwarsa token, sesi, atau hak sementara | 2026-12-25T09:00:00Z |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `organizations`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('organizations_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `code` | VARCHAR(50) | NOT NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `name` | VARCHAR(120) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `password_resets`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('password_resets_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `email` | VARCHAR(150) | NOT NULL | - | Alamat email unik pengguna | budi@example.com |
| `token` | VARCHAR(128) | NOT NULL | - | Hash SHA-256 token reset kata sandi sekali pakai | 9f86d08188... |
| `expires_at` | TIMESTAMPTZ | NOT NULL | - | Waktu kedaluwarsa token, sesi, atau hak sementara | 2026-12-25T09:00:00Z |
| `used` | SMALLINT | NOT NULL | `0` | Penanda sekali pakai (0=belum, 1=sudah dipakai) | 0 |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `payments`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('payments_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `booking_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pemesanan (bookings.id) | 10 |
| `amount` | NUMERIC(12,2) | NOT NULL | - | Nominal pembayaran atau nilai dokumen | 1500000.00 |
| `method` | VARCHAR(50) | NOT NULL | `'Transfer Bank'::character varying` | Metode pembayaran merujuk ke ref_payment_methods.code | Transfer Bank |
| `proof` | VARCHAR(255) | NULL | - | Nama berkas bukti transfer pembayaran | bukti-101.jpg |
| `status` | VARCHAR(20) | NOT NULL | `'pending'::character varying` | Status aktif entitas (terjaga CHECK/FK acuan) | active / pending |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |
| `org_id` | INTEGER | NOT NULL | `1` | Kunci asing merujuk ke organisasi (multi-organisasi) | 1 |

## Tabel `permissions`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('permissions_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `code` | VARCHAR(80) | NOT NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `name` | VARCHAR(120) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `description` | VARCHAR(255) | NULL | - | Penjelasan rinci entitas atau keluhan | AC kamar tidak dingin |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `properties`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('properties_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `tenant_id` | INTEGER | NOT NULL | - | Kunci asing pemilik/pengelola properti (users.id) | 2 |
| `name` | VARCHAR(150) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `type` | VARCHAR(20) | NOT NULL | - | Kategori properti merujuk ke ref_property_types.code | kos |
| `description` | TEXT | NULL | - | Penjelasan rinci entitas atau keluhan | AC kamar tidak dingin |
| `address` | VARCHAR(255) | NOT NULL | - | Alamat lengkap properti | Jl. Sukabirus No. 12 |
| `city` | VARCHAR(100) | NULL | - | Kota lokasi properti | Bandung |
| `latitude` | NUMERIC(10,7) | NULL | - | Koordinat lintang peta properti | -6.9733165 |
| `longitude` | NUMERIC(10,7) | NULL | - | Koordinat bujur peta properti | 107.6303477 |
| `whatsapp` | VARCHAR(25) | NULL | - | Nomor WhatsApp pengelola properti | 6281234567890 |
| `rules` | TEXT | NULL | - | Peraturan penghuni kos/kontrakan | Dilarang merokok di dalam kamar |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |
| `org_id` | INTEGER | NOT NULL | `1` | Kunci asing merujuk ke organisasi (multi-organisasi) | 1 |
| `deleted_at` | TIMESTAMPTZ | NULL | - | Kolom deleted_at pada tabel properties | - |
| `deleted_by` | INTEGER | NULL | - | Kolom deleted_by pada tabel properties | - |
| `import_code` | VARCHAR(60) | NULL | - | Kolom import_code pada tabel properties | - |

## Tabel `property_facilities`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('property_facilities_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `property_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke properti (properties.id) | 1 |
| `name` | VARCHAR(100) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |

## Tabel `property_photos`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('property_photos_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `property_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke properti (properties.id) | 1 |
| `path` | VARCHAR(255) | NOT NULL | - | Nama berkas foto properti | kamar-1.jpg |

## Tabel `property_versions`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('property_versions_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `property_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke properti (properties.id) | 1 |
| `version_no` | INTEGER | NOT NULL | - | Kolom version_no pada tabel property_versions | - |
| `snapshot_json` | JSONB | NOT NULL | - | Kolom snapshot_json pada tabel property_versions | - |
| `changed_by` | INTEGER | NULL | - | Kolom changed_by pada tabel property_versions | - |
| `change_note` | VARCHAR(255) | NULL | - | Kolom change_note pada tabel property_versions | - |
| `changed_at` | TIMESTAMPTZ | NOT NULL | `now()` | Kolom changed_at pada tabel property_versions | - |

## Tabel `ref_booking_statuses`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `code` (PK) | VARCHAR(20) | NOT NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `name` | VARCHAR(60) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `description` | VARCHAR(150) | NULL | - | Penjelasan rinci entitas atau keluhan | AC kamar tidak dingin |

## Tabel `ref_payment_methods`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `code` (PK) | VARCHAR(50) | NOT NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `name` | VARCHAR(80) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `description` | VARCHAR(150) | NULL | - | Penjelasan rinci entitas atau keluhan | AC kamar tidak dingin |

## Tabel `ref_property_types`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `code` (PK) | VARCHAR(20) | NOT NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `name` | VARCHAR(60) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `description` | VARCHAR(150) | NULL | - | Penjelasan rinci entitas atau keluhan | AC kamar tidak dingin |

## Tabel `ref_room_statuses`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `code` (PK) | VARCHAR(20) | NOT NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `name` | VARCHAR(60) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `description` | VARCHAR(150) | NULL | - | Penjelasan rinci entitas atau keluhan | AC kamar tidak dingin |

## Tabel `reviews`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('reviews_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `property_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke properti (properties.id) | 1 |
| `customer_id` | INTEGER | NOT NULL | - | Kunci asing penyewa (users.id) | 3 |
| `rating` | SMALLINT | NOT NULL | - | Nilai ulasan penyewa rentang 1 sampai 5 | 5 |
| `comment` | VARCHAR(500) | NULL | - | Komentar ulasan penyewa | Bersih dan nyaman |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `role_grant_logs`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('role_grant_logs_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `role_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke peran (roles.id) | 2 |
| `actor_id` | INTEGER | NULL | - | Kunci asing merujuk ke pelaku aksi (admin/pengguna) | 1 |
| `action` | VARCHAR(20) | NOT NULL | - | Kode aktivitas audit atau aksi hak akses | login / grant / revoke |
| `expires_at` | TIMESTAMPTZ | NULL | - | Waktu kedaluwarsa token, sesi, atau hak sementara | 2026-12-25T09:00:00Z |
| `note` | VARCHAR(255) | NULL | - | Catatan tambahan transaksi atau keputusan | Disetujui pemeriksa |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `role_permissions`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `role_id` (PK) | INTEGER | NOT NULL | - | Kunci asing merujuk ke peran (roles.id) | 2 |
| `permission_id` (PK) | INTEGER | NOT NULL | - | Kunci asing merujuk ke izin (permissions.id) | 4 |

## Tabel `roles`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('roles_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `code` | VARCHAR(50) | NOT NULL | - | Kode unik entitas/acuan | kos / BK2026A |
| `name` | VARCHAR(100) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `description` | VARCHAR(255) | NULL | - | Penjelasan rinci entitas atau keluhan | AC kamar tidak dingin |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |
| `parent_role_id` | INTEGER | NULL | - | Kunci asing peran induk untuk pewarisan hak (CTE rekursif) | 1 |

## Tabel `rooms`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('rooms_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `property_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke properti (properties.id) | 1 |
| `name` | VARCHAR(100) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `price` | NUMERIC(12,2) | NOT NULL | - | Harga sewa kamar per bulan (CHECK >= 0) | 1500000.00 |
| `size` | VARCHAR(50) | NULL | - | Ukuran dimensi kamar | 3x4 m |
| `description` | VARCHAR(255) | NULL | - | Penjelasan rinci entitas atau keluhan | AC kamar tidak dingin |
| `status` | VARCHAR(20) | NOT NULL | `'available'::character varying` | Status aktif entitas (terjaga CHECK/FK acuan) | active / pending |
| `org_id` | INTEGER | NOT NULL | `1` | Kunci asing merujuk ke organisasi (multi-organisasi) | 1 |

## Tabel `schema_migrations`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `version` (PK) | VARCHAR(120) | NOT NULL | - | Nama berkas versi migrasi SQL | 001_initial_core_schema.sql |
| `applied_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu versi migrasi SQL diterapkan | 2026-12-18T09:00:00Z |

## Tabel `uploaded_files`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `filename` (PK) | VARCHAR(255) | NOT NULL | - | Nama berkas unik sebagai kunci utama uploaded_files | 1735001-doc.pdf |
| `mime_type` | VARCHAR(100) | NOT NULL | - | Tipe MIME berkas unggahan | application/pdf |
| `data` | BYTEA | NOT NULL | - | Isi biner berkas tersimpan di PostgreSQL (BYTEA) | <binary bytes> |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `user_roles`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `user_id` (PK) | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `role_id` (PK) | INTEGER | NOT NULL | - | Kunci asing merujuk ke peran (roles.id) | 2 |
| `assigned_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu peran ditetapkan kepada pengguna | 2026-12-18T09:00:00Z |
| `expires_at` | TIMESTAMPTZ | NULL | - | Waktu kedaluwarsa token, sesi, atau hak sementara | 2026-12-25T09:00:00Z |

## Tabel `user_sessions`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('user_sessions_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `jti` | VARCHAR(64) | NOT NULL | - | ID unik token sesi JWT (tersimpan di user_sessions) | c9bf9e57-1685-... |
| `user_id` | INTEGER | NOT NULL | - | Kunci asing merujuk ke pengguna (users.id) | 3 |
| `ip_address` | VARCHAR(64) | NULL | - | Alamat IP perangkat saat masuk | 103.10.20.30 |
| `device` | VARCHAR(255) | NULL | - | Ringkasan browser dan sistem operasi perangkat | Chrome · Windows |
| `expires_at` | TIMESTAMPTZ | NOT NULL | - | Waktu kedaluwarsa token, sesi, atau hak sementara | 2026-12-25T09:00:00Z |
| `revoked` | SMALLINT | NOT NULL | `0` | Penanda sesi dicabut (0=aktif, 1=dicabut) | 0 |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |

## Tabel `users`

| Kolom | Tipe Data | Boleh Kosong | Nilai Bawaan | Keterangan | Contoh Isi |
|---|---|---|---|---|---|
| `id` (PK) | INTEGER | NOT NULL | `nextval('users_id_seq'::regclass)` | Kunci utama unik baris data | 1 |
| `name` | VARCHAR(100) | NOT NULL | - | Nama lengkap entitas | Kos Melati Indah |
| `email` | VARCHAR(150) | NOT NULL | - | Alamat email unik pengguna | budi@example.com |
| `password` | VARCHAR(255) | NOT NULL | - | Hash bcrypt satu arah kata sandi (dengan salt) | $2a$10$... |
| `phone` | VARCHAR(25) | NULL | - | Nomor telepon atau WhatsApp | 081234567890 |
| `role` | VARCHAR(20) | NOT NULL | `'customer'::character varying` | Peran dasar pengguna (super_admin, tenant, customer) | customer |
| `status` | VARCHAR(20) | NOT NULL | `'active'::character varying` | Status aktif entitas (terjaga CHECK/FK acuan) | active / pending |
| `photo` | VARCHAR(255) | NULL | - | Nama berkas foto yang tersimpan di uploaded_files | 1735001-foto.jpg |
| `identity_doc` | VARCHAR(255) | NULL | - | Berkas kartu identitas (KTP/SIM) pendaftar tenan | ktp-123.jpg |
| `agreement_pdf` | VARCHAR(255) | NULL | - | Berkas surat perjanjian PDF pendaftar tenan | perjanjian-123.pdf |
| `created_at` | TIMESTAMPTZ | NOT NULL | `now()` | Waktu pencatatan baris data dibuat | 2026-12-18T09:00:00Z |
| `failed_attempts` | INTEGER | NOT NULL | `0` | Jumlah percobaan masuk gagal berturut-turut | 0 |
| `locked_until` | TIMESTAMPTZ | NULL | - | Batas waktu penguncian akun sementara | 2026-12-18T10:30:00Z |
| `two_factor_enabled` | SMALLINT | NOT NULL | `1` | Penanda aktif tidaknya verifikasi dua langkah (1/0) | 1 |
| `has_password` | SMALLINT | NOT NULL | `1` | Penanda apakah akun sudah mengatur kata sandi lokal (1/0) | 1 |
| `manager_id` | INTEGER | NULL | - | Kunci asing merujuk ke atasan/koordinator unit kerja | 2 |
| `unit_name` | VARCHAR(80) | NULL | - | Nama unit kerja atau wilayah pengelolaan | Unit Utara |
| `org_id` | INTEGER | NOT NULL | `1` | Kunci asing merujuk ke organisasi (multi-organisasi) | 1 |

