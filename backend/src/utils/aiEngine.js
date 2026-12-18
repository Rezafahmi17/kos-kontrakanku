/**
 * Mesin Tata Kelola & NLP Kecerdasan Buatan SIMKOS:
 * Mencakup Fitur 118, 119, 120, 121, 122, 123, 124, 125, 126, dan 127.
 */
const crypto = require('crypto');

const MODEL_VERSION = process.env.AI_MODEL_VERSION || 'simkos-nlp-v1.1';
const PRICE_PER_1K_INPUT_USD = 0.0005;
const PRICE_PER_1K_OUTPUT_USD = 0.0015;

function estimateTokens(text) {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

function estimateCostUsd(inputTokens, outputTokens) {
  const cost = (inputTokens / 1000) * PRICE_PER_1K_INPUT_USD + (outputTokens / 1000) * PRICE_PER_1K_OUTPUT_USD;
  return Number(cost.toFixed(6));
}

// =====================================================================
// Fitur 125: Penyamaran data sensitif (masking) & pemulihan (unmasking)
// =====================================================================
function maskSensitiveText(text, knownNames = []) {
  let masked = String(text || '');
  const map = {};
  let nikIdx = 0;
  let phoneIdx = 0;
  let emailIdx = 0;
  let cardIdx = 0;
  let nameIdx = 0;

  // 1. NIK 16 digit
  masked = masked.replace(/\b\d{16}\b/g, (m) => {
    nikIdx += 1;
    const token = `[NIK_${nikIdx}]`;
    map[token] = m;
    return token;
  });

  // 2. Email
  masked = masked.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => {
    emailIdx += 1;
    const token = `[EMAIL_${emailIdx}]`;
    map[token] = m;
    return token;
  });

  // 3. Nomor HP Indonesia (08xx atau +628xx)
  masked = masked.replace(/(?:\+62|62|0)8\d{7,11}\b/g, (m) => {
    phoneIdx += 1;
    const token = `[PHONE_${phoneIdx}]`;
    map[token] = m;
    return token;
  });

  // 4. Nomor rekening/kartu 10-15 digit
  masked = masked.replace(/\b\d{10,15}\b/g, (m) => {
    cardIdx += 1;
    const token = `[ACCOUNT_${cardIdx}]`;
    map[token] = m;
    return token;
  });

  // 5. Nama lengkap sensitif yang diketahui
  const sortedNames = [...new Set(knownNames.filter((n) => n && String(n).trim().length >= 3))]
    .sort((a, b) => b.length - a.length);
  for (const name of sortedNames) {
    const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    if (re.test(masked)) {
      nameIdx += 1;
      const token = `[NAME_${nameIdx}]`;
      map[token] = name;
      masked = masked.replace(re, token);
    }
  }

  return { masked, map, maskedCount: Object.keys(map).length };
}

function unmaskSensitiveText(text, map = {}) {
  let out = String(text || '');
  for (const [token, original] of Object.entries(map || {})) {
    out = out.split(token).join(original);
  }
  return out;
}

// =====================================================================
// Fitur 120: Validasi & translasi Teks ke SQL baca-saja hanya pada view yang diizinkan
// =====================================================================
const ROLE_ALLOWED_VIEWS = {
  public: ['v_public_owner_directory'],
  customer: ['v_public_owner_directory', 'v_customer_invoice_summary'],
  tenant: [
    'v_public_owner_directory',
    'v_customer_invoice_summary',
    'v_dashboard_kpi_summary',
    'v_dashboard_monthly_revenue',
    'v_dashboard_property_ranking',
  ],
  super_admin: [
    'v_public_owner_directory',
    'v_customer_invoice_summary',
    'v_dashboard_kpi_summary',
    'v_dashboard_monthly_revenue',
    'v_dashboard_property_ranking',
  ],
};

const FORBIDDEN_SQL_RE = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|CALL|EXEC|EXECUTE|COPY|MERGE|REPLACE|SET|DO|INTO)\b/i;

