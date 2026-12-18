/**
 * Fitur 165: Satu Perintah untuk Menjalankan Seluruh Uji & Menyimpan Laporan Bukti CI
 * Penggunaan: npm test --prefix backend (atau node backend/scripts/run-all-tests.js)
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const SUITES = [
  { id: 'db-unit', label: 'Unit Test Prosedur & Fungsi DB (Fitur 163)', file: 'test-db-unit.js' },
  { id: 'e2e-main', label: 'Uji E2E Alur Utama & Alert Galat (Fitur 164 & 167)', file: 'test-e2e-main-flow.js' },
  { id: 'security', label: 'Uji Keamanan Aplikasi & Data (Fitur 140–149)', file: 'test-fitur-140-149.js' },
  { id: 'integrations', label: 'Uji API REST, Kontrak & Integrasi (Fitur 129–138)', file: 'test-fitur-129-138.js' },
  { id: 'ux', label: 'Uji Pengalaman Pengguna & Pendukung (Fitur 151–159)', file: 'test-fitur-151-159.js' },
];

const results = [];
let allPassed = true;
const startedAt = new Date().toISOString();

console.log('==========================================================');
console.log('  SIMKOS CI TEST RUNNER - MENJALANKAN SELURUH UJI (Fitur 165)');
console.log('==========================================================');

for (const s of SUITES) {
  const scriptPath = path.join(__dirname, s.file);
  const t0 = Date.now();
  const proc = spawnSync(process.execPath, [scriptPath], {
    env: { ...process.env, APP_ENV: 'test', NODE_ENV: 'test' },
    encoding: 'utf8',
  });
  const elapsedMs = Date.now() - t0;
  const passed = proc.status === 0;
  if (!passed) allPassed = false;

  console.log(`${passed ? '[LULUS]' : '[GAGAL]'} ${s.label} (${elapsedMs} ms)`);
  if (!passed) {
    console.error(proc.stderr || proc.stdout);
  }
  results.push({
    id: s.id,
    label: s.label,
    script: `backend/scripts/${s.file}`,
    status: passed ? 'PASS' : 'FAIL',
    exit_code: proc.status,
    elapsed_ms: elapsedMs,
  });
}

const report = {
  generated_at: new Date().toISOString(),
  started_at: startedAt,
  environment: 'test',
  overall_status: allPassed ? 'PASS' : 'FAIL',
  passed_suites: results.filter((r) => r.status === 'PASS').length,
  total_suites: results.length,
  suites: results,
};

const docsDir = path.join(__dirname, '..', '..', 'docs');
fs.writeFileSync(path.join(docsDir, 'CI_TEST_REPORT.json'), JSON.stringify(report, null, 2), 'utf8');

const mdLines = [
  '# Laporan Uji Otomatis Satu Perintah (Fitur 165)',
  '',
  `- **Waktu Eksekusi**: \`${report.generated_at}\``,
  `- **Lingkungan**: \`${report.environment}\``,
  `- **Hasil Keseluruhan**: **${report.overall_status}** (${report.passed_suites}/${report.total_suites} suite lulus)`,
  '',
  '| Suite | Skrip | Status | Durasi |',
  '|---|---|---|---|',
  ...results.map((r) => `| ${r.label} | \`${r.script}\` | **${r.status}** | ${r.elapsed_ms} ms |`),
  '',
];
fs.writeFileSync(path.join(docsDir, 'CI_TEST_REPORT.md'), mdLines.join('\n'), 'utf8');

console.log('----------------------------------------------------------');
console.log(`HASIL AKHIR: ${report.overall_status} (${report.passed_suites}/${report.total_suites} suite lulus)`);
console.log('Laporan tersimpan di docs/CI_TEST_REPORT.md dan docs/CI_TEST_REPORT.json');
process.exit(allPassed ? 0 : 1);
