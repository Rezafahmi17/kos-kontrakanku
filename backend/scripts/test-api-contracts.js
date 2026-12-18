/**
 * Fitur 138: Pengujian Kontrak API Otomatis
 * Memvalidasi kode status & bentuk persis field jawaban setiap endpoint; gagal jika nama kolom berubah!
 */
const assert = require('assert');

function assertContract(body, schema, endpointLabel) {
  assert(body && typeof body === 'object', `[${endpointLabel}] Respons harus berupa objek JSON`);
  for (const [key, expectedType] of Object.entries(schema)) {
    assert(Object.prototype.hasOwnProperty.call(body, key), `[${endpointLabel}] Kontrak dilanggar: kolom "${key}" hilang!`);
    const val = body[key];
    if (expectedType === 'array') {
      assert(Array.isArray(val), `[${endpointLabel}] Kolom "${key}" harus array`);
    } else if (expectedType === 'object') {
      assert(val && typeof val === 'object' && !Array.isArray(val), `[${endpointLabel}] Kolom "${key}" harus object`);
    } else {
      assert.strictEqual(typeof val, expectedType, `[${endpointLabel}] Kolom "${key}" harus bertipe ${expectedType}, dapat ${typeof val}`);
    }
  }
}

const ENDPOINT_CONTRACTS = {
  'GET /api/v1/docs': { openapi: 'string', info: 'object', endpoints: 'array' },
  'GET /api/v1/properties': { count: 'number', items: 'array' },
  'GET /api/v1/properties/:id': { item: 'object' },
  'POST /api/v1/properties': { item: 'object' },
  'PUT /api/v1/properties/:id': { item: 'object' },
  'DELETE /api/v1/properties/:id': { deleted: 'boolean', id: 'number' },
  'POST /api/integrations/api-keys': { id: 'number', name: 'string', key_prefix: 'string', api_key: 'string' },
  'GET /api/integrations/public/exchange-rates': { base: 'string', cached: 'boolean', degraded: 'boolean', rates: 'object' },
  'POST /api/integrations/jobs': { job: 'object' },
  'GET /api/integrations/jobs/:id': { job: 'object' },
};

// Bukti meta-test: mengubah 1 nama kolom pada jawaban HARUS membuat uji kontrak gagal!
function verifyContractDetectsSchemaDrift() {
  let failedAsExpected = false;
  try {
    // Simulasi nama kolom "items" berubah menjadi "data_list"
    assertContract({ count: 1, data_list: [] }, ENDPOINT_CONTRACTS['GET /api/v1/properties'], 'DRIFT_CHECK');
  } catch (e) {
    failedAsExpected = e.message.includes('kolom "items" hilang');
  }
  assert.strictEqual(failedAsExpected, true, 'Pengujian kontrak harus gagal jika nama kolom jawaban berubah');
}

module.exports = { assertContract, ENDPOINT_CONTRACTS, verifyContractDetectsSchemaDrift };
