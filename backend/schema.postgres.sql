-- Skema database SIMKOS (PostgreSQL / Neon)

CREATE TABLE IF NOT EXISTS organizations (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ref_property_types (
  code VARCHAR(20) PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(150) NULL
);

CREATE TABLE IF NOT EXISTS ref_room_statuses (
  code VARCHAR(20) PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(150) NULL
);

CREATE TABLE IF NOT EXISTS ref_booking_statuses (
  code VARCHAR(20) PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(150) NULL
);

CREATE TABLE IF NOT EXISTS ref_payment_methods (
  code VARCHAR(50) PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(150) NULL
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON DELETE RESTRICT,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  password VARCHAR(255) NOT NULL,
  phone VARCHAR(25) NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'customer' CHECK (role IN ('super_admin', 'tenant', 'customer')),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'rejected', 'suspended')),
  photo VARCHAR(255) NULL,
  identity_doc VARCHAR(255) NULL,
  agreement_pdf VARCHAR(255) NULL,
  two_factor_enabled SMALLINT NOT NULL DEFAULT 1,
  has_password SMALLINT NOT NULL DEFAULT 1,
  manager_id INT NULL REFERENCES users(id) ON DELETE SET NULL,
  unit_name VARCHAR(80) NULL,
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_users_org ON users (org_id);

