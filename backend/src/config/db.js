const { loadEnvironment } = require('./env');
const envConfig = loadEnvironment();
const { Pool, types } = require('pg');

// Pastikan COUNT(*) (INT8), NUMERIC/DECIMAL, dan DATE konsisten sebagai Number / string YYYY-MM-DD
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
types.setTypeParser(1082, (v) => v);

const connectionString = envConfig.databaseUrl;
const isLocalUrl =
  !connectionString ||
  /@(localhost|127\.0\.0\.1)(:|\/)/i.test(connectionString);

const pool = new Pool(
  connectionString
    ? {
        connectionString,
        ssl: isLocalUrl && !/sslmode=require/i.test(connectionString)
          ? false
          : { rejectUnauthorized: false },
        max: 10,
        idleTimeoutMillis: 20000,
        connectionTimeoutMillis: 15000,
      }
    : {
        host: process.env.PGHOST || '127.0.0.1',
        port: Number(process.env.PGPORT || 5432),
        user: process.env.PGUSER || 'postgres',
        password: process.env.PGPASSWORD || '',
        database: process.env.PGDATABASE || 'simkos',
        ssl: process.env.PGSSLMODE === 'require' ? { rejectUnauthorized: false } : false,
        max: 10,
        idleTimeoutMillis: 20000,
        connectionTimeoutMillis: 15000,
      }
);

const replicaUrl = (process.env.DATABASE_REPLICA_URL || '').trim();
const isSeparateReplica = Boolean(replicaUrl && replicaUrl !== connectionString);
const replicaPool = new Pool(
  (replicaUrl || connectionString)
    ? {
        connectionString: replicaUrl || connectionString,
        ssl: isLocalUrl && !/sslmode=require/i.test(replicaUrl || connectionString)
          ? false
          : { rejectUnauthorized: false },
        max: 10,
        idleTimeoutMillis: 20000,
        connectionTimeoutMillis: 15000,
      }
    : {
        host: process.env.PGHOST || '127.0.0.1',
        port: Number(process.env.PGPORT || 5432),
        user: process.env.PGUSER || 'postgres',
        password: process.env.PGPASSWORD || '',
        database: process.env.PGDATABASE || 'simkos',
        ssl: process.env.PGSSLMODE === 'require' ? { rejectUnauthorized: false } : false,
        max: 10,
      }
);

function getSlowThresholdMs() {
  return Number(process.env.SLOW_QUERY_MS || 500);
}

function maybeLogSlowQuery(sql, durationMs) {
  const threshold = getSlowThresholdMs();
  if (durationMs < threshold) return;
  if (/slow_query_logs/i.test(sql)) return;
  pool
    .query(
      `INSERT INTO slow_query_logs (query_label, sql_text, duration_ms, threshold_ms, priority, follow_up_action)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        'auto_monitor',
        String(sql).replace(/\s+/g, ' ').slice(0, 1000),
        Number(durationMs.toFixed(2)),
        threshold,
        durationMs >= threshold * 3 ? 'high' : 'medium',
        'Periksa rencana EXPLAIN ANALYZE dan tambahkan indeks komposit atau cache',
      ]
    )
    .catch(() => {});
}
function convertPlaceholders(sql) {
  let out = '';
  let idx = 0;
  let inSingle = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingle && sql[i + 1] === "'") {
        out += "'";
        i += 1;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === '?' && !inSingle) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

async function query(sql, params = []) {
  let pgSql = convertPlaceholders(sql);
  const trimmed = pgSql.trim();
  const isInsert = /^INSERT\s+INTO\s+/i.test(trimmed);
  const hasReturning = /\bRETURNING\b/i.test(trimmed);
  const isUploadedFiles = /^INSERT\s+INTO\s+uploaded_files\b/i.test(trimmed);

  if (isInsert && !hasReturning && !isUploadedFiles) {
    pgSql = `${trimmed.replace(/;+$/, '')} RETURNING id`;
  }

  const t0 = Date.now();
  const res = await pool.query(pgSql, params);
  maybeLogSlowQuery(pgSql, Date.now() - t0);
  if (isInsert && !isUploadedFiles) {
    return [{ insertId: res.rows[0]?.id ?? null, affectedRows: res.rowCount, rows: res.rows }, res];
  }
  return [res.rows, res];
}

// Fitur 116: Query baca diarahkan ke pool Read Replica (DATABASE_REPLICA_URL)
async function readQuery(sql, params = []) {
  const pgSql = convertPlaceholders(sql);
  const t0 = Date.now();
  const res = await replicaPool.query(pgSql, params);
  maybeLogSlowQuery(pgSql, Date.now() - t0);
  return [res.rows, res];
}

function replicaInfo() {
  return {
    separate_replica_configured: isSeparateReplica,
    mode: isSeparateReplica ? 'streaming_read_replica' : 'dedicated_read_pool',
  };
}

async function rawQuery(sql, params = []) {
  return pool.query(sql, params);
}

// Fitur 19: Jalankan query memakai peran basis data berhak minimum sesuai peran aplikasi (SET LOCAL ROLE)
const DB_ROLE_MAP = {
  public: 'simkos_public_role',
  customer: 'simkos_customer_role',
  tenant: 'simkos_tenant_role',
  super_admin: 'simkos_admin_role',
};

async function queryAsRole(appRole, sql, params = []) {
  const pgRole = DB_ROLE_MAP[appRole] || DB_ROLE_MAP.public;
  let pgSql = convertPlaceholders(sql);
  const trimmed = pgSql.trim();
  const isInsert = /^INSERT\s+INTO\s+/i.test(trimmed);
  const hasReturning = /\bRETURNING\b/i.test(trimmed);
  const isUploadedFiles = /^INSERT\s+INTO\s+uploaded_files\b/i.test(trimmed);

  if (isInsert && !hasReturning && !isUploadedFiles) {
    pgSql = `${trimmed.replace(/;+$/, '')} RETURNING id`;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${pgRole}`);
    const res = await client.query(pgSql, params);
    await client.query('COMMIT');
    if (isInsert && !isUploadedFiles) {
      return [{ insertId: res.rows[0]?.id ?? null, affectedRows: res.rowCount, rows: res.rows }, res];
    }
    return [res.rows, res];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { query, rawQuery, readQuery, replicaInfo, queryAsRole, DB_ROLE_MAP, pool, replicaPool };