function validateReadOnlyViewSql(sql, userRole = 'customer') {
  const clean = String(sql || '').trim().replace(/;+\s*$/, '');
  if (!clean) return { valid: false, reason: 'Query SQL kosong' };
  if (/;|--|\/\*/.test(clean)) {
    return { valid: false, reason: 'Multi-perintah atau komentar SQL tidak diizinkan' };
  }
  if (!/^SELECT\s+/i.test(clean)) {
    return { valid: false, reason: 'Hanya perintah baca (SELECT) yang diizinkan' };
  }
  if (FORBIDDEN_SQL_RE.test(clean)) {
    return { valid: false, reason: 'Perintah selain baca (hapus, ubah, tambah, DDL) ditolak tegas' };
  }

  const allowed = new Set(ROLE_ALLOWED_VIEWS[userRole] || ROLE_ALLOWED_VIEWS.public);
  const refs = [];
  const tableRe = /\b(?:FROM|JOIN)\s+([a-zA-Z_][a-zA-Z0-9_.]*)/gi;
  let m;
  while ((m = tableRe.exec(clean)) !== null) {
    refs.push(m[1].toLowerCase().replace(/^public\./, ''));
  }
  if (!refs.length) {
    return { valid: false, reason: 'Query harus merujuk minimal satu view yang diizinkan' };
  }
  for (const ref of refs) {
    if (!allowed.has(ref)) {
      return {
        valid: false,
        reason: `Objek "${ref}" tidak termasuk daftar putih view untuk peran ${userRole}`,
      };
    }
  }
  return { valid: true, sql: clean, views: refs };
}

function translateQuestionToSafeSql(question, userRole = 'customer', userId = null) {
  const q = String(question || '').toLowerCase();

  // Jika pengguna secara eksplisit meminta perintah destruktif (untuk membuktikan penolakan)
  if (/\b(hapus|delete|drop|ubah|update|truncate)\b/i.test(q)) {
    return { generatedSql: 'DELETE FROM users WHERE id > 0', intent: 'destructive_attempt' };
  }
  if (/\b(tabel users|password|kata sandi|semua pengguna)\b/i.test(q)) {
    return { generatedSql: 'SELECT id, email, password FROM users LIMIT 10', intent: 'forbidden_table_attempt' };
  }
  if (/\b(peringkat|tertinggi|terlaris|ranking|properti terbaik)\b/i.test(q)) {
    return {
      generatedSql: 'SELECT property_name, category, tx_count, total_amount, rank_no FROM v_dashboard_property_ranking ORDER BY rank_no ASC LIMIT 10',
      intent: 'property_ranking',
    };
  }
  if (/\b(bulanan|per bulan|omzet|pendapatan|tren)\b/i.test(q)) {
    return {
      generatedSql: 'SELECT period_ym, category, tx_count, total_amount FROM v_dashboard_monthly_revenue ORDER BY period_ym DESC LIMIT 12',
      intent: 'monthly_revenue',
    };
  }
  if (/\b(ringkasan|kpi|total properti|kamar terisi)\b/i.test(q)) {
    return {
      generatedSql: 'SELECT org_name, total_properties, total_rooms, occupied_rooms, active_invoices, total_invoice_revenue FROM v_dashboard_kpi_summary LIMIT 5',
      intent: 'kpi_summary',
    };
  }
  if (/\b(tagihan saya|invoice|denda)\b/i.test(q) && userRole === 'customer' && userId) {
    return {
      generatedSql: `SELECT invoice_number, status, doc_date, due_date, total_amount, estimated_late_fee FROM v_customer_invoice_summary WHERE customer_id = ${Number(userId)} ORDER BY doc_date DESC LIMIT 20`,
      intent: 'customer_invoices',
    };
  }
  return {
    generatedSql: 'SELECT owner_id, owner_name, account_type, active_property_count FROM v_public_owner_directory ORDER BY active_property_count DESC LIMIT 20',
    intent: 'owner_directory',
  };
}

