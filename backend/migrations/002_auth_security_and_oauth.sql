-- Migrasi 002: Keamanan autentikasi, sesi, 2FA OTP, OAuth sosial, penggabungan akun, dan magic link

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
  user_id INT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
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
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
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
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  code_hash VARCHAR(128) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_otps_user ON login_otps (user_id, used);

CREATE TABLE IF NOT EXISTS account_status_logs (
  id SERIAL PRIMARY KEY,
  target_user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  actor_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  old_status VARCHAR(20) NOT NULL,
  new_status VARCHAR(20) NOT NULL,
  reason VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_status_logs_target ON account_status_logs (target_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS external_identities (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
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
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  provider VARCHAR(30) NOT NULL CHECK (provider IN ('google', 'facebook', 'x')),
  provider_user_id VARCHAR(150) NOT NULL,
  provider_email VARCHAR(150) NULL,
  used SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS magic_login_tokens (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  email VARCHAR(150) NOT NULL,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  used SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_magic_tokens_user ON magic_login_tokens (user_id, used);
