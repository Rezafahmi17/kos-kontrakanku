const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyui',
  'abc12345',
  'admin123',
  'admin1234',
  'simkos123',
  'iloveyou1',
  'welcome1',
  'rahasia1',
  'rahasiaku1',
  'letmein1',
  'monkey12',
  'test1234',
]);

const PASSWORD_POLICY_TEXT =
  'Minimal 8 karakter, wajib kombinasi huruf dan angka, dan bukan kata sandi umum.';

function validatePassword(password) {
  const val = String(password || '');
  if (val.length < 8) {
    return 'Kata sandi minimal 8 karakter';
  }
  if (!/[A-Za-z]/.test(val) || !/\d/.test(val)) {
    return 'Kata sandi wajib berisi campuran huruf dan angka';
  }
  if (COMMON_PASSWORDS.has(val.toLowerCase())) {
    return 'Kata sandi terlalu umum dan mudah ditebak, gunakan kombinasi lain';
  }
  return null;
}

module.exports = { validatePassword, PASSWORD_POLICY_TEXT, COMMON_PASSWORDS };