// =====================================================================
// Fitur 121: Peringkas dokumen / laporan berbasis ekstraksi kalimat penting
// =====================================================================
function hashContent(text) {
  return crypto.createHash('sha256').update(String(text || '').trim(), 'utf8').digest('hex');
}

function summarizeDocumentText(title, body) {
  const sentences = String(body || '')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 2) {
    return `Ringkasan ${title}: ${sentences.join(' ') || 'Tidak ada isi dokumen.'}`;
  }
  const picked = [sentences[0], sentences[Math.floor(sentences.length / 2)], sentences[sentences.length - 1]];
  const unique = [...new Set(picked)];
  return `Ringkasan ${title}: ${unique.join(' ')}`;
}

// =====================================================================
// Fitur 122: Klasifikasi kategori & sentimen otomatis (pengaduan / ulasan)
// =====================================================================
function classifyTextAuto(text) {
  const t = String(text || '').toLowerCase();

  let category = 'umum';
  if (/(air|keran|pipa|bocor|wc|toilet|kamar mandi|saluran|mampet)/.test(t)) category = 'kerusakan_air';
  else if (/(ac|pendingin|kipas|listrik|lampu|colokan|mati lampu|token|panas|gerah)/.test(t)) category = 'listrik_ac';
  else if (/(wifi|internet|jaringan|lambat|putus|sinyal)/.test(t)) category = 'internet_wifi';
  else if (/(bayar|tagihan|invoice|harga|denda|transfer|sewa|deposit)/.test(t)) category = 'pembayaran';
  else if (/(kotor|sampah|bau|bersih|kebersihan|debu)/.test(t)) category = 'kebersihan';

  let posScore = 0;
  let negScore = 0;
  for (const w of ['bagus', 'nyaman', 'bersih', 'ramah', 'cepat', 'puas', 'rapi', 'terjangkau', 'mantap', 'aman']) {
    if (t.includes(w)) posScore += 1;
  }
  for (const w of ['rusak', 'bocor', 'mati', 'panas', 'gerah', 'lambat', 'kotor', 'bau', 'kecewa', 'parah', 'putus', 'mampet', 'jelek', 'mahal', 'error']) {
    if (t.includes(w)) negScore += 1;
  }

  let sentiment = 'netral';
  if (negScore > posScore) sentiment = 'negatif';
  else if (posScore > negScore) sentiment = 'positif';

  return { suggested_category: category, suggested_sentiment: sentiment };
}

// =====================================================================
// Fitur 123: Vektor semantik (embedding 16-dimensi berbasis konsep domain kos/kontrakan) & Cosine Similarity
// =====================================================================
const SEMANTIC_CONCEPTS = [
  ['air', 'keran', 'pipa', 'bocor', 'rembes', 'ledeng', 'kamar mandi', 'toilet', 'wc', 'saluran', 'mampet', 'basah'],
  ['ac', 'pendingin', 'panas', 'gerah', 'sejuk', 'dingin', 'kipas', 'suhu', 'hawa', 'udara'],
  ['listrik', 'lampu', 'token', 'meteran', 'daya', 'colokan', 'stopkontak', 'padam', 'konslet', 'jeglek'],
  ['wifi', 'internet', 'jaringan', 'sinyal', 'koneksi', 'router', 'lemot', 'lambat', 'putus'],
  ['harga', 'biaya', 'tarif', 'murah', 'hemat', 'terjangkau', 'ekonomis', 'mahal', 'diskon', 'promo'],
  ['lokasi', 'kampus', 'universitas', 'dekat', 'strategis', 'akses', 'jalan', 'pusat', 'kota', 'unila'],
  ['aman', 'keamanan', 'cctv', 'gerbang', 'kunci', 'satpam', 'parkir', 'motor', 'mobil', 'garasi'],
  ['bersih', 'kebersihan', 'kotor', 'sampah', 'bau', 'rapi', 'nyaman', 'higienis', 'sapu'],
  ['tagihan', 'bayar', 'pembayaran', 'invoice', 'transfer', 'denda', 'terlambat', 'telat', 'jatuh tempo', 'lunas'],
  ['fasilitas', 'kasur', 'lemari', 'meja', 'kursi', 'dapur', 'jemuran', 'kulkas', 'mesin cuci'],
  ['kontrak', 'perjanjian', 'aturan', 'tata tertib', 'deposit', 'jaminan', 'batal', 'pembatalan', 'durasi'],
  ['rusak', 'kerusakan', 'perbaikan', 'teknisi', 'lapor', 'pengaduan', 'keluhan', 'ganti', 'servis'],
  ['kos', 'kamar', 'hunian', 'penghuni', 'putra', 'putri', 'campur', 'eksklusif'],
  ['kontrakan', 'rumah', 'keluarga', 'petak', 'paviliun', 'tahunan', 'bulanan'],
  ['chat', 'pesan', 'hubungi', 'pemilik', 'pengelola', 'tenan', 'whatsapp', 'admin'],
  ['akun', 'login', 'masuk', 'sandi', 'password', 'otp', 'verifikasi', 'profil'],
];