CREATE TABLE IF NOT EXISTS password_resets (
  id SERIAL PRIMARY KEY,
  email VARCHAR(150) NOT NULL,
  token VARCHAR(128) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reset_email ON password_resets (email);

CREATE TABLE IF NOT EXISTS login_history (
  id SERIAL PRIMARY KEY,
  user_id INT NULL REFERENCES users(id) ON DELETE CASCADE,
  email VARCHAR(150) NOT NULL,
  ip_address VARCHAR(64) NULL,
  device VARCHAR(255) NULL,
  result VARCHAR(20) NOT NULL CHECK (result IN ('success', 'failed')),
  reason VARCHAR(150) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_history_user ON login_history (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_sessions (
  id SERIAL PRIMARY KEY,
  jti VARCHAR(64) NOT NULL UNIQUE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_address VARCHAR(64) NULL,
  device VARCHAR(255) NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions (user_id, revoked, expires_at);

CREATE TABLE IF NOT EXISTS login_otps (
  id SERIAL PRIMARY KEY,
  challenge_id VARCHAR(64) NOT NULL UNIQUE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash VARCHAR(128) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_otps_user ON login_otps (user_id, used);

CREATE TABLE IF NOT EXISTS account_status_logs (
  id SERIAL PRIMARY KEY,
  target_user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  old_status VARCHAR(20) NOT NULL,
  new_status VARCHAR(20) NOT NULL,
  reason VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_status_logs_target ON account_status_logs (target_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS external_identities (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(30) NOT NULL CHECK (provider IN ('google', 'facebook', 'x')),
  provider_user_id VARCHAR(150) NOT NULL,
  provider_email VARCHAR(150) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_external_identity UNIQUE (provider, provider_user_id),
  CONSTRAINT uq_user_provider UNIQUE (user_id, provider)
);
CREATE INDEX IF NOT EXISTS idx_external_identities_user ON external_identities (user_id);

CREATE TABLE IF NOT EXISTS oauth_states (
  id SERIAL PRIMARY KEY,
  state VARCHAR(128) NOT NULL UNIQUE,
  provider VARCHAR(30) NOT NULL DEFAULT 'google',
  role_hint VARCHAR(20) NOT NULL DEFAULT 'customer',
  code VARCHAR(128) NULL UNIQUE,
  profile_json TEXT NULL,
  used SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oauth_merge_requests (
  id SERIAL PRIMARY KEY,
  merge_token_hash VARCHAR(128) NOT NULL UNIQUE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(30) NOT NULL CHECK (provider IN ('google', 'facebook', 'x')),
  provider_user_id VARCHAR(150) NOT NULL,
  provider_email VARCHAR(150) NULL,
  used SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS magic_login_tokens (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email VARCHAR(150) NOT NULL,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  used SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_magic_tokens_user ON magic_login_tokens (user_id, used);

-- RBAC dinamis: tabel peran, izin, relasi peran-izin, dan penetapan banyak peran per pengguna
CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(255) NULL,
  parent_role_id INT NULL REFERENCES roles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permissions (
  id SERIAL PRIMARY KEY,
  code VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(255) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NULL,
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_roles (user_id);

-- Fitur 21: Riwayat pemberian, pencabutan, dan kedaluwarsa hak sementara
CREATE TABLE IF NOT EXISTS role_grant_logs (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  actor_id INT NULL REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(20) NOT NULL CHECK (action IN ('grant', 'revoke', 'expire')),
  expires_at TIMESTAMPTZ NULL,
  note VARCHAR(255) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_role_grant_logs_user ON role_grant_logs (user_id, created_at DESC);

-- Fitur 22: Persetujuan perubahan hak sensitif (maker-checker / pemisahan tugas)
CREATE TABLE IF NOT EXISTS access_change_requests (
  id SERIAL PRIMARY KEY,
  target_user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  change_type VARCHAR(20) NOT NULL CHECK (change_type IN ('grant', 'revoke')),
  reason VARCHAR(255) NOT NULL,
  requester_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  approver_id INT NULL REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_note VARCHAR(255) NULL,
  decided_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_access_req_sod CHECK (approver_id IS NULL OR approver_id <> requester_id)
);

-- Fitur 91: Tinjauan hak akses berkala
CREATE TABLE IF NOT EXISTS access_reviews (
  id SERIAL PRIMARY KEY,
  target_user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewer_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  decision VARCHAR(20) NOT NULL CHECK (decision IN ('keep', 'revoke')),
  revoked_role_id INT NULL REFERENCES roles(id) ON DELETE SET NULL,
  note VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Fitur 92: Dokumen penting dengan pemisahan tugas pembuat vs penyetuju di level DB & server
CREATE TABLE IF NOT EXISTS important_documents (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON DELETE RESTRICT,
  doc_number VARCHAR(50) NOT NULL UNIQUE,
  title VARCHAR(150) NOT NULL,
  doc_type VARCHAR(50) NOT NULL DEFAULT 'kontrak_sewa',
  amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_by INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  approved_by INT NULL REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_note VARCHAR(255) NULL,
  decided_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_doc_maker_checker CHECK (approved_by IS NULL OR approved_by <> created_by)
);
CREATE INDEX IF NOT EXISTS idx_important_docs_org ON important_documents (org_id);

CREATE TABLE IF NOT EXISTS properties (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON DELETE RESTRICT,
  tenant_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  type VARCHAR(20) NOT NULL CHECK (type IN ('kos', 'kontrakan')),
  description TEXT NULL,
  address VARCHAR(255) NOT NULL,
  city VARCHAR(100) NULL,
  latitude NUMERIC(10,7) NULL,
  longitude NUMERIC(10,7) NULL,
  whatsapp VARCHAR(25) NULL,
  rules TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_properties_tenant ON properties (tenant_id);
CREATE INDEX IF NOT EXISTS idx_properties_org ON properties (org_id);

CREATE TABLE IF NOT EXISTS property_photos (
  id SERIAL PRIMARY KEY,
  property_id INT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  path VARCHAR(255) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photos_property ON property_photos (property_id);

CREATE TABLE IF NOT EXISTS property_facilities (
  id SERIAL PRIMARY KEY,
  property_id INT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_facilities_property ON property_facilities (property_id);

CREATE TABLE IF NOT EXISTS rooms (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON DELETE RESTRICT,
  property_id INT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  price NUMERIC(12,2) NOT NULL,
  size VARCHAR(50) NULL,
  description VARCHAR(255) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied'))
);
CREATE INDEX IF NOT EXISTS idx_rooms_property ON rooms (property_id);
CREATE INDEX IF NOT EXISTS idx_rooms_org ON rooms (org_id);

CREATE TABLE IF NOT EXISTS bookings (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON DELETE RESTRICT,
  code VARCHAR(30) NOT NULL UNIQUE,
  room_id INT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  property_id INT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  customer_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  approved_by INT NULL REFERENCES users(id) ON DELETE SET NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  duration_months INT NOT NULL DEFAULT 1,
  total NUMERIC(12,2) NOT NULL,
  note VARCHAR(255) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_booking_sod CHECK (approved_by IS NULL OR approved_by <> customer_id)
);
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings (customer_id);
CREATE INDEX IF NOT EXISTS idx_bookings_property ON bookings (property_id);
CREATE INDEX IF NOT EXISTS idx_bookings_room ON bookings (room_id);
CREATE INDEX IF NOT EXISTS idx_bookings_org ON bookings (org_id);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON DELETE RESTRICT,
  booking_id INT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  amount NUMERIC(12,2) NOT NULL,
  method VARCHAR(50) NOT NULL DEFAULT 'Transfer Bank',
  proof VARCHAR(255) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments (booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_org ON payments (org_id);

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON DELETE RESTRICT,
  property_id INT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  customer_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  is_read SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages (property_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_messages_org ON messages (org_id);

CREATE TABLE IF NOT EXISTS complaints (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON DELETE RESTRICT,
  property_id INT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  customer_id INT NULL REFERENCES users(id) ON DELETE SET NULL,
  room_id INT NULL REFERENCES rooms(id) ON DELETE SET NULL,
  reporter_name VARCHAR(100) NOT NULL,
  reporter_email VARCHAR(150) NULL,
  facility VARCHAR(150) NOT NULL,
  description TEXT NOT NULL,
  photo VARCHAR(255) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_complaints_property ON complaints (property_id);
CREATE INDEX IF NOT EXISTS idx_complaints_org ON complaints (org_id);

CREATE TABLE IF NOT EXISTS reviews (
  id SERIAL PRIMARY KEY,
  property_id INT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  customer_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment VARCHAR(500) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_review UNIQUE (property_id, customer_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(150) NOT NULL,
  body VARCHAR(255) NULL,
  link VARCHAR(255) NULL,
  is_read SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, is_read);

-- Penyimpanan file unggahan (foto properti, foto profil, KTP, surat perjanjian PDF, bukti bayar)
-- agar permanen dan aman di lingkungan serverless Vercel + Neon
CREATE TABLE IF NOT EXISTS uploaded_files (
  filename VARCHAR(255) PRIMARY KEY,
  mime_type VARCHAR(100) NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Log aktivitas penting pengguna untuk audit sistem
CREATE TABLE IF NOT EXISTS activity_logs (
  id SERIAL PRIMARY KEY,
  user_id INT NULL REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL,
  target_table VARCHAR(50) NULL,
  target_id INT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_activity_logs_user ON activity_logs (user_id, created_at DESC);

-- Fitur 18: View terbatas untuk pembatasan data menurut kepemilikan & atasan/unit kerja
CREATE OR REPLACE VIEW v_owned_bookings AS
SELECT
  b.*,
  r.name AS room_name,
  p.name AS property_name,
  p.type AS property_type,
  p.tenant_id,
  p.whatsapp,
  b.customer_id AS owner_customer_id,
  p.tenant_id AS owner_tenant_id,
  t.manager_id AS tenant_manager_id,
  t.unit_name AS tenant_unit,
  c.name AS customer_name,
  c.email AS customer_email,
  c.phone AS customer_phone,
  (SELECT COALESCE(SUM(amount),0) FROM payments WHERE booking_id = b.id AND status = 'paid') AS paid_total,
  (SELECT COUNT(*) FROM payments WHERE booking_id = b.id AND status = 'pending') AS pending_payments
FROM bookings b
JOIN rooms r ON r.id = b.room_id
JOIN properties p ON p.id = b.property_id
JOIN users c ON c.id = b.customer_id
JOIN users t ON t.id = p.tenant_id;

CREATE OR REPLACE VIEW v_owned_payments AS
SELECT
  pay.*,
  b.code,
  b.total AS booking_total,
  b.customer_id,
  r.name AS room_name,
  p.name AS property_name,
  p.tenant_id,
  b.customer_id AS owner_customer_id,
  p.tenant_id AS owner_tenant_id,
  t.manager_id AS tenant_manager_id,
  t.unit_name AS tenant_unit,
  c.name AS customer_name
FROM payments pay
JOIN bookings b ON b.id = pay.booking_id
JOIN rooms r ON r.id = b.room_id
JOIN properties p ON p.id = b.property_id
JOIN users c ON c.id = b.customer_id
JOIN users t ON t.id = p.tenant_id;

CREATE OR REPLACE VIEW v_team_properties AS
SELECT
  p.id,
  p.org_id,
  p.tenant_id,
  p.name,
  p.type,
  p.address,
  p.city,
  p.created_at,
  t.name AS tenant_name,
  t.manager_id,
  t.unit_name,
  (SELECT COUNT(*) FROM rooms rm WHERE rm.property_id = p.id) AS total_rooms
FROM properties p
JOIN users t ON t.id = p.tenant_id;
