-- Migrasi 003: RBAC dinamis bertingkat, hak sementara, persetujuan perubahan hak, tinjauan berkala, dan dokumen penting

CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(255) NULL,
  parent_role_id INT NULL REFERENCES roles(id) ON UPDATE CASCADE ON DELETE SET NULL,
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
  role_id INT NOT NULL REFERENCES roles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  permission_id INT NOT NULL REFERENCES permissions(id) ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  role_id INT NOT NULL REFERENCES roles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NULL,
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_roles (user_id);

CREATE TABLE IF NOT EXISTS role_grant_logs (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  role_id INT NOT NULL REFERENCES roles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  actor_id INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  action VARCHAR(20) NOT NULL CHECK (action IN ('grant', 'revoke', 'expire')),
  expires_at TIMESTAMPTZ NULL,
  note VARCHAR(255) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_role_grant_logs_user ON role_grant_logs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS access_change_requests (
  id SERIAL PRIMARY KEY,
  target_user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  role_id INT NOT NULL REFERENCES roles(id) ON UPDATE CASCADE ON DELETE CASCADE,
  change_type VARCHAR(20) NOT NULL CHECK (change_type IN ('grant', 'revoke')),
  reason VARCHAR(255) NOT NULL,
  requester_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  approver_id INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_note VARCHAR(255) NULL,
  decided_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_access_req_sod CHECK (approver_id IS NULL OR approver_id <> requester_id)
);

CREATE TABLE IF NOT EXISTS access_reviews (
  id SERIAL PRIMARY KEY,
  target_user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  reviewer_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  decision VARCHAR(20) NOT NULL CHECK (decision IN ('keep', 'revoke')),
  revoked_role_id INT NULL REFERENCES roles(id) ON UPDATE CASCADE ON DELETE SET NULL,
  note VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS important_documents (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL DEFAULT 1 REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  doc_number VARCHAR(50) NOT NULL UNIQUE,
  title VARCHAR(150) NOT NULL,
  doc_type VARCHAR(50) NOT NULL DEFAULT 'kontrak_sewa',
  amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  created_by INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  approved_by INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_note VARCHAR(255) NULL,
  decided_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_doc_maker_checker CHECK (approved_by IS NULL OR approved_by <> created_by)
);
CREATE INDEX IF NOT EXISTS idx_important_docs_org ON important_documents (org_id);
