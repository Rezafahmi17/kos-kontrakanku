/**
 * Fitur 143 & 149: Enkripsi AES-256-GCM kolom data pribadi (kunci di luar DB) + penyamaran tampilan/ekspor
 */
const crypto = require('crypto');

function getEncryptionKeyBuffer() {
  const raw = (process.env.PII_ENCRYPTION_KEY || process.env.JWT_SECRET || '').trim();
  if (!raw) {
    throw new Error('PII_ENCRYPTION_KEY tidak terkonfigurasi di environment');
  }
  // Turunkan kunci 32-byte (256-bit) secara deterministik dari env rahasia di luar database
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function encryptPii(plaintext) {
  if (plaintext === null || plaintext === undefined || plaintext === '') return null;
  const key = getEncryptionKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptPii(ciphertext) {
  if (!ciphertext) return null;
  const str = String(ciphertext);
  if (!str.startsWith('enc:v1:')) return str;
  const parts = str.split(':');
  if (parts.length !== 5) throw new Error('Format ciphertext PII tidak valid');
  const key = getEncryptionKeyBuffer();
  const iv = Buffer.from(parts[2], 'hex');
  const tag = Buffer.from(parts[3], 'hex');
  const data = Buffer.from(parts[4], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(data), decipher.final()]);
  return dec.toString('utf8');
}

// Fitur 149: Penyamaran (masking) NIK & nomor rekening/kartu untuk tampilan & ekspor tanpa hak penuh
function maskNik(nik) {
  if (!nik) return null;
  const s = String(nik);
  if (s.length < 8) return '****';
  return `${s.slice(0, 4)}${'*'.repeat(s.length - 8)}${s.slice(-4)}`;
}

function maskAccountNumber(acc) {
  if (!acc) return null;
  const s = String(acc);
  if (s.length <= 4) return '****';
  return `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
}

// Fitur 141: Output encoding HTML agar masukan berisi skrip tampil sebagai teks biasa
function encodeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = { encryptPii, decryptPii, maskNik, maskAccountNumber, encodeHtml };
