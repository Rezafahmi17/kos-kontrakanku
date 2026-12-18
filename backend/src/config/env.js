/**
 * Fitur 162: Pemuatan konfigurasi terpisah menurut lingkungan (development, test, production)
 * Perpindahan lingkungan cukup mengganti APP_ENV / NODE_ENV tanpa mengubah kode.
 */
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

function loadEnvironment() {
  const rootDir = path.join(__dirname, '..', '..');
  const envName = (process.env.APP_ENV || process.env.NODE_ENV || 'development').trim().toLowerCase();

  // Muat file spesifik lingkungan bila tersedia (.env.test, .env.production, .env.development), lalu fallback .env
  const specificPath = path.join(rootDir, `.env.${envName}`);
  const defaultPath = path.join(rootDir, '.env');

  if (fs.existsSync(specificPath)) {
    dotenv.config({ path: specificPath, override: false });
  }
  if (fs.existsSync(defaultPath)) {
    dotenv.config({ path: defaultPath, override: false });
  }

  // Jika lingkungan 'test' dan DATABASE_URL_TEST diatur, arahkan koneksi uji ke database uji (bukan produksi)
  const activeDbUrl =
    envName === 'test' && process.env.DATABASE_URL_TEST
      ? process.env.DATABASE_URL_TEST
      : process.env.DATABASE_URL || '';

  return {
    envName,
    isTest: envName === 'test',
    isProd: envName === 'production',
    isDev: envName === 'development',
    databaseUrl: activeDbUrl.trim(),
  };
}

module.exports = { loadEnvironment };