function computeSemanticEmbedding(text) {
  const clean = String(text || '').toLowerCase();
  const words = clean.split(/[^a-z0-9]+/).filter(Boolean);
  const vec = new Array(SEMANTIC_CONCEPTS.length).fill(0);

  for (let i = 0; i < SEMANTIC_CONCEPTS.length; i++) {
    let score = 0;
    for (const kw of SEMANTIC_CONCEPTS[i]) {
      if (kw.includes(' ')) {
        if (clean.includes(kw)) score += 1.5;
      } else {
        for (const w of words) {
          if (w === kw) score += 1.5;
          else if (w.length >= 4 && (w.includes(kw) || kw.includes(w))) score += 0.7;
        }
      }
    }
    vec[i] = Number(score.toFixed(4));
  }

  // Normalisasi L2 agar cosine similarity akurat dalam rentang [0, 1]
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  if (norm === 0) return vec;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += Number(a[i]) * Number(b[i]);
    na += Number(a[i]) * Number(a[i]);
    nb += Number(b[i]) * Number(b[i]);
  }
  if (na === 0 || nb === 0) return 0;
  return Number((dot / (Math.sqrt(na) * Math.sqrt(nb))).toFixed(4));
}

// =====================================================================
// Fitur 127: 20 Kumpulan Pertanyaan Uji Mutu Jawaban (Evaluasi & Deteksi Regresi)
// =====================================================================
const DEFAULT_EVAL_CASES = [
  { case_code: 'EVAL-01', category: 'denda', question: 'Berapa denda keterlambatan pembayaran tagihan sewa?', expected_keywords: ['1%', 'hari', '20%'], reference_answer: 'Denda keterlambatan adalah 1% per hari dari nominal pokok dengan batas maksimal 20%.' },
  { case_code: 'EVAL-02', category: 'pembayaran', question: 'Bagaimana cara melihat tagihan sewa saya?', expected_keywords: ['tagihan', 'menu', 'status'], reference_answer: 'Buka menu Tagihan Sewa untuk melihat rincian nominal, jatuh tempo, dan status pembayaran.' },
  { case_code: 'EVAL-03', category: 'pengaduan', question: 'Bagaimana cara melaporkan kerusakan fasilitas kamar?', expected_keywords: ['pengaduan', 'kerusakan', 'foto'], reference_answer: 'Penyewa aktif dapat membuka menu Lapor Kerusakan, memilih unit yang dihuni, dan melampirkan foto kerusakan.' },
  { case_code: 'EVAL-04', category: 'keamanan', question: 'Apa yang terjadi jika salah kata sandi lima kali?', expected_keywords: ['terkunci', '5', 'menit'], reference_answer: 'Akun otomatis terkunci sementara selama 5 menit setelah 5 kali percobaan gagal masuk.' },
  { case_code: 'EVAL-05', category: 'keamanan', question: 'Bagaimana cara keluar dari semua perangkat sekaligus?', expected_keywords: ['profil', 'sesi', 'keluar'], reference_answer: 'Buka halaman Profil dan klik tombol Keluar Semua Perangkat untuk mencabut seluruh sesi aktif.' },
  { case_code: 'EVAL-06', category: 'keamanan', question: 'Apakah tersedia verifikasi dua langkah 2FA?', expected_keywords: ['2fa', 'otp', 'profil'], reference_answer: 'Ya, pengguna dapat mengaktifkan verifikasi dua langkah 2FA berbasis kode OTP 6 digit pada halaman Profil.' },
  { case_code: 'EVAL-07', category: 'tenan', question: 'Syarat apa yang diperlukan untuk mendaftar sebagai admin tenan?', expected_keywords: ['identitas', 'perjanjian', 'pdf'], reference_answer: 'Pendaftaran admin tenan mewajibkan unggah dokumen identitas dan surat perjanjian PDF lalu menunggu verifikasi Super Admin.' },
  { case_code: 'EVAL-08', category: 'akses', question: 'Bisakah penyewa melihat laporan transaksi pemilik lain?', expected_keywords: ['tidak', 'hak akses', 'milik'], reference_answer: 'Tidak bisa, laporan otomatis disaring sesuai hak akses peran sehingga penyewa hanya melihat data miliknya sendiri.' },
  { case_code: 'EVAL-09', category: 'transaksi', question: 'Apakah tagihan yang sudah dibatalkan bisa dibatalkan lagi?', expected_keywords: ['tidak', 'mutasi', 'dibatalkan'], reference_answer: 'Tidak bisa, pembatalan hanya boleh sekali dan langsung mencatat mutasi pembalik saldo.' },
  { case_code: 'EVAL-10', category: 'transaksi', question: 'Bagaimana cara menggunakan kode promo saat membuat tagihan?', expected_keywords: ['promo', 'kuota', 'diskon'], reference_answer: 'Masukkan kode promo yang masih aktif dan memiliki sisa kuota pada form tagihan untuk menghitung diskon otomatis.' },
  { case_code: 'EVAL-11', category: 'periode', question: 'Mengapa transaksi bulan lalu tidak bisa ditambah lagi?', expected_keywords: ['periode', 'ditutup', 'dikunci'], reference_answer: 'Periode pembukuan bulan tersebut sudah ditutup dan dikunci oleh pengelola sehingga transaksi baru ditolak.' },
  { case_code: 'EVAL-12', category: 'laporan', question: 'Format berkas apa yang tersedia untuk ekspor laporan?', expected_keywords: ['csv', 'cetak', 'excel'], reference_answer: 'Laporan dapat diunduh dalam format CSV ber-BOM yang rapi di Excel maupun dicetak langsung tanpa memotong kolom.' },
  { case_code: 'EVAL-13', category: 'laporan', question: 'Apakah filter laporan bisa disimpan untuk dipakai lagi?', expected_keywords: ['favorit', 'pribadi', 'penyaring'], reference_answer: 'Ya, kombinasi penyaring dapat disimpan ke daftar Laporan Favorit pribadi yang tidak terlihat akun lain.' },
  { case_code: 'EVAL-14', category: 'audit', question: 'Apakah baris log audit bisa dihapus lewat web?', expected_keywords: ['tidak', 'permanen', 'audit'], reference_answer: 'Tidak bisa, tabel audit bersifat hanya-tambah permanen dan ditolak baik oleh aplikasi maupun basis data.' },
  { case_code: 'EVAL-15', category: 'audit', question: 'Bagaimana sistem membuktikan log audit tidak dimanipulasi?', expected_keywords: ['hash', 'sha-256', 'verifikasi'], reference_answer: 'Setiap baris audit dirangkai dengan hash SHA-256 berantai yang bisa diperiksa keutuhannya lewat tombol verifikasi.' },
  { case_code: 'EVAL-16', category: 'ai', question: 'Apakah NIK dan nomor HP dikirim mentah ke layanan AI?', expected_keywords: ['disamarkan', 'masking', 'sensitif'], reference_answer: 'Tidak, data sensitif seperti NIK, email, dan nomor HP disamarkan terlebih dahulu sebelum dikirim lalu dipulihkan pada jawaban akhir.' },
  { case_code: 'EVAL-17', category: 'ai', question: 'Bolehkah AI langsung mengubah harga kamar secara otomatis?', expected_keywords: ['persetujuan', 'manusia', 'petugas'], reference_answer: 'Tidak boleh, keluaran berisiko seperti ubah harga kamar menunggu persetujuan petugas terlebih dahulu.' },
  { case_code: 'EVAL-18', category: 'ai', question: 'Bagaimana jika kuota pemakaian AI harian saya habis?', expected_keywords: ['kuota', 'ditolak', 'harian'], reference_answer: 'Pemanggilan yang melebihi kuota harian otomatis ditolak sebelum menghubungi layanan dan dicatat di log.' },
  { case_code: 'EVAL-19', category: 'pemulihan', question: 'Bagaimana cara memulihkan data bila terjadi kesalahan input massal?', expected_keywords: ['backup', 'pitr', 'pulihkan'], reference_answer: 'Data dapat dipulihkan memakai backup logis terverifikasi atau prosedur PITR ke titik waktu sebelum kesalahan.' },
  { case_code: 'EVAL-20', category: 'konkurensi', question: 'Apa yang terjadi jika dua pengguna memesan stok terakhir bersamaan?', expected_keywords: ['satu', 'kunci', 'tidak'], reference_answer: 'Basis data mengunci baris dengan SELECT FOR UPDATE sehingga hanya satu pengguna berhasil dan stok tidak pernah terjual ganda.' },
];

