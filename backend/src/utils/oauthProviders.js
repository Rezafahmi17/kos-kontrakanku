const crypto = require('crypto');

/**
 * Konfigurasi dan pemetaan profil penyedia OAuth (Google, Facebook, X).
 * Menambah penyedia baru cukup menambahkan satu entri konfigurasi + fungsi mapProfile.
 */
const OAUTH_PROVIDERS = {
  google: {
    id: 'google',
    label: 'Google',
    clientIdEnv: 'GOOGLE_CLIENT_ID',
    clientSecretEnv: 'GOOGLE_CLIENT_SECRET',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userInfoUrl: 'https://www.googleapis.com/oauth2/v3/userinfo',
    scope: 'openid email profile',
    extraAuthParams: { prompt: 'select_account' },
    mapProfile: (raw) => ({
      provider_user_id: String(raw.sub || raw.id || ''),
      email: String(raw.email || '').trim().toLowerCase(),
      name: String(raw.name || (raw.email ? raw.email.split('@')[0] : 'Pengguna Google')).trim().slice(0, 100),
    }),
  },
  facebook: {
    id: 'facebook',
    label: 'Facebook',
    clientIdEnv: 'FACEBOOK_CLIENT_ID',
    clientSecretEnv: 'FACEBOOK_CLIENT_SECRET',
    authUrl: 'https://www.facebook.com/v19.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v19.0/oauth/access_token',
    userInfoUrl: 'https://graph.facebook.com/me?fields=id,name,email',
    scope: 'email,public_profile',
    extraAuthParams: {},
    mapProfile: (raw) => ({
      provider_user_id: String(raw.id || ''),
      email: String(raw.email || '').trim().toLowerCase(),
      name: String(raw.name || (raw.email ? raw.email.split('@')[0] : 'Pengguna Facebook')).trim().slice(0, 100),
    }),
  },
  x: {
    id: 'x',
    label: 'X',
    clientIdEnv: 'X_CLIENT_ID',
    clientSecretEnv: 'X_CLIENT_SECRET',
    authUrl: 'https://twitter.com/i/oauth2/authorize',
    tokenUrl: 'https://api.twitter.com/2/oauth2/token',
    userInfoUrl: 'https://api.twitter.com/2/users/me',
    scope: 'users.read tweet.read',
    extraAuthParams: {},
    mapProfile: (raw) => {
      const data = raw.data || raw;
      const handle = String(data.username || data.id || 'user').trim().toLowerCase();
      const email = String(data.email || `${handle}@x.local`).trim().toLowerCase();
      return {
        provider_user_id: String(data.id || ''),
        email,
        name: String(data.name || handle).trim().slice(0, 100),
      };
    },
  },
};

function getProviderConfig(providerKey) {
  const key = String(providerKey || '').trim().toLowerCase();
  return OAUTH_PROVIDERS[key] || null;
}

function getCredentials(cfg) {
  const clientId = String(process.env[cfg.clientIdEnv] || '').trim();
  const clientSecret = String(process.env[cfg.clientSecretEnv] || '').trim();
  return { clientId, clientSecret, configured: Boolean(clientId && clientSecret) };
}

function buildSimulatedProfile(cfg, email, name) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || cleanEmail.split('@')[0] || cfg.label).trim().slice(0, 100);
  const hash = crypto.createHash('sha256').update(`${cfg.id}:${cleanEmail}`).digest('hex').slice(0, 24);
  return cfg.mapProfile({
    id: `${cfg.id[0]}-${hash}`,
    sub: `${cfg.id[0]}-${hash}`,
    email: cleanEmail,
    name: cleanName,
  });
}

async function exchangeRealOAuthCode(cfg, code, redirectUri) {
  const { clientId, clientSecret } = getCredentials(cfg);
  const tokenRes = await fetch(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(`Gagal menukar token otorisasi ${cfg.label}. Silakan coba lagi.`);
  }
  const userRes = await fetch(cfg.userInfoUrl, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const rawUser = await userRes.json().catch(() => ({}));
  if (!userRes.ok) {
    throw new Error(`Gagal membaca profil akun ${cfg.label}.`);
  }
  const profile = cfg.mapProfile(rawUser);
  if (!profile.provider_user_id || !profile.email) {
    throw new Error(`Profil ${cfg.label} tidak mengembalikan ID atau email.`);
  }
  return profile;
}

module.exports = {
  OAUTH_PROVIDERS,
  getProviderConfig,
  getCredentials,
  buildSimulatedProfile,
  exchangeRealOAuthCode,
};
