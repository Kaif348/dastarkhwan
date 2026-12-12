// PostgreSQL connection pool (node-postgres).
// Every query in this project goes through `query()` or `transaction()`, always with
// $1, $2 ... placeholders: values travel separately from the SQL text, never
// concatenated into it (prevents SQL injection).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });   // Vercel sets real env vars instead
const { Pool, types } = require('pg');

// ---- result types --------------------------------------------------------------
// node-postgres returns some types as text or Date. The API promises JSON numbers for
// money and counts, and 'YYYY-MM-DD HH:MM:SS' in Pakistan time for timestamps.
const { builtins } = types;
types.setTypeParser(builtins.INT8, Number);          // COUNT(*), SUM(int): far below 2^53
types.setTypeParser(builtins.NUMERIC, Number);       // DECIMAL(10,2) amounts, AVG
types.setTypeParser(builtins.DATE, (s) => s);        // '2026-11-24', no Date object
// PKT = UTC+5 all year (no daylight saving). Computed from the instant, so neither the
// session time zone nor the clock of the Vercel server can shift it.
const parseInstant = types.getTypeParser(builtins.TIMESTAMPTZ);
const toPkt = (date) => new Date(date.getTime() + 5 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
types.setTypeParser(builtins.TIMESTAMPTZ, (s) => toPkt(parseInstant(s)));

// ---- connection ----------------------------------------------------------------
// Connection settings from DATABASE_URL: TLS with certificate check for every remote
// host (Neon), none for the local cluster. Also used by scripts/*.js.
function connectionConfig() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set (server/.env locally, Environment Variables on Vercel)');
  }
  const url = new URL(process.env.DATABASE_URL);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // TLS is decided here; leaving these in the URL would override the ssl setting below.
  for (const p of ['sslmode', 'channel_binding', 'uselibpqcompat']) url.searchParams.delete(p);
  return {
    connectionString: url.toString(),
    ssl: isLocal ? false : { rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,          // a sleeping Neon database needs a moment to wake up
  };
}

// On Vercel many copies of this function can run at once, each with its own pool, so each
// pool stays small; Neon's pooler (the "-pooler" host) shares the real connections.
let pool = null;
function getPool() {
  if (!pool) {
    pool = new Pool({
      ...connectionConfig(),
      max: process.env.VERCEL ? 3 : 10,
      idleTimeoutMillis: process.env.VERCEL ? 5000 : 30000,
    });
    // A connection that breaks while idle (Neon went to sleep) is dropped by the pool;
    // without a listener Node would treat it as a crash.
    pool.on('error', (err) => console.error('idle database connection lost:', err.message));
  }
  return pool;
}

// Run one parameterized statement and return the rows (INSERT/UPDATE/DELETE: use
// RETURNING to get the affected rows, so rows.length is the count).
async function query(sql, params = []) {
  return (await getPool().query(sql, params)).rows;
}

// Run several statements in one transaction on one connection. fn gets a query function
// with the same shape as above. Any error rolls everything back and is thrown again.
async function transaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(async (sql, params = []) => (await client.query(sql, params)).rows);
    await client.query('COMMIT');
    client.release();
    return result;
  } catch (err) {
    // If even ROLLBACK fails the connection is broken: release(true) discards it.
    const broken = await client.query('ROLLBACK').then(() => false, () => true);
    client.release(broken);
    throw err;
  }
}

const close = async () => { if (pool) await pool.end(); pool = null; };

module.exports = { query, transaction, close, connectionConfig };