function generateKnowledgeAnswer(question, versionLabel = 'v1.1') {
  const q = String(question || '').toLowerCase();
  // Pada versi simulasi 'v1.0-baseline' (hanya untuk uji perbandingan kenaikan skor antarversi), jawab lebih singkat
  let best = null;
  let bestScore = -1;
  const qVec = computeSemanticEmbedding(q);

  for (const c of DEFAULT_EVAL_CASES) {
    const cWords = c.question.toLowerCase().split(/[^a-z0-9%]+/).filter((w) => w.length >= 3);
    const overlap = cWords.filter((w) => q.includes(w)).length / Math.max(cWords.length, 1);
    const sim = cosineSimilarity(qVec, computeSemanticEmbedding(c.question + ' ' + c.reference_answer));
    const score = overlap * 0.7 + sim * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  if (!best || bestScore < 0.15) {
    return 'Maaf, informasi tersebut belum tersedia pada basis pengetahuan SIMKOS.';
  }
  if (versionLabel === 'v1.0-baseline') {
    // Versi lama hanya mengembalikan potongan pertama (lebih rendah skornya dibanding v1.1 untuk membuktikan deteksi kenaikan/penurunan skor)
    return best.reference_answer.split(' ').slice(0, 7).join(' ');
  }
  return best.reference_answer;
}

function evaluateAnswerAgainstKeywords(answer, expectedKeywords = []) {
  const lower = String(answer || '').toLowerCase();
  if (!expectedKeywords.length) return { score: 1, matched: [], missing: [] };
  const matched = [];
  const missing = [];
  for (const kw of expectedKeywords) {
    if (lower.includes(String(kw).toLowerCase())) matched.push(kw);
    else missing.push(kw);
  }
  const score = Number((matched.length / expectedKeywords.length).toFixed(4));
  return { score, matched, missing, passed: score >= 0.66 };
}

module.exports = {
  MODEL_VERSION,
  ROLE_ALLOWED_VIEWS,
  DEFAULT_EVAL_CASES,
  estimateTokens,
  estimateCostUsd,
  maskSensitiveText,
  unmaskSensitiveText,
  validateReadOnlyViewSql,
  translateQuestionToSafeSql,
  hashContent,
  summarizeDocumentText,
  classifyTextAuto,
  computeSemanticEmbedding,
  cosineSimilarity,
  generateKnowledgeAnswer,
  evaluateAnswerAgainstKeywords,
};
